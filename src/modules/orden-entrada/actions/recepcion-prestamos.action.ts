"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

// config
import { ROL_ADMINISTRADOR } from "@/config/auth";

// lib
import { requireSessionUser, puedeOperarEntrada } from "@/shared/lib/auth";
import { bloquearYValidarAcreditaciones } from "@/shared/lib/compatibilidad-stock-transaccional";
import { validarCentroBodegaEnAlcance } from "@/shared/lib/inventario-alcance";
import { AuditLogger } from "@/shared/lib/logger";
import { prisma } from "@/shared/lib/prisma";

// schemas
import {
    buscarPrestamoSchema,
    confirmarRecepcionPrestamoSchema,
    type ConfirmarRecepcionPrestamoInput
} from "@/modules/orden-entrada/schemas/recepcion-prestamos.schema";

// utils
import { normalizarCodigoRecepcion } from "@/modules/orden-salida/utils/codigo-recepcion";
import { fechaHoyChile } from "@/shared/utils/filtros-registros";
import { obtenerMensajeIncompatibilidad, sonProductosCompatiblesConBodega } from "@/shared/utils/compatibilidad-bodega-producto";

export interface DetallePrestamoResumen {
    id: string;
    productoId: number;
    productoDescripcion: string;
    linea: string;
    cantidad: number;
    lote: string;
    fechaCaducidad: string;
}

export interface PrestamoEnTransitoDetalle {
    id: string;
    codigo: string;
    centroOrigenNombre: string;
    bodegaOrigenNombre: string;
    centroDestinoId: string;
    bodegaDestinoSugeridaId?: string | null;
    fechaEmision: string;
    fechaLimiteRecepcion?: string | null;
    esDemorado: boolean;
    detalles: DetallePrestamoResumen[];
}

export interface ResultadoBusquedaPrestamo {
    ok: boolean;
    message: string;
    prestamo?: PrestamoEnTransitoDetalle;
}

export interface ResultadoConfirmacionPrestamo {
    ok: boolean;
    message: string;
}

/**
 * Busca un préstamo intercentro mediante su código único de 7 caracteres
 * y valida que el usuario pertenezca al centro de destino asignado.
 */
export async function buscarPrestamoPorCodigoAction(codigo: string): Promise<ResultadoBusquedaPrestamo> {
    try {
        const user = await requireSessionUser();
        const validacion = buscarPrestamoSchema.safeParse({ codigo });
        if (!validacion.success) {
            return {
                ok: false,
                message: "Código no válido. Debe tener 7 caracteres alfanuméricos válidos."
            };
        }

        const codigoNormalizado = normalizarCodigoRecepcion(codigo);

        const orden = await prisma.ordenSalida.findFirst({
            where: {
                codigoRecepcion: codigoNormalizado,
                estadoPrestamo: "EN_TRANSITO"
            },
            include: {
                centro: { select: { nombre: true } },
                bodega: { select: { nombre: true } },
                detalles: {
                    include: {
                        producto: { select: { id: true, descripcion: true, linea: true } }
                    }
                }
            }
        });

        if (!orden) {
            return {
                ok: false,
                message: "Orden de préstamo no encontrada o ya fue recepcionada/anulada."
            };
        }

        if (user.rol !== ROL_ADMINISTRADOR && orden.centroDestinoId !== user.centroId) {
            return {
                ok: false,
                message: "Este préstamo está destinado a otro centro de salud."
            };
        }

        const esDemorado = orden.fechaLimiteRecepcion ? new Date() > orden.fechaLimiteRecepcion : false;

        return {
            ok: true,
            message: "Préstamo localizado con éxito.",
            prestamo: {
                id: orden.id,
                codigo: orden.codigoRecepcion ?? codigoNormalizado,
                centroOrigenNombre: orden.centro?.nombre ?? "Centro de Origen",
                bodegaOrigenNombre: orden.bodega?.nombre ?? "Bodega de Origen",
                centroDestinoId: orden.centroDestinoId ?? "",
                bodegaDestinoSugeridaId: orden.bodegaDestinoId,
                fechaEmision: orden.fecha.toISOString(),
                fechaLimiteRecepcion: orden.fechaLimiteRecepcion?.toISOString() ?? null,
                esDemorado,
                detalles: orden.detalles.map((d) => ({
                    id: d.id,
                    productoId: d.productoId,
                    productoDescripcion: d.producto.descripcion,
                    linea: d.producto.linea,
                    cantidad: d.cantidad,
                    lote: d.lote,
                    fechaCaducidad: d.fechaCaducidad.toISOString()
                }))
            }
        };
    } catch (error) {
        return {
            ok: false,
            message: error instanceof Error ? error.message : "Error al consultar el código de préstamo."
        };
    }
}

/**
 * Confirma la recepción física en el centro de destino, incrementando stock
 * en la bodega receptora y actualizando la orden a RECEPCIONADO de forma atómica.
 */
