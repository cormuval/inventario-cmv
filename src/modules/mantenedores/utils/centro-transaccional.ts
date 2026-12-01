import type { Prisma, TipoBodega } from "@prisma/client";

// lib
import { bloquearCentroPorId, type CentroBloqueado } from "@/shared/lib/compatibilidad-stock-transaccional";

export interface CrearBodegaTransaccionalInput {
    nombre: string;
    centroId: string;
    tipo: TipoBodega;
    estado: boolean;
}

export interface CambiarCentroTransaccionalInput {
    id: string;
    nombre?: string;
    estado: boolean;
}

export async function crearBodegaTransaccional(
    tx: Prisma.TransactionClient,
    input: CrearBodegaTransaccionalInput
): Promise<{ id: string }> {
    const centro = await bloquearCentroPorId(tx, input.centroId);
    if (!centro.estado) {
        throw new Error("No se puede crear ni activar una bodega mientras el centro de salud esté inactivo.");
    }

    return tx.bodega.create({ data: input });
}

export async function cambiarCentroTransaccional(
    tx: Prisma.TransactionClient,
    input: CambiarCentroTransaccionalInput
): Promise<CentroBloqueado> {
    const centro = await bloquearCentroPorId(tx, input.id);

    if (centro.estado && !input.estado) {
        const bodegasActivas = await tx.bodega.count({ where: { centroId: input.id, estado: true } });
        if (bodegasActivas > 0) {
            throw new Error(`No se puede desactivar el centro porque contiene ${bodegasActivas} bodega(s) activa(s). Desactívelas primero.`);
        }

        const usuariosActivos = await tx.usuario.count({ where: { centroId: input.id, estado: true } });
        if (usuariosActivos > 0) {
            throw new Error(`No se puede desactivar el centro porque contiene ${usuariosActivos} usuario(s) activo(s). Reasígnelos o desactívelos primero.`);
        }
    }

    const data: Prisma.CentroUpdateInput = { estado: input.estado };
    if (input.nombre !== undefined) data.nombre = input.nombre;
    await tx.centro.update({ where: { id: input.id }, data });
    return centro;
}
