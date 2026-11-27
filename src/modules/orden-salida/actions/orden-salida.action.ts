"use server";

import { revalidatePath } from "next/cache";
import type { PrismaClient, TipoBodega } from "@prisma/client";

// lib
import { requireSessionUser, puedeOperarSalida } from "@/shared/lib/auth";
import { obtenerAlcanceInventario, validarCentroBodegaEnAlcance, validarLecturaComprobanteEnAlcance } from "@/shared/lib/inventario-alcance";

import { AuditLogger } from "@/shared/lib/logger";
import type { ResultadoCorreo } from "@/shared/lib/correo";
import { prisma } from "@/shared/lib/prisma";
import { bloquearYValidarAcreditaciones } from "@/shared/lib/compatibilidad-stock-transaccional";

// constants
import { esUnidadMerma } from "@/modules/orden-salida/constants/destinos";

// schemas
import { crearOrdenSalidaSchema, ordenSalidaDetalleSchema, reenvioComprobanteSchema } from "@/modules/orden-salida/schemas/orden-salida.schema";

// types
import type { ActionState } from "@/shared/types/action-state";

// utils
import { validarSalidaLoteCaducado } from "@/modules/stock/utils/movimientos";
import { generarComprobanteSalidaPDF } from "@/modules/orden-salida/utils/pdf-comprobante";
import { cargarOrdenParaComprobante, enviarComprobanteSalida } from "@/modules/orden-salida/utils/envio-comprobante";
import { generarCodigoRecepcion } from "@/modules/orden-salida/utils/codigo-recepcion";
import { notificarPrestamoEnviado } from "@/modules/orden-salida/utils/notificar-prestamo";
import { obtenerMensajeIncompatibilidad, sonProductosCompatiblesConBodega } from "@/shared/utils/compatibilidad-bodega-producto";

type Tx = Omit<PrismaClient, "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends">;

interface DetalleSalidaForm {
    productoId: number;
    cantidad: number;
    lote: string;
    fechaCaducidad: Date;
}

async function obtenerErrorCompatibilidadDestino(
    cliente: Pick<PrismaClient, "producto">,
    tipoBodega: TipoBodega,
    detalles: readonly DetalleSalidaForm[]
): Promise<string | null> {
    const productos = await cliente.producto.findMany({
        where: { id: { in: [...new Set(detalles.map((detalle) => detalle.productoId))] } },
        select: { linea: true }
    });

    return sonProductosCompatiblesConBodega(tipoBodega, productos)
        ? null
        : obtenerMensajeIncompatibilidad(tipoBodega);
}

async function asegurarCompatibilidadDestino(
    cliente: Pick<PrismaClient, "bodega" | "producto">,
    bodegaId: string,
    detalles: readonly DetalleSalidaForm[]
): Promise<void> {
    const bodega = await cliente.bodega.findUnique({ where: { id: bodegaId }, select: { tipo: true } });
    if (!bodega) {
        throw new Error("La bodega destino no existe.");
    }
    const error = await obtenerErrorCompatibilidadDestino(cliente, bodega.tipo, detalles);
    if (error) {
        throw new Error(error);
    }
}



function respuestaSalidaRegistrada(id: string, envio: ResultadoCorreo | null, para?: string): ActionState {
    if (envio?.ok) {
        return { ok: true, message: `Orden de salida registrada. Comprobante enviado a ${para}.`, id };
    }
    if (envio && !envio.omitido) {
        return { ok: true, message: "Orden de salida registrada.", id, advertencia: `No se pudo enviar el comprobante: ${envio.error}` };
    }
    return { ok: true, message: "Orden de salida registrada.", id };
}

