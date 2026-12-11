// Reporte de la migración y validación posterior a la carga (spec, secciones 6.3 y 7.2).

// migracion
import { claveComparable, claveFecha } from "./normalizar";
import { TABLAS, type MigracionTransformada, type Rechazo, type Tabla } from "./tipos";

export interface ResumenTabla {
    tabla: Tabla;
    leidos: number;
    migrados: number;
    rechazados: number;
    advertencias: number;
    insertados: number | null;
    cuadra: boolean;
}

export interface Diferencia {
    tabla: Tabla;
    clave: string;
    detalle: string;
}

export interface DestinoCargado {
    ids: Record<Tabla, string[]>;
    stock: { id: string; cantidadDisponible: number }[];
}

export interface FilaDescuadre {
    productoId: number;
    bodegaId: string;
    lote: string;
    caducidad: string;
    calculado: number;
    saldo: number;
    diferencia: number;
}

interface AcumuladorDescuadre {
    productoId: number;
    bodegaId: string;
    lote: string;
    caducidad: string;
    calculado: number;
    saldo: number;
    desdeStock: boolean;
}

export function calcularDescuadreStock(migracion: MigracionTransformada): FilaDescuadre[] {
    const bodegaPorEntrada = new Map(migracion.OrdenEntrada.aceptados.map((orden) => [orden.id, orden.bodegaId]));
    const salidaPorId = new Map(migracion.OrdenSalida.aceptados.map((orden) => [orden.id, orden]));
    const acumulado = new Map<string, AcumuladorDescuadre>();

    const obtener = (productoId: number, bodegaId: string, lote: string, fechaCaducidad: Date): AcumuladorDescuadre => {
        const caducidad = claveFecha(fechaCaducidad);
        const clave = `${productoId}|${bodegaId}|${claveComparable(lote)}|${caducidad}`;
        let fila = acumulado.get(clave);
        if (fila === undefined) {
            fila = { productoId, bodegaId, lote, caducidad, calculado: 0, saldo: 0, desdeStock: false };
            acumulado.set(clave, fila);
        }
        return fila;
    };

    for (const detalle of migracion.OrdenEntradaDetalle.aceptados) {
        const bodegaId = bodegaPorEntrada.get(detalle.ordenEntradaId);
        if (bodegaId === undefined) continue;
        obtener(detalle.productoId, bodegaId, detalle.lote, detalle.fechaCaducidad).calculado += detalle.cantidad;
    }

    for (const detalle of migracion.OrdenSalidaDetalle.aceptados) {
        const orden = salidaPorId.get(detalle.ordenSalidaId);
        if (orden === undefined) continue;
        obtener(detalle.productoId, orden.bodegaId, detalle.lote, detalle.fechaCaducidad).calculado -= detalle.cantidad;
        if (orden.bodegaDestinoId !== null) {
            obtener(detalle.productoId, orden.bodegaDestinoId, detalle.lote, detalle.fechaCaducidad).calculado += detalle.cantidad;
        }
    }

    for (const fila of migracion.Stock.aceptados) {
        const entrada = obtener(fila.productoId, fila.bodegaId, fila.lote, fila.fechaCaducidad);
        entrada.saldo += fila.cantidadDisponible;
        if (!entrada.desdeStock) {
            entrada.lote = fila.lote;
            entrada.desdeStock = true;
        }
    }

    const descuadres: FilaDescuadre[] = [];
    for (const entrada of acumulado.values()) {
        const diferencia = entrada.saldo - entrada.calculado;
        if (diferencia !== 0) {
            descuadres.push({
                productoId: entrada.productoId,
                bodegaId: entrada.bodegaId,
                lote: entrada.lote,
                caducidad: entrada.caducidad,
                calculado: entrada.calculado,
                saldo: entrada.saldo,
                diferencia
            });
        }
    }

    descuadres.sort(
        (a, b) =>
            a.bodegaId.localeCompare(b.bodegaId) ||
            a.productoId - b.productoId ||
            claveComparable(a.lote).localeCompare(claveComparable(b.lote)) ||
            a.caducidad.localeCompare(b.caducidad)
    );
    return descuadres;
}

export function construirResumen(migracion: MigracionTransformada, insertados: Partial<Record<Tabla, number>> | null): ResumenTabla[] {
    return TABLAS.map((tabla) => {
        const datos = migracion[tabla];
        const migrados = datos.aceptados.length;
        const rechazados = datos.rechazos.length;
        return {
            tabla,
            leidos: datos.leidos,
            migrados,
            rechazados,
            advertencias: datos.advertencias.length,
            insertados: insertados === null ? null : (insertados[tabla] ?? 0),
            cuadra: datos.leidos === migrados + rechazados
        };
    });
}

function celda(valor: string): string {
    return `"${valor.replace(/"/g, '""')}"`;
}

export function aCsv(filas: Rechazo[]): string {
    const lineas = filas.map((fila) => [fila.clave, fila.regla, fila.detalle].map(celda).join(","));
    return ["clave,regla,detalle", ...lineas].join("\n") + "\n";
}

export function descuadreACsv(filas: FilaDescuadre[]): string {
    const lineas = filas.map((fila) =>
        [
            String(fila.productoId),
            fila.bodegaId,
            fila.lote,
            fila.caducidad,
            String(fila.calculado),
            String(fila.saldo),
            String(fila.diferencia)
        ]
            .map(celda)
            .join(",")
    );
    return ["productoId,bodegaId,lote,caducidad,calculado,saldo,diferencia", ...lineas].join("\n") + "\n";
}

export function validarCarga(migracion: MigracionTransformada, destino: DestinoCargado): Diferencia[] {
    const diferencias: Diferencia[] = [];
    for (const tabla of TABLAS) {
        const presentes = new Set(destino.ids[tabla]);
        for (const fila of migracion[tabla].aceptados) {
            const clave = String(fila.id);
            if (!presentes.has(clave)) diferencias.push({ tabla, clave, detalle: "Fila aceptada que no está en el destino" });
        }
    }
    const cantidades = new Map(destino.stock.map((fila) => [fila.id, fila.cantidadDisponible]));
    for (const fila of migracion.Stock.aceptados) {
        const obtenida = cantidades.get(fila.id);
        if (obtenida !== undefined && obtenida !== fila.cantidadDisponible) {
            diferencias.push({ tabla: "Stock", clave: fila.id, detalle: `Cantidad esperada ${fila.cantidadDisponible}, obtenida ${obtenida}` });
        }
    }
    return diferencias;
}

function json(valor: unknown): string {
    return JSON.stringify(valor, null, 4) + "\n";
}

export function archivosReporte(migracion: MigracionTransformada, resumen: ResumenTabla[], diferencias: Diferencia[] | null): Record<string, string> {
    const archivos: Record<string, string> = {
        "resumen.json": json(resumen),
        "descuadre-stock.csv": descuadreACsv(calcularDescuadreStock(migracion))
    };
    for (const tabla of TABLAS) {
        const datos = migracion[tabla];
        if (datos.rechazos.length > 0) archivos[`rechazos-${tabla}.csv`] = aCsv(datos.rechazos);
        if (datos.advertencias.length > 0) archivos[`advertencias-${tabla}.csv`] = aCsv(datos.advertencias);
    }
    if (diferencias !== null) archivos["validacion.json"] = json({ diferencias: diferencias.length, detalle: diferencias });
    return archivos;
}
