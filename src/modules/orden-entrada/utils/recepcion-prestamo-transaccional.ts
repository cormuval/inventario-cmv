import type { Prisma } from "@prisma/client";

// lib
import { bloquearYValidarAcreditaciones } from "@/shared/lib/compatibilidad-stock-transaccional";

// utils
import { fechaHoyChile } from "@/shared/utils/filtros-registros";

export interface DetalleRecepcionPrestamoTransaccional {
    productoId: number;
    cantidad: number;
    lote: string;
    fechaCaducidad: Date;
}

export interface ConfirmarRecepcionPrestamoTransaccionalInput {
    ordenSalidaId: string;
    centroDestinoId: string;
    centroOrigenNombre: string;
    bodegaOrigenNombre: string;
    bodegaDestinoId: string;
    usuarioReceptorId: string;
    codigoRecepcion: string;
    observacionRecepcion: string | null;
    detalles: readonly DetalleRecepcionPrestamoTransaccional[];
}

export async function confirmarRecepcionPrestamoTransaccional(
    tx: Prisma.TransactionClient,
    input: ConfirmarRecepcionPrestamoTransaccionalInput
): Promise<void> {
    const productosBloqueados = await bloquearYValidarAcreditaciones(tx, [{
        bodegaId: input.bodegaDestinoId,
        productoIds: input.detalles.map((detalle) => detalle.productoId)
    }], {
        validarBodegasBloqueadas: (bodegasBloqueadas) => {
            const bodegaBloqueada = bodegasBloqueadas.get(input.bodegaDestinoId);

            if (!bodegaBloqueada || bodegaBloqueada.centroId !== input.centroDestinoId) {
                throw new Error("La bodega seleccionada no existe o no pertenece al centro de salud receptor.");
            }
        }
    });
    const { count } = await tx.ordenSalida.updateMany({
        where: {
            id: input.ordenSalidaId,
            estadoPrestamo: "EN_TRANSITO"
        },
        data: {
            estadoPrestamo: "RECEPCIONADO",
            fechaRecepcion: new Date(),
            usuarioReceptorId: input.usuarioReceptorId,
            bodegaDestinoId: input.bodegaDestinoId,
            observacionRecepcion: input.observacionRecepcion
        }
    });

    if (count !== 1) {
        throw new Error("PRESTAMO_YA_PROCESADO");
    }

    for (const detalle of input.detalles) {
        await tx.stock.upsert({
            where: {
                stock_lote_unico: {
                    productoId: detalle.productoId,
                    bodegaId: input.bodegaDestinoId,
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
                bodegaId: input.bodegaDestinoId,
                cantidadDisponible: detalle.cantidad,
                lote: detalle.lote,
                fechaCaducidad: detalle.fechaCaducidad
            }
        });
    }

    await tx.ordenEntrada.create({
        data: {
            fecha: new Date(`${fechaHoyChile()}T00:00:00.000Z`),
            usuarioId: input.usuarioReceptorId,
            bodegaId: input.bodegaDestinoId,
            centroId: input.centroDestinoId,
            origen: `Traspaso desde ${input.centroOrigenNombre} (${input.bodegaOrigenNombre})`,
            codigoRecepcion: input.codigoRecepcion,
            detalles: {
                create: input.detalles.map((detalle) => ({
                    productoId: detalle.productoId,
                    categoria: productosBloqueados.get(detalle.productoId)?.linea ?? "Clínico",
                    fechaCaducidad: detalle.fechaCaducidad,
                    cantidad: detalle.cantidad,
                    lote: detalle.lote
                }))
            }
        }
    });
}