export async function crearOrdenSalida(prevState: ActionState, formData: FormData): Promise<ActionState> {
    try {
        const user = await requireSessionUser();
        if (!puedeOperarSalida(user.rol)) {
            return { ok: false, message: "No tienes permiso para registrar salidas." };
        }

        const advertenciaAceptadaRaw = formData.get("advertenciaCaducidadAceptada");
        const advertenciaAceptada =
            advertenciaAceptadaRaw === "true" ||
            advertenciaAceptadaRaw === "1" ||
            advertenciaAceptadaRaw === "on";

        const parsed = crearOrdenSalidaSchema.parse({
            fecha: formData.get("fecha"),
            bodegaId: formData.get("bodegaId"),
            bodegaDestinoId: formData.get("bodegaDestinoId")?.toString()?.trim() || undefined,
            centroId: formData.get("centroId"),
            centroDestinoId: formData.get("centroDestinoId")?.toString()?.trim() || undefined,
            tipoSalida: formData.get("tipoSalida"),
            destino: formData.get("destino"),
            codigoSalida: formData.get("codigoSalida")?.toString() || undefined,
            correoDestino: formData.get("correoDestino")?.toString() || undefined,
            advertenciaCaducidadAceptada: advertenciaAceptada,
            detalles: leerDetallesSalida(formData)
        });
        await validarCentroBodegaEnAlcance(parsed.centroId, parsed.bodegaId);

        const esTraspasoBodega = parsed.tipoSalida.trim().toLowerCase() === "a otra bodega";
        const esAOtroCentro = parsed.tipoSalida.trim().toLowerCase() === "a otros centros";
        let bodegaDestinoId: string | null = null;
        let centroDestinoId: string | null = null;
        let codigoRecepcion: string | null = null;
        let fechaLimiteRecepcion: Date | null = null;
        let estadoPrestamo: string | null = null;

        if (esTraspasoBodega) {
            bodegaDestinoId = parsed.bodegaDestinoId ?? null;
            if (!bodegaDestinoId) {
                return { ok: false, message: "Debe seleccionar la bodega destino para el traspaso." };
            }
            if (bodegaDestinoId === parsed.bodegaId) {
                return { ok: false, message: "La bodega destino no puede ser la misma bodega de origen." };
            }
            const bodegaDestino = await prisma.bodega.findUnique({
                where: { id: bodegaDestinoId }
            });
            if (!bodegaDestino || !bodegaDestino.estado || bodegaDestino.centroId !== parsed.centroId) {
                return { ok: false, message: "La bodega destino seleccionada no existe o no pertenece al mismo centro de salud." };
            }
            const errorCompatibilidad = await obtenerErrorCompatibilidadDestino(prisma, bodegaDestino.tipo, parsed.detalles);
            if (errorCompatibilidad) {
                return { ok: false, message: errorCompatibilidad };
            }
            parsed.destino = bodegaDestino.nombre;
        }

        if (esAOtroCentro) {
            centroDestinoId = parsed.centroDestinoId ?? null;
            if (!centroDestinoId) {
                return { ok: false, message: "Debe seleccionar el centro de destino para el traspaso." };
            }
            if (centroDestinoId === parsed.centroId) {
                return { ok: false, message: "El centro destino no puede ser el mismo centro de origen." };
            }
            const centroDestino = await prisma.centro.findUnique({
                where: { id: centroDestinoId }
            });
            if (!centroDestino || !centroDestino.estado) {
                return { ok: false, message: "El centro de destino seleccionado no existe o no está activo." };
            }
            parsed.destino = centroDestino.nombre;

            if (!parsed.bodegaDestinoId || parsed.bodegaDestinoId.trim() === "") {
                return { ok: false, message: "Debe seleccionar la bodega destino del centro receptor." };
            }

            const bodegaDest = await prisma.bodega.findUnique({
                where: { id: parsed.bodegaDestinoId }
            });
            if (!bodegaDest || !bodegaDest.estado || bodegaDest.centroId !== centroDestinoId) {
                return { ok: false, message: "La bodega de destino seleccionada no pertenece al centro de destino o no está activa." };
            }
            const errorCompatibilidad = await obtenerErrorCompatibilidadDestino(prisma, bodegaDest.tipo, parsed.detalles);
            if (errorCompatibilidad) {
                return { ok: false, message: errorCompatibilidad };
            }
            bodegaDestinoId = bodegaDest.id;

            codigoRecepcion = generarCodigoRecepcion();
            estadoPrestamo = "EN_TRANSITO";
            // Plazo de 1 semana (7 días)
            fechaLimiteRecepcion = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
        }

        // Consumo Interno y Merma toman su destino de la tabla Unidad (ver UNIDADES_MERMA).
        const tipoNormalizado = parsed.tipoSalida.trim().toLowerCase();
        const esMerma = tipoNormalizado === "merma";
        if (esMerma || tipoNormalizado === "consumo interno") {
            const unidad = await prisma.unidad.findFirst({
                where: { descripcion: parsed.destino.trim() }
            });
            if (!unidad || esUnidadMerma(unidad.descripcion) !== esMerma) {
                return {
                    ok: false,
                    message: esMerma
                        ? "La causal de merma seleccionada no es válida."
                        : "El servicio o unidad clínica seleccionada no es válida."
                };
            }
        }

        let orden: { id: string } | null = null;
        let intentos = 0;
        while (intentos < 3) {
            try {
                orden = await prisma.$transaction(async (tx) => {
                    if (esTraspasoBodega && bodegaDestinoId) {
                        await bloquearYValidarAcreditaciones(tx, [
                            { bodegaId: parsed.bodegaId, productoIds: [] },
                            { bodegaId: bodegaDestinoId, productoIds: parsed.detalles.map((detalle) => detalle.productoId) }
                        ]);
                    } else if (esAOtroCentro && bodegaDestinoId) {
                        // La emisión no acredita la bodega sugerida; su validación definitiva sucede al recibir el préstamo.
                        await asegurarCompatibilidadDestino(tx, bodegaDestinoId, parsed.detalles);
                    }
                    const nuevaOrden = await tx.ordenSalida.create({
                        data: {
                            fecha: parsed.fecha,
                            usuarioId: user.id,
                            bodegaId: parsed.bodegaId,
                            bodegaDestinoId: esTraspasoBodega ? bodegaDestinoId : (esAOtroCentro ? bodegaDestinoId : (parsed.bodegaDestinoId ?? null)),
                            tipoSalida: parsed.tipoSalida,
                            centroId: parsed.centroId,
                            centroDestinoId: esAOtroCentro ? centroDestinoId : null,
                            destino: parsed.destino,
                            codigoSalida: parsed.codigoSalida || null,
                            correoDestino: parsed.correoDestino || null,
                            codigoRecepcion: esAOtroCentro ? codigoRecepcion : null,
                            estadoPrestamo: esAOtroCentro ? estadoPrestamo : null,
                            fechaLimiteRecepcion: esAOtroCentro ? fechaLimiteRecepcion : null,
                            advertenciaCaducidadAceptada: parsed.advertenciaCaducidadAceptada ?? false
                        }
                    });

                    for (const detalle of parsed.detalles) {
                        await descontarStock(tx, {
                            productoId: detalle.productoId,
                            bodegaId: parsed.bodegaId,
                            cantidad: detalle.cantidad,
                            lote: detalle.lote,
                            fechaCaducidad: detalle.fechaCaducidad,
                            tipoSalida: parsed.tipoSalida
                        });

                        if (esTraspasoBodega && bodegaDestinoId) {
                            await devolverStock(tx, {
                                productoId: detalle.productoId,
                                bodegaId: bodegaDestinoId,
                                cantidad: detalle.cantidad,
                                lote: detalle.lote,
                                fechaCaducidad: detalle.fechaCaducidad
                            });
                        }

                        await tx.ordenSalidaDetalle.create({
                            data: {
                                ...detalle,
                                ordenSalidaId: nuevaOrden.id
                            }
                        });
                    }

                    return nuevaOrden;
                });
                break;
            } catch (err: unknown) {
                const esErrorP2002 =
                    typeof err === "object" &&
                    err !== null &&
                    "code" in err &&
                    (err as { code: string }).code === "P2002";
                if (esAOtroCentro && esErrorP2002) {
                    intentos++;
                    codigoRecepcion = generarCodigoRecepcion();
                    if (intentos >= 3) throw err;
                } else {
                    throw err;
                }
            }
        }

        if (!orden) {
            return { ok: false, message: "No se pudo registrar la orden de salida." };
        }

        await AuditLogger.log({
            usuarioId: user.id,
            centroId: parsed.centroId,
            bodegaId: parsed.bodegaId,
            accion: "crear",
            entidad: "OrdenSalida",
            entidadId: orden.id,
            detalle: {
                tipoSalida: parsed.tipoSalida,
                destino: parsed.destino,
                bodegaOrigenId: parsed.bodegaId,
                ...(esTraspasoBodega && bodegaDestinoId ? { bodegaDestinoId } : {}),
                ...(esAOtroCentro && centroDestinoId ? { centroDestinoId, codigoRecepcion, estadoPrestamo } : {}),
                detalles: parsed.detalles.length
            }
        });

        let notificacionPrestamo: ResultadoCorreo | undefined;
        if (esAOtroCentro && orden) {
            notificacionPrestamo = await notificarPrestamoEnviado(orden.id).catch(
                (error: unknown): ResultadoCorreo => ({
                    ok: false,
                    error: error instanceof Error ? error.message : "Error inesperado al notificar el préstamo"
                })
            );
        }

        // El envío del comprobante regular aplica solo a salidas que no sean préstamos intercentros
        // (los préstamos se notifican con su propio correo institucional que incluye el código de recepción)
        const envio = !esAOtroCentro && parsed.correoDestino
            ? await enviarComprobanteSalida({
                  ordenId: orden.id,
                  usuarioId: user.id,
                  para: parsed.correoDestino,
                  reenvio: false
              }).catch(
                  (error: unknown): ResultadoCorreo => ({
                      ok: false,
                      error: error instanceof Error ? error.message : "Error inesperado al enviar el comprobante"
                  })
              )
            : null;

        revalidatePath("/");
        revalidatePath("/stock");
        revalidatePath("/salidas/registros");
        revalidatePath("/reporte");

        if (esAOtroCentro && codigoRecepcion) {
            const advertencia =
                notificacionPrestamo && !notificacionPrestamo.ok && !notificacionPrestamo.omitido
                    ? `No se pudo enviar el correo con el código de recepción: ${notificacionPrestamo.error}. Por favor comunique el código manualmente al centro destinatario.`
                    : undefined;

            return {
                ok: true,
                message: `Préstamo intercentros registrado exitosamente. Código de recepción: ${codigoRecepcion}`,
                id: orden.id,
                ordenId: orden.id,
                codigoRecepcion,
                ...(advertencia ? { advertencia } : {})
            };
        }

        return respuestaSalidaRegistrada(orden.id, envio, parsed.correoDestino);
    } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : "No se pudo registrar la salida." };
    }
}

