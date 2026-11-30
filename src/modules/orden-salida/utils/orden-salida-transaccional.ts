import type { Prisma, PrismaClient, TipoBodega } from "@prisma/client";

// lib
import {
    bloquearYValidarAcreditaciones,
    validarCentrosBodegasBloqueadas
} from "@/shared/lib/compatibilidad-stock-transaccional";

// utils
import { validarSalidaLoteCaducado } from "@/modules/stock/utils/movimientos";
import {
    obtenerMensajeIncompatibilidad,
    sonProductosCompatiblesConBodega
} from "@/shared/utils/compatibilidad-bodega-producto";

export interface DetalleSalidaTransaccional {
    productoId: number;
    cantidad: number;
    lote: string;
    fechaCaducidad: Date;
}

export interface CrearOrdenSalidaTransaccionalInput {
    fecha: Date;
    usuarioId: string;
    bodegaId: string;
    bodegaDestinoId: string | null;
    tipoSalida: string;
    centroId: string;
    centroDestinoId: string | null;
    destino: string;
    codigoSalida: string | null;
    correoDestino: string | null;
    codigoRecepcion: string | null;
    estadoPrestamo: string | null;
    fechaLimiteRecepcion: Date | null;
    advertenciaCaducidadAceptada: boolean;
    detalles: readonly DetalleSalidaTransaccional[];
}

export interface AnularPrestamoTransaccionalInput {
    ordenSalidaId: string;
    bodegaId: string;
    centroId: string;
    motivo: string;
    detalles: readonly DetalleSalidaTransaccional[];
}

export async function obtenerErrorCompatibilidadDestino(
    cliente: Pick<PrismaClient, "producto">,
    tipoBodega: TipoBodega,
    detalles: readonly DetalleSalidaTransaccional[]
): Promise<string | null> {
    const productos = await cliente.producto.findMany({
        where: { id: { in: [...new Set(detalles.map((detalle) => detalle.productoId))] } },
        select: { linea: true }
    });

    return sonProductosCompatiblesConBodega(tipoBodega, productos)
        ? null
        : obtenerMensajeIncompatibilidad(tipoBodega);
}

export async function asegurarCompatibilidadDestino(
    cliente: Pick<PrismaClient, "bodega" | "producto">,
    bodegaId: string,
    detalles: readonly DetalleSalidaTransaccional[]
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

export async function crearOrdenSalidaTransaccional(
    tx: Prisma.TransactionClient,
    input: CrearOrdenSalidaTransaccionalInput
): Promise<{ id: string }> {
    const tipoNormalizado = input.tipoSalida.trim().toLowerCase();
    const esTraspasoBodega = tipoNormalizado === "a otra bodega";
    const esAOtroCentro = tipoNormalizado === "a otros centros";

    const acreditaciones = [
        { bodegaId: input.bodegaId, productoIds: [] },
        ...((esTraspasoBodega || esAOtroCentro) && input.bodegaDestinoId
            ? [{
                bodegaId: input.bodegaDestinoId,
                productoIds: input.detalles.map((detalle) => detalle.productoId)
            }]
            : [])
    ];
    const centrosEsperados: Record<string, string> = { [input.bodegaId]: input.centroId };
    if (input.bodegaDestinoId && esTraspasoBodega) {
        centrosEsperados[input.bodegaDestinoId] = input.centroId;
    }
    if (input.bodegaDestinoId && esAOtroCentro && input.centroDestinoId) {
        centrosEsperados[input.bodegaDestinoId] = input.centroDestinoId;
    }
    await bloquearYValidarAcreditaciones(tx, acreditaciones, {
        validarBodegasBloqueadas: (bodegas) => validarCentrosBodegasBloqueadas(bodegas, centrosEsperados)
    });

    const nuevaOrden = await tx.ordenSalida.create({
        data: {
            fecha: input.fecha,
            usuarioId: input.usuarioId,
            bodegaId: input.bodegaId,
            bodegaDestinoId: input.bodegaDestinoId,
            tipoSalida: input.tipoSalida,
            centroId: input.centroId,
            centroDestinoId: esAOtroCentro ? input.centroDestinoId : null,
            destino: input.destino,
            codigoSalida: input.codigoSalida,
            correoDestino: input.correoDestino,
            codigoRecepcion: esAOtroCentro ? input.codigoRecepcion : null,
            estadoPrestamo: esAOtroCentro ? input.estadoPrestamo : null,
            fechaLimiteRecepcion: esAOtroCentro ? input.fechaLimiteRecepcion : null,
            advertenciaCaducidadAceptada: input.advertenciaCaducidadAceptada
        }
    });

    for (const detalle of input.detalles) {
        await descontarStock(tx, {
            ...detalle,
            bodegaId: input.bodegaId,
            tipoSalida: input.tipoSalida
        });

        if (esTraspasoBodega && input.bodegaDestinoId) {
            await devolverStock(tx, {
                ...detalle,
                bodegaId: input.bodegaDestinoId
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
}

export async function descontarStock(
    tx: Prisma.TransactionClient,
    input: DetalleSalidaTransaccional & { bodegaId: string; tipoSalida: string; esCompensacion?: boolean }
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

export async function devolverStock(
    tx: Prisma.TransactionClient,
    input: DetalleSalidaTransaccional & { bodegaId: string }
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

export async function anularPrestamoTransaccional(
    tx: Prisma.TransactionClient,
    input: AnularPrestamoTransaccionalInput
): Promise<void> {
    await bloquearYValidarAcreditaciones(tx, [{
        bodegaId: input.bodegaId,
        productoIds: input.detalles.map((detalle) => detalle.productoId)
    }], {
        validarBodegasBloqueadas: (bodegas) => validarCentrosBodegasBloqueadas(bodegas, {
            [input.bodegaId]: input.centroId
        })
    });
    const { count } = await tx.ordenSalida.updateMany({
        where: {
            id: input.ordenSalidaId,
            estadoPrestamo: "EN_TRANSITO"
        },
        data: {
            estadoPrestamo: "ANULADO",
            observacionRecepcion: `Anulado: ${input.motivo}`
        }
    });

    if (count !== 1) {
        throw new Error("PRESTAMO_YA_PROCESADO");
    }

    for (const detalle of input.detalles) {
        await devolverStock(tx, {
            ...detalle,
            bodegaId: input.bodegaId
        });
    }
}
