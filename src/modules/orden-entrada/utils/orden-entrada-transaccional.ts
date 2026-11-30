import type { Prisma } from "@prisma/client";

// lib
import {
    bloquearYValidarAcreditaciones,
    validarCentrosBodegasBloqueadas
} from "@/shared/lib/compatibilidad-stock-transaccional";

// utils
import { calcularStockMinimo } from "@/modules/stock/utils/movimientos";

export interface DetalleEntradaTransaccional {
    productoId: number;
    fechaCaducidad: Date;
    cantidad: number;
    lote: string;
}

export interface CrearOrdenEntradaTransaccionalInput {
    fecha: Date;
    usuarioId: string;
    origen: string;
    guiaDespacho: string | null;
    centroId: string;
    bodegaId: string;
    codigoRecepcion: string | null;
    detalles: readonly DetalleEntradaTransaccional[];
}

export async function crearOrdenEntradaTransaccional(
    tx: Prisma.TransactionClient,
    input: CrearOrdenEntradaTransaccionalInput
): Promise<{ id: string }> {
    const productosBloqueados = await bloquearYValidarAcreditaciones(tx, [{
        bodegaId: input.bodegaId,
        productoIds: input.detalles.map((detalle) => detalle.productoId)
    }], {
        validarBodegasBloqueadas: (bodegas) => validarCentrosBodegasBloqueadas(bodegas, {
            [input.bodegaId]: input.centroId
        })
    });
    const nuevaOrden = await tx.ordenEntrada.create({
        data: {
            fecha: input.fecha,
            usuarioId: input.usuarioId,
            origen: input.origen,
            guiaDespacho: input.guiaDespacho,
            centroId: input.centroId,
            bodegaId: input.bodegaId,
            codigoRecepcion: input.codigoRecepcion
        }
    });

    for (const detalle of input.detalles) {
        const productoBloqueado = productosBloqueados.get(detalle.productoId);
        if (!productoBloqueado) {
            throw new Error("Uno de los productos seleccionados no existe o esta inactivo.");
        }
        await tx.ordenEntradaDetalle.create({
            data: {
                ...detalle,
                categoria: productoBloqueado.linea,
                ordenEntradaId: nuevaOrden.id
            }
        });
        await aplicarEntradaStock(tx, {
            productoId: detalle.productoId,
            bodegaId: input.bodegaId,
            cantidad: detalle.cantidad,
            lote: detalle.lote,
            fechaCaducidad: detalle.fechaCaducidad
        });
    }

    return nuevaOrden;
}

export async function aplicarEntradaStock(
    tx: Prisma.TransactionClient,
    input: { productoId: number; bodegaId: string; cantidad: number; lote: string; fechaCaducidad: Date }
): Promise<void> {
    const stockExistente = await tx.stock.findUnique({
        where: {
            stock_lote_unico: {
                productoId: input.productoId,
                bodegaId: input.bodegaId,
                lote: input.lote,
                fechaCaducidad: input.fechaCaducidad
            }
        },
        select: { cantidadDisponible: true }
    });
    const nuevaCantidad = (stockExistente?.cantidadDisponible ?? 0) + input.cantidad;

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
            stockMinimo: calcularStockMinimo(nuevaCantidad),
            fechaUltimaActualizacion: new Date()
        },
        create: {
            productoId: input.productoId,
            bodegaId: input.bodegaId,
            cantidadDisponible: input.cantidad,
            stockMinimo: calcularStockMinimo(input.cantidad),
            lote: input.lote,
            fechaCaducidad: input.fechaCaducidad,
            fechaUltimaActualizacion: new Date()
        }
    });
}

export async function revertirEntradaStock(
    tx: Prisma.TransactionClient,
    input: { productoId: number; bodegaId: string; cantidad: number; lote: string; fechaCaducidad: Date }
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

    if (!stock || stock.cantidadDisponible < input.cantidad) {
        throw new Error("No se puede revertir la entrada porque el stock ya fue consumido.");
    }

    await tx.stock.update({
        where: { id: stock.id },
        data: {
            cantidadDisponible: { decrement: input.cantidad },
            fechaUltimaActualizacion: new Date()
        }
    });
}