export async function actualizarDetalleSalida(detalleId: string, formData: FormData): Promise<ActionState> {
    try {
        const user = await requireSessionUser();
        if (!puedeOperarSalida(user.rol)) {
            return { ok: false, message: "No tienes permiso para editar salidas." };
        }

        const parsed = ordenSalidaDetalleSchema.parse({
            productoId: formData.get("productoId"),
            cantidad: formData.get("cantidad"),
            lote: formData.get("lote"),
            fechaCaducidad: formData.get("fechaCaducidad")
        });

        const previo = await prisma.ordenSalidaDetalle.findUniqueOrThrow({
            where: { id: detalleId },
            include: { ordenSalida: true }
        });
        await validarCentroBodegaEnAlcance(previo.ordenSalida.centroId, previo.ordenSalida.bodegaId);

        if (previo.ordenSalida.centroDestinoId) {
            return {
                ok: false,
                message: "No se permite modificar ni eliminar el detalle de un préstamo intercentros."
            };
        }

        const esTraspaso = previo.ordenSalida.tipoSalida.trim().toLowerCase() === "a otra bodega";
        let bodegaDestinoId: string | null = null;
        if (esTraspaso) {
            bodegaDestinoId = previo.ordenSalida.bodegaDestinoId;
            if (!bodegaDestinoId) {
                return {
                    ok: false,
                    message: "La orden de traspaso no tiene bodega destino registrada; no es posible revertirla."
                };
            }
        }

        await prisma.$transaction(async (tx) => {
            await bloquearYValidarAcreditaciones(tx, [
                { bodegaId: previo.ordenSalida.bodegaId, productoIds: [previo.productoId] },
                ...(esTraspaso && bodegaDestinoId ? [{ bodegaId: bodegaDestinoId, productoIds: [parsed.productoId] }] : [])
            ]);
            await devolverStock(tx, {
                productoId: previo.productoId,
                bodegaId: previo.ordenSalida.bodegaId,
                cantidad: previo.cantidad,
                lote: previo.lote,
                fechaCaducidad: previo.fechaCaducidad
            });
            if (esTraspaso && bodegaDestinoId) {
                await descontarStock(tx, {
                    productoId: previo.productoId,
                    bodegaId: bodegaDestinoId,
                    cantidad: previo.cantidad,
                    lote: previo.lote,
                    fechaCaducidad: previo.fechaCaducidad,
                    tipoSalida: "A otra bodega",
                    esCompensacion: true
                });
            }

            await descontarStock(tx, {
                productoId: parsed.productoId,
                bodegaId: previo.ordenSalida.bodegaId,
                cantidad: parsed.cantidad,
                lote: parsed.lote,
                fechaCaducidad: parsed.fechaCaducidad,
                tipoSalida: previo.ordenSalida.tipoSalida
            });
            if (esTraspaso && bodegaDestinoId) {
                await devolverStock(tx, {
                    productoId: parsed.productoId,
                    bodegaId: bodegaDestinoId,
                    cantidad: parsed.cantidad,
                    lote: parsed.lote,
                    fechaCaducidad: parsed.fechaCaducidad
                });
            }

            await tx.ordenSalidaDetalle.update({ where: { id: detalleId }, data: parsed });
        });

        await AuditLogger.log({
            usuarioId: user.id,
            centroId: previo.ordenSalida.centroId,
            bodegaId: previo.ordenSalida.bodegaId,
            accion: "actualizar",
            entidad: "OrdenSalidaDetalle",
            entidadId: detalleId,
            detalle: {
                bodegaOrigenId: previo.ordenSalida.bodegaId,
                ...(esTraspaso && bodegaDestinoId ? { bodegaDestinoId } : {})
            }
        });
        revalidatePath("/stock");
        revalidatePath("/salidas/registros");
        revalidatePath("/reporte");
        return { ok: true, message: "Detalle de salida actualizado." };
    } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : "No se pudo actualizar el detalle." };
    }
}

