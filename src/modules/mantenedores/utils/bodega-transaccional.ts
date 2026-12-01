import type { Prisma, TipoBodega } from "@prisma/client";

// lib
import {
    bloquearBodegasPorId,
    bloquearCentroPorId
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

export async function actualizarBodegaTransaccional(
    tx: Prisma.TransactionClient,
    input: ActualizarBodegaTransaccionalInput
): Promise<void> {
    if (input.estado) {
        const centro = await bloquearCentroPorId(tx, input.centroId);
        if (!centro.estado) {
            throw new Error("No se puede crear ni activar una bodega mientras el centro de salud esté inactivo.");
        }
    }

    const bodegasBloqueadas = await bloquearBodegasPorId(tx, [input.id], { permitirInactivas: true });
    const bodegaBloqueada = bodegasBloqueadas.get(input.id);

    if (!bodegaBloqueada) {
        throw new Error("La bodega no existe.");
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
