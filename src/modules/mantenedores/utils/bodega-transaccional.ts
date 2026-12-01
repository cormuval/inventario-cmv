import type { Prisma, TipoBodega } from "@prisma/client";

// lib
import {
    bloquearBodegasPorId,
    bloquearCentroPorId,
    type BodegaBloqueada
} from "@/shared/lib/compatibilidad-stock-transaccional";

// utils
import {
    obtenerMensajeIncompatibilidad,
    sonProductosCompatiblesConBodega
} from "@/shared/utils/compatibilidad-bodega-producto";

export interface ActualizarBodegaTransaccionalInput {
    id: string;
    nombre: string;
    centroId: string;
    tipo: TipoBodega;
    estado: boolean;
}

export interface CambiarEstadoBodegaTransaccionalInput {
    id: string;
    estado: boolean;
}

const MENSAJE_STOCK_POSITIVO = "No se puede desactivar la bodega porque mantiene existencias de stock disponibles. Debe realizar los traspasos o salidas correspondientes antes de darla de baja.";

async function validarSinStockPositivo(tx: Prisma.TransactionClient, bodegaId: string): Promise<void> {
    const stockPositivo = await tx.stock.findFirst({
        where: { bodegaId, cantidadDisponible: { gt: 0 } }
    });
    if (stockPositivo) {
        throw new Error(MENSAJE_STOCK_POSITIVO);
    }
}

export async function actualizarBodegaTransaccional(
    tx: Prisma.TransactionClient,
    input: ActualizarBodegaTransaccionalInput
): Promise<void> {
    const bodegasBloqueadas = await bloquearBodegasPorId(tx, [input.id], { permitirInactivas: true });
    const bodegaBloqueada = bodegasBloqueadas.get(input.id);

    if (!bodegaBloqueada) {
        throw new Error("La bodega no existe.");
    }

    if (bodegaBloqueada.estado && !input.estado) {
        await validarSinStockPositivo(tx, input.id);
    }

    if (input.estado) {
        const centro = await bloquearCentroPorId(tx, input.centroId);
        if (!centro.estado) {
            throw new Error("No se puede crear ni activar una bodega mientras el centro de salud esté inactivo.");
        }
    }

    if (bodegaBloqueada.tipo !== input.tipo) {
        const stockPositivo = await tx.stock.findMany({
            where: { bodegaId: input.id, cantidadDisponible: { gt: 0 } },
            include: { producto: { select: { linea: true } } }
        });

        if (!sonProductosCompatiblesConBodega(input.tipo, stockPositivo.map((stock) => stock.producto))) {
            throw new Error(obtenerMensajeIncompatibilidad(input.tipo));
        }
    }

    await tx.bodega.update({
        where: { id: input.id },
        data: {
            nombre: input.nombre,
            centroId: input.centroId,
            tipo: input.tipo,
            estado: input.estado
        }
    });
}

export async function cambiarEstadoBodegaTransaccional(
    tx: Prisma.TransactionClient,
    input: CambiarEstadoBodegaTransaccionalInput
): Promise<BodegaBloqueada> {
    const bodegas = await bloquearBodegasPorId(tx, [input.id], { permitirInactivas: true });
    const bodega = bodegas.get(input.id);
    if (!bodega) {
        throw new Error("La bodega no existe.");
    }

    if (input.estado) {
        const centro = await bloquearCentroPorId(tx, bodega.centroId);
        if (!centro.estado) {
            throw new Error("No se puede crear ni activar una bodega mientras el centro de salud esté inactivo.");
        }
    } else {
        await validarSinStockPositivo(tx, input.id);
    }

    await tx.bodega.update({
        where: { id: input.id },
        data: { estado: input.estado }
    });

    return bodega;
}