export async function eliminarDetalleSalida(detalleId: string): Promise<ActionState> {
    try {
        const user = await requireSessionUser();
        if (!puedeOperarSalida(user.rol)) {
            return { ok: false, message: "No tienes permiso para eliminar salidas." };
        }

        const detalle = await prisma.ordenSalidaDetalle.findUniqueOrThrow({
            where: { id: detalleId },
            include: { ordenSalida: true }
        });
        await validarCentroBodegaEnAlcance(detalle.ordenSalida.centroId, detalle.ordenSalida.bodegaId);

        if (detalle.ordenSalida.centroDestinoId) {
            return {
                ok: false,
                message: "No se permite modificar ni eliminar el detalle de un préstamo intercentros."
            };
        }

        const esTraspaso = detalle.ordenSalida.tipoSalida.trim().toLowerCase() === "a otra bodega";
        let bodegaDestinoId: string | null = null;
        if (esTraspaso) {
            bodegaDestinoId = detalle.ordenSalida.bodegaDestinoId;
            if (!bodegaDestinoId) {
                return {
                    ok: false,
                    message: "La orden de traspaso no tiene bodega destino registrada; no es posible revertirla."
                };
            }
        }

        await prisma.$transaction(async (tx) => {
            await bloquearYValidarAcreditaciones(tx, [
                { bodegaId: detalle.ordenSalida.bodegaId, productoIds: [detalle.productoId] },
                ...(esTraspaso && bodegaDestinoId ? [{ bodegaId: bodegaDestinoId, productoIds: [] }] : [])
            ]);
            await devolverStock(tx, {
                productoId: detalle.productoId,
                bodegaId: detalle.ordenSalida.bodegaId,
                cantidad: detalle.cantidad,
                lote: detalle.lote,
                fechaCaducidad: detalle.fechaCaducidad
            });
            if (esTraspaso && bodegaDestinoId) {
                await descontarStock(tx, {
                    productoId: detalle.productoId,
                    bodegaId: bodegaDestinoId,
                    cantidad: detalle.cantidad,
                    lote: detalle.lote,
                    fechaCaducidad: detalle.fechaCaducidad,
                    tipoSalida: "A otra bodega",
                    esCompensacion: true
                });
            }

            await tx.ordenSalidaDetalle.delete({ where: { id: detalleId } });
        });

        await AuditLogger.log({
            usuarioId: user.id,
            centroId: detalle.ordenSalida.centroId,
            bodegaId: detalle.ordenSalida.bodegaId,
            accion: "eliminar",
            entidad: "OrdenSalidaDetalle",
            entidadId: detalleId,
            detalle: {
                bodegaOrigenId: detalle.ordenSalida.bodegaId,
                ...(esTraspaso && bodegaDestinoId ? { bodegaDestinoId } : {})
            }
        });
        revalidatePath("/stock");
        revalidatePath("/salidas/registros");
        revalidatePath("/reporte");
        return { ok: true, message: "Detalle de salida eliminado." };
    } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : "No se pudo eliminar el detalle." };
    }
}

