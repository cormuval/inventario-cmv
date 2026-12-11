// Reglas de stock (R4, R9, R10): la tabla Stock de AppSheet es la fuente de verdad.

// utils
import { esProductoCompatibleConBodega } from "../../../src/shared/utils/compatibilidad-bodega-producto";

// migracion
import {
    claveComparable,
    claveFecha,
    claveUnica,
    entero,
    fecha,
    fechaHoraSantiago,
    normalizarLoteCaducidad,
    nuevaTabla,
    rechazo,
    texto
} from "./normalizar";
import type { BodegaDestino, Rechazo, StockDestino, StockOrigen, TablaTransformada } from "./tipos";

export type BodegaStock = Pick<BodegaDestino, "id" | "centroId" | "tipo">;

export interface ContextoStock {
    // solo bodegas migradas
    bodegas: readonly BodegaStock[];
    bodegasPrueba: Set<string>;
    // productoId -> linea, solo productos migrados
    productos: Map<number, string>;
    ahora: Date;
}

interface CandidatoStock {
    filaDestino: StockDestino;
    tieneFechaActualizacion: boolean;
    bodegaTipo: BodegaDestino["tipo"];
    lineaProducto: string;
    advertencias: Rechazo[];
}

function esMasReciente(candidato: CandidatoStock, actual: CandidatoStock): boolean {
    if (candidato.tieneFechaActualizacion !== actual.tieneFechaActualizacion) {
        return candidato.tieneFechaActualizacion;
    }
    const diferenciaFecha =
        candidato.filaDestino.fechaUltimaActualizacion.getTime() - actual.filaDestino.fechaUltimaActualizacion.getTime();
    if (diferenciaFecha !== 0) {
        return diferenciaFecha > 0;
    }
    return candidato.filaDestino.id > actual.filaDestino.id;
}

export function transformarStock(filas: StockOrigen[], contexto: ContextoStock): TablaTransformada<StockDestino> {
    const resultado = nuevaTabla<StockDestino>(filas.length);
    const vistos = new Set<string>();
    const bodegasPorId = new Map(contexto.bodegas.map((bodega) => [bodega.id, bodega]));
    const grupos = new Map<string, CandidatoStock[]>();

    for (const fila of filas) {
        const id = claveUnica("Stock", fila.ID_Stock, vistos, resultado);
        if (id === null) continue;

        const bodegaId = texto(fila.ID_Bodega);
        const bodega = bodegaId === null ? undefined : bodegasPorId.get(bodegaId);
        if (bodegaId === null || bodega === undefined) {
            const regla = bodegaId !== null && contexto.bodegasPrueba.has(bodegaId) ? "centro_prueba" : "bodega_inexistente";
            resultado.rechazos.push(rechazo("Stock", id, regla, `Bodega ${bodegaId ?? "vacía"} no migrada (cantidad ${entero(fila.Cantidad_Disponible) ?? 0})`));
            continue;
        }
        const productoId = entero(fila.ID_Product);
        const lineaProducto = productoId === null ? undefined : contexto.productos.get(productoId);
        if (productoId === null || lineaProducto === undefined) {
            resultado.rechazos.push(rechazo("Stock", id, "producto_inexistente", `Producto ${productoId ?? "vacío"} no migrado (cantidad ${entero(fila.Cantidad_Disponible) ?? 0})`));
            continue;
        }

        const advertencias: Rechazo[] = [];
        let cantidadDisponible = entero(fila.Cantidad_Disponible);
        if (cantidadDisponible === null) {
            cantidadDisponible = 0;
            advertencias.push(rechazo("Stock", id, "cantidad_nula", "Cantidad disponible nula: se usa 0"));
        }
        const loteCaducidad = normalizarLoteCaducidad("Stock", id, fila.Lote, fila.Fecha_Caducidad);
        advertencias.push(...loteCaducidad.advertencias);

        const fechaActualizacion = fecha(fila.Fecha_Ultima_Actualizacion);
        const fechaUltimaActualizacion =
            fechaActualizacion === null ? contexto.ahora : fechaHoraSantiago(fechaActualizacion);

        const filaDestino: StockDestino = {
            id,
            productoId,
            bodegaId,
            cantidadDisponible,
            fechaUltimaActualizacion,
            stockMinimo: 0,
            lote: loteCaducidad.lote,
            fechaCaducidad: loteCaducidad.fechaCaducidad
        };

        // stock_lote_unico: MySQL compara el lote sin distinguir mayúsculas ni acentos.
        const clave = `${productoId}|${bodegaId}|${claveComparable(loteCaducidad.lote)}|${claveFecha(loteCaducidad.fechaCaducidad)}`;
        const candidato: CandidatoStock = {
            filaDestino,
            tieneFechaActualizacion: fechaActualizacion !== null,
            bodegaTipo: bodega.tipo,
            lineaProducto,
            advertencias
        };
        const grupo = grupos.get(clave);
        if (grupo === undefined) {
            grupos.set(clave, [candidato]);
        } else {
            grupo.push(candidato);
        }
    }

    for (const grupo of grupos.values()) {
        let ganador = grupo[0];
        let cantidadTotal = ganador.filaDestino.cantidadDisponible;
        for (let i = 1; i < grupo.length; i++) {
            const candidato = grupo[i];
            cantidadTotal += candidato.filaDestino.cantidadDisponible;
            if (esMasReciente(candidato, ganador)) {
                ganador = candidato;
            }
        }

        resultado.aceptados.push({
            ...ganador.filaDestino,
            cantidadDisponible: cantidadTotal,
            stockMinimo: 0
        });
        for (const candidato of grupo) {
            resultado.advertencias.push(...candidato.advertencias);
        }

        if (!esProductoCompatibleConBodega(ganador.bodegaTipo, ganador.lineaProducto)) {
            resultado.advertencias.push(
                rechazo(
                    "Stock",
                    ganador.filaDestino.id,
                    "linea_incompatible",
                    `Producto ${ganador.filaDestino.productoId} (línea "${ganador.lineaProducto}") en bodega ${ganador.filaDestino.bodegaId} (${ganador.bodegaTipo})`
                )
            );
        }

        for (const candidato of grupo) {
            if (candidato === ganador) continue;
            resultado.rechazos.push(
                rechazo("Stock", candidato.filaDestino.id, "stock_consolidado", `Consolidado en ${ganador.filaDestino.id}`)
            );
        }
    }

    return resultado;
}
