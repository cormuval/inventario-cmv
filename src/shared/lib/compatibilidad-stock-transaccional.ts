import { Prisma, type TipoBodega } from "@prisma/client";

// utils
import {
    obtenerMensajeIncompatibilidad,
    sonProductosCompatiblesConBodega
} from "@/shared/utils/compatibilidad-bodega-producto";

export interface BodegaBloqueada {
    centroId: string;
    tipo: TipoBodega;
    estado: boolean;
}

export interface CentroBloqueado {
    estado: boolean;
}

export async function bloquearCentroPorId(
    tx: Prisma.TransactionClient,
    centroId: string
): Promise<CentroBloqueado> {
    const centros = await tx.$queryRaw<Array<{ estado: boolean | number }>>(
        Prisma.sql`
            SELECT \`Estado\` AS estado
            FROM \`Centro\`
            WHERE \`ID_Centro\` = ${centroId}
            FOR UPDATE
        `
    );
    const centro = centros[0];

    if (!centro) {
        throw new Error("El centro de salud no existe.");
    }

    return { estado: Boolean(centro.estado) };
}

type ProductoConLinea = {
    linea: string;
};

interface Acreditacion {
    bodegaId: string;
    productoIds: readonly number[];
}

interface OpcionesValidacionAcreditaciones {
    validarBodegasBloqueadas?: (bodegas: ReadonlyMap<string, BodegaBloqueada>) => void;
}

interface OpcionesBloqueoBodegas {
    permitirInactivas?: boolean;
}

export function validarCentrosBodegasBloqueadas(
    bodegas: ReadonlyMap<string, BodegaBloqueada>,
    centrosEsperadosPorBodega: Readonly<Record<string, string>>
): void {
    for (const [bodegaId, centroIdEsperado] of Object.entries(centrosEsperadosPorBodega)) {
        if (bodegas.get(bodegaId)?.centroId !== centroIdEsperado) {
            throw new Error("La bodega seleccionada ya no pertenece al centro esperado.");
        }
    }
}

export async function bloquearBodegasPorId(
    tx: Prisma.TransactionClient,
    bodegaIds: readonly string[],
    opciones: OpcionesBloqueoBodegas = {}
): Promise<Map<string, BodegaBloqueada>> {
    const idsOrdenados = [...new Set(bodegaIds)].sort();

    if (idsOrdenados.length === 0) {
        return new Map();
    }

    const bodegas = await tx.$queryRaw<Array<{
        id: string;
        centroId: string;
        tipo: TipoBodega;
        estado: boolean | number;
    }>>(
        Prisma.sql`
            SELECT \`ID_Bodega\` AS id, \`ID_Centro\` AS centroId, \`Tipo\` AS tipo, \`Estado\` AS estado
            FROM \`Bodega\`
            WHERE \`ID_Bodega\` IN (${Prisma.join(idsOrdenados)})
            FOR UPDATE
        `
    );
    const bodegasPorId = new Map<string, BodegaBloqueada>(
        bodegas.map((bodega) => [
            bodega.id,
            { centroId: bodega.centroId, tipo: bodega.tipo, estado: Boolean(bodega.estado) }
        ])
    );

    if (idsOrdenados.some((id) => !bodegasPorId.has(id))) {
        throw new Error("La bodega no existe.");
    }

    if (!opciones.permitirInactivas && [...bodegasPorId.values()].some((bodega) => !bodega.estado)) {
        throw new Error("La bodega está inactiva.");
    }

    return bodegasPorId;
}

export async function bloquearYValidarAcreditaciones(
    tx: Prisma.TransactionClient,
    acreditaciones: readonly Acreditacion[],
    opciones: OpcionesValidacionAcreditaciones = {}
): Promise<Map<number, ProductoConLinea>> {
    const bodegasPorId = await bloquearBodegasPorId(
        tx,
        acreditaciones.map((acreditacion) => acreditacion.bodegaId)
    );
    opciones.validarBodegasBloqueadas?.(bodegasPorId);
    const productoIds = [...new Set(acreditaciones.flatMap((acreditacion) => acreditacion.productoIds))].sort(
        (primero, segundo) => primero - segundo
    );

    if (productoIds.length === 0) {
        return new Map();
    }

    const productos = await tx.$queryRaw<Array<{ id: number; linea: string }>>(
        Prisma.sql`
            SELECT \`ID_Product\` AS id, \`Linea\` AS linea
            FROM \`Producto\`
            WHERE \`ID_Product\` IN (${Prisma.join(productoIds)})
        `
    );
    const productosPorId = new Map<number, ProductoConLinea>(
        productos.map((producto) => [producto.id, { linea: producto.linea }])
    );

    for (const productoId of productoIds) {
        if (!productosPorId.has(productoId)) {
            throw new Error("El producto no existe.");
        }
    }

    for (const acreditacion of acreditaciones) {
        const bodega = bodegasPorId.get(acreditacion.bodegaId);

        if (!bodega) {
            throw new Error("La bodega no existe.");
        }

        const productosAcreditados = acreditacion.productoIds.map((productoId) => {
            const producto = productosPorId.get(productoId);

            if (!producto) {
                throw new Error("El producto no existe.");
            }

            return producto;
        });

        if (!sonProductosCompatiblesConBodega(bodega.tipo, productosAcreditados)) {
            throw new Error(obtenerMensajeIncompatibilidad(bodega.tipo));
        }
    }

    return productosPorId;
}