function leerDetallesSalida(formData: FormData): DetalleSalidaForm[] {
    const productos = formData.getAll("productoId");
    const cantidades = formData.getAll("cantidad");
    const lotes = formData.getAll("lote");
    const caducidades = formData.getAll("fechaCaducidad");

    return productos.map((productoId, index) => ({
        productoId: Number(productoId),
        cantidad: Number(cantidades[index]),
        lote: lotes[index]?.toString() ?? "",
        fechaCaducidad: new Date(caducidades[index]?.toString() ?? "")
    }));
}

async function descontarStock(
    tx: Tx,
    input: {
        productoId: number;
        bodegaId: string;
        cantidad: number;
        lote: string;
        fechaCaducidad: Date;
        tipoSalida: string;
        esCompensacion?: boolean;
    }
): Promise<void> {
    const stock = await tx.stock.findUnique({
        where: {
            stock_lote_unico: {
                productoId: input.productoId,
                bodegaId: input.bodegaId,
                lote: input.lote,
                fechaCaducidad: input.fechaCaducidad
            }
        }
    });

    if (!stock || stock.cantidadDisponible <= 0) {
        throw new Error(`El lote "${input.lote}" no tiene stock disponible (saldo: 0).`);
    }

    if (stock.cantidadDisponible < input.cantidad) {
        throw new Error(`Stock insuficiente para el lote "${input.lote}". Solicitado: ${input.cantidad}, disponible: ${stock.cantidadDisponible}.`);
    }

    if (!input.esCompensacion) {
        const validacion = validarSalidaLoteCaducado(input.tipoSalida, stock.fechaCaducidad);
        if (!validacion.valido) {
            throw new Error(validacion.motivo);
        }
    }

    await tx.stock.update({
        where: { id: stock.id },
        data: {
            cantidadDisponible: { decrement: input.cantidad },
            fechaUltimaActualizacion: new Date()
        }
    });
}