export async function confirmarRecepcionPrestamoAction(
    input: ConfirmarRecepcionPrestamoInput
): Promise<ResultadoConfirmacionPrestamo> {
    try {
        const user = await requireSessionUser();
        if (!puedeOperarEntrada(user.rol)) {
            return { ok: false, message: "No tienes permiso para recepcionar entradas." };
        }

        const parsed = confirmarRecepcionPrestamoSchema.parse(input);
        const codigoNormalizado = normalizarCodigoRecepcion(parsed.codigo);

        const orden = await prisma.ordenSalida.findFirst({
            where: {
                codigoRecepcion: codigoNormalizado,
                estadoPrestamo: "EN_TRANSITO"
            },
            include: {
                centro: { select: { nombre: true } },
                bodega: { select: { nombre: true } },
                detalles: {
                    include: {
                        producto: { select: { id: true, linea: true } }
                    }
                }
            }
        });

        if (!orden) {
            return {
                ok: false,
                message: "La orden asociada a este código ya no se encuentra en tránsito o no existe."
            };
        }

        if (!orden.centroDestinoId) {
            return {
                ok: false,
                message: "La orden no tiene un centro de destino definido."
            };
        }

        // Validar alcance del usuario sobre centro y bodega de destino
        await validarCentroBodegaEnAlcance(orden.centroDestinoId, parsed.bodegaDestinoId);

        const bodegaDestino = await prisma.bodega.findUnique({
            where: { id: parsed.bodegaDestinoId }
        });

        if (!bodegaDestino || !bodegaDestino.estado || bodegaDestino.centroId !== orden.centroDestinoId) {
            return {
                ok: false,
                message: "La bodega seleccionada no existe o no pertenece al centro de salud receptor."
            };
        }

        if (!sonProductosCompatiblesConBodega(bodegaDestino.tipo, orden.detalles.map((detalle) => detalle.producto))) {
            return {
                ok: false,
                message: obtenerMensajeIncompatibilidad(bodegaDestino.tipo)
            };
        }

        await prisma.$transaction(async (tx) => {
            const productosBloqueados = await bloquearYValidarAcreditaciones(tx, [{
                bodegaId: parsed.bodegaDestinoId,
                productoIds: orden.detalles.map((detalle) => detalle.productoId)
            }], {
                validarBodegasBloqueadas: (bodegasBloqueadas) => {
                    const bodegaBloqueada = bodegasBloqueadas.get(parsed.bodegaDestinoId);

                    if (!bodegaBloqueada || bodegaBloqueada.centroId !== orden.centroDestinoId) {
                        throw new Error("La bodega seleccionada no existe o no pertenece al centro de salud receptor.");
                    }
                }
            });

            // 1. Actualización condicional atómica para prevenir race conditions / doble recepción
            const { count } = await tx.ordenSalida.updateMany({
                where: {
                    id: orden.id,
                    estadoPrestamo: "EN_TRANSITO"
                },
                data: {
                    estadoPrestamo: "RECEPCIONADO",
                    fechaRecepcion: new Date(),
                    usuarioReceptorId: user.id,
                    bodegaDestinoId: parsed.bodegaDestinoId,
                    observacionRecepcion: parsed.observacionRecepcion?.trim() || null
                }
            });

            if (count !== 1) {
                throw new Error("PRESTAMO_YA_PROCESADO");
            }

            // 2. Incrementar stock en la bodega de destino respetando lotes y caducidades
            for (const detalle of orden.detalles) {
                await tx.stock.upsert({
                    where: {
                        stock_lote_unico: {
                            productoId: detalle.productoId,
                            bodegaId: parsed.bodegaDestinoId,
                            lote: detalle.lote,
                            fechaCaducidad: detalle.fechaCaducidad
                        }
                    },
                    update: {
                        cantidadDisponible: { increment: detalle.cantidad },
                        fechaUltimaActualizacion: new Date()
                    },
                    create: {
                        productoId: detalle.productoId,
                        bodegaId: parsed.bodegaDestinoId,
                        cantidadDisponible: detalle.cantidad,
                        lote: detalle.lote,
                        fechaCaducidad: detalle.fechaCaducidad
                    }
                });
            }

            // 3. Registrar OrdenEntrada automática vinculada
            await tx.ordenEntrada.create({
                data: {
                    // `Fecha` es @db.Date: se guarda el día de Chile, no el de UTC (después de las 21:00 ya es mañana en UTC)
                    fecha: new Date(`${fechaHoyChile()}T00:00:00.000Z`),
                    usuarioId: user.id,
                    bodegaId: parsed.bodegaDestinoId,
                    centroId: orden.centroDestinoId as string,
                    origen: `Traspaso desde ${orden.centro?.nombre ?? "Centro Origen"} (${orden.bodega?.nombre ?? "Bodega Origen"})`,
                    codigoRecepcion: codigoNormalizado,
                    detalles: {
                        create: orden.detalles.map((d) => ({
                            productoId: d.productoId,
                            categoria: productosBloqueados.get(d.productoId)?.linea ?? "Clínico",
                            fechaCaducidad: d.fechaCaducidad,
                            cantidad: d.cantidad,
                            lote: d.lote
                        }))
                    }
                }
            });
        });

        // 4. Auditoría con centroId y bodegaId de destino
        await AuditLogger.log({
            usuarioId: user.id,
            centroId: orden.centroDestinoId,
            bodegaId: parsed.bodegaDestinoId,
            accion: "actualizar",
            entidad: "OrdenSalida",
            entidadId: orden.id,
            detalle: {
                operacion: "recepcion_prestamo",
                codigoRecepcion: codigoNormalizado,
                estadoPrestamo: "RECEPCIONADO",
                bodegaDestinoId: parsed.bodegaDestinoId,
                observacion: parsed.observacionRecepcion || null
            }
        });

        revalidatePath("/");
        revalidatePath("/stock");
        revalidatePath("/entradas/registros");
        revalidatePath("/salidas/registros");
        revalidatePath("/reporte");

        return {
            ok: true,
            message: "Préstamo recepcionado exitosamente. Los insumos han ingresado al inventario de la bodega."
        };
    } catch (error) {
        if (error instanceof Error && error.message === "PRESTAMO_YA_PROCESADO") {
            return { ok: false, message: "El préstamo ya fue recibido o anulado." };
        }
        if (error instanceof z.ZodError) {
            return { ok: false, message: error.issues.map((i) => i.message).join(" ") };
        }
        return {
            ok: false,
            message: error instanceof Error ? error.message : "No se pudo confirmar la recepción del préstamo."
        };
    }
}