async function devolverStock(
    tx: Tx,
    input: { productoId: number; bodegaId: string; cantidad: number; lote: string; fechaCaducidad: Date }
): Promise<void> {
    await tx.stock.upsert({
        where: {
            stock_lote_unico: {
                productoId: input.productoId,
                bodegaId: input.bodegaId,
                lote: input.lote,
                fechaCaducidad: input.fechaCaducidad
            }
        },
        update: {
            cantidadDisponible: { increment: input.cantidad },
            fechaUltimaActualizacion: new Date()
        },
        create: {
            productoId: input.productoId,
            bodegaId: input.bodegaId,
            cantidadDisponible: input.cantidad,
            stockMinimo: 0,
            lote: input.lote,
            fechaCaducidad: input.fechaCaducidad,
            fechaUltimaActualizacion: new Date()
        }
    });
}

export async function descargarComprobanteSalidaAction(
    ordenId: string
): Promise<{ ok: boolean; base64?: string; filename?: string; error?: string }> {
    try {
        const orden = await cargarOrdenParaComprobante(ordenId);

        if (!orden) {
            return { ok: false, error: "Orden de salida no encontrada" };
        }

        await validarLecturaComprobanteEnAlcance(orden.centroId, orden.bodegaId);

        const pdfBuffer = await generarComprobanteSalidaPDF(orden);

        return {
            ok: true,
            base64: pdfBuffer.toString("base64"),
            filename: `comprobante-salida-${orden.id}.pdf`
        };
    } catch (error) {
        return {
            ok: false,
            error: error instanceof Error ? error.message : "Error al generar comprobante PDF"
        };
    }
}

export async function reenviarComprobanteSalidaAction(ordenId: string, correo: string): Promise<ActionState> {
    try {
        const user = await requireSessionUser();
        if (!puedeOperarSalida(user.rol)) {
            return { ok: false, message: "No tienes permiso para enviar comprobantes." };
        }

        const parsed = reenvioComprobanteSchema.safeParse({ ordenId, correo });
        if (!parsed.success) {
            return { ok: false, message: parsed.error.issues[0]?.message ?? "Datos inválidos." };
        }

        const orden = await prisma.ordenSalida.findUnique({
            where: { id: parsed.data.ordenId },
            select: { id: true, centroId: true, bodegaId: true, correoDestino: true }
        });
        if (!orden) {
            return { ok: false, message: "Orden de salida no encontrada." };
        }
        await validarCentroBodegaEnAlcance(orden.centroId, orden.bodegaId);

        if (orden.correoDestino !== parsed.data.correo) {
            await prisma.ordenSalida.update({
                where: { id: orden.id },
                data: { correoDestino: parsed.data.correo }
            });
        }

        const envio = await enviarComprobanteSalida({
            ordenId: orden.id,
            usuarioId: user.id,
            para: parsed.data.correo,
            reenvio: true
        });
        revalidatePath("/salidas/registros");

        if (envio.ok) {
            return { ok: true, message: `Comprobante enviado a ${parsed.data.correo}.` };
        }
        if (envio.omitido) {
            return { ok: false, message: "El envío de correos no está configurado en este entorno." };
        }
        return { ok: false, message: `No se pudo enviar el comprobante: ${envio.error}` };
    } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : "No se pudo enviar el comprobante." };
    }
}

export async function anularPrestamoAction(ordenSalidaId: string, motivo: string): Promise<ActionState> {
    try {
        const user = await requireSessionUser();
        if (!puedeOperarSalida(user.rol)) {
            return { ok: false, message: "No tienes permiso para anular préstamos." };
        }

        const motivoTrim = motivo?.trim();
        if (!motivoTrim || motivoTrim.length < 5) {
            return { ok: false, message: "Debe ingresar un motivo de anulación detallado (mínimo 5 caracteres)." };
        }

        const orden = await prisma.ordenSalida.findUnique({
            where: { id: ordenSalidaId },
            include: {
                detalles: true
            }
        });

        if (!orden) {
            return { ok: false, message: "La orden de préstamo no existe." };
        }

        if (!orden.centroDestinoId || !orden.estadoPrestamo) {
            return { ok: false, message: "La orden especificada no corresponde a un préstamo intercentros." };
        }

        await validarCentroBodegaEnAlcance(orden.centroId, orden.bodegaId);

        if (orden.estadoPrestamo !== "EN_TRANSITO") {
            return { ok: false, message: "Solo se pueden anular préstamos que se encuentren en estado 'EN_TRANSITO'." };
        }

        await prisma.$transaction(async (tx) => {
            await bloquearYValidarAcreditaciones(tx, [{
                bodegaId: orden.bodegaId,
                productoIds: orden.detalles.map((detalle) => detalle.productoId)
            }]);
            const { count } = await tx.ordenSalida.updateMany({
                where: {
                    id: orden.id,
                    estadoPrestamo: "EN_TRANSITO"
                },
                data: {
                    estadoPrestamo: "ANULADO",
                    observacionRecepcion: `Anulado: ${motivoTrim}`
                }
            });

            if (count !== 1) {
                throw new Error("PRESTAMO_YA_PROCESADO");
            }

            // Devolver stock a la bodega de origen por lote y caducidad
            for (const d of orden.detalles) {
                await devolverStock(tx, {
                    productoId: d.productoId,
                    bodegaId: orden.bodegaId,
                    cantidad: d.cantidad,
                    lote: d.lote,
                    fechaCaducidad: d.fechaCaducidad
                });
            }
        });

        await AuditLogger.log({
            usuarioId: user.id,
            centroId: orden.centroId,
            bodegaId: orden.bodegaId,
            accion: "anular",
            entidad: "OrdenSalida",
            entidadId: orden.id,
            detalle: {
                tipoSalida: orden.tipoSalida,
                centroOrigenId: orden.centroId,
                centroDestinoId: orden.centroDestinoId,
                codigoRecepcion: orden.codigoRecepcion,
                motivo: motivoTrim
            }
        });

        revalidatePath("/stock");
        revalidatePath("/salidas/registros");
        revalidatePath("/reporte");

        return { ok: true, message: "Préstamo anulado y stock restituido a la bodega de origen exitosamente." };
    } catch (error) {
        if (error instanceof Error && error.message === "PRESTAMO_YA_PROCESADO") {
            return { ok: false, message: "El préstamo ya fue recibido o anulado." };
        }
        return {
            ok: false,
            message: error instanceof Error ? error.message : "Error al anular el préstamo."
        };
    }
}
