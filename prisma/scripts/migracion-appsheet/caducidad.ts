// Recuperación de caducidades nulas o anteriores a 2000 por producto + bodega + lote (R5).

// migracion
import { claveComparable, claveFecha, entero, fecha, recortar, texto } from "./normalizar";
import {
    CADUCIDAD_SIN_FECHA,
    LOTE_SIN_LOTE,
    type OrdenEntradaDetalleOrigen,
    type StockOrigen
} from "./tipos";

const ANIO_MINIMO = 2000;
const ANIO_MAXIMO = 2040;

export type IndiceCaducidad = Map<string, Date>;

export type AdvertenciaCaducidad = "caducidad_recuperada" | "caducidad_sin_fecha" | "caducidad_lejana";

export interface ResultadoCaducidad {
    fecha: Date;
    advertencia: AdvertenciaCaducidad | null;
}

interface ConteoFecha {
    fecha: Date;
    cuenta: number;
}

function esAnioValido(valor: Date): boolean {
    const anio = valor.getUTCFullYear();
    return anio >= ANIO_MINIMO && anio <= ANIO_MAXIMO;
}

function normalizarFechaUtc(valor: Date): Date {
    return new Date(Date.UTC(valor.getUTCFullYear(), valor.getUTCMonth(), valor.getUTCDate()));
}

function registrarConteo(conteos: Map<string, Map<string, ConteoFecha>>, clave: string, valor: Date): void {
    const normalizada = normalizarFechaUtc(valor);
    const fechaIso = claveFecha(normalizada);
    let porFecha = conteos.get(clave);
    if (porFecha === undefined) {
        porFecha = new Map();
        conteos.set(clave, porFecha);
    }
    const actual = porFecha.get(fechaIso);
    if (actual === undefined) {
        porFecha.set(fechaIso, { fecha: normalizada, cuenta: 1 });
    } else {
        actual.cuenta += 1;
    }
}

function seleccionarMasFrecuente(porFecha: Map<string, ConteoFecha>): Date | null {
    let mejorFecha: Date | null = null;
    let mejorCuenta = -1;
    for (const entrada of porFecha.values()) {
        if (entrada.cuenta > mejorCuenta) {
            mejorCuenta = entrada.cuenta;
            mejorFecha = entrada.fecha;
        }
    }
    return mejorFecha;
}

export function claveLote(productoId: number, bodegaId: string, lote: string): string {
    return `${productoId}|${bodegaId.trim()}|${claveComparable(lote.trim())}`;
}

export function construirIndiceCaducidad(
    stock: StockOrigen[],
    detallesEntrada: OrdenEntradaDetalleOrigen[],
    bodegaDeOrden: Map<string, string>
): IndiceCaducidad {
    const conteosStock = new Map<string, Map<string, ConteoFecha>>();
    for (const fila of stock) {
        const productoId = entero(fila.ID_Product);
        const bodegaId = texto(fila.ID_Bodega);
        const caducidad = fecha(fila.Fecha_Caducidad);
        if (productoId === null || bodegaId === null || caducidad === null || !esAnioValido(caducidad)) continue;
        const loteLimpio = texto(fila.Lote);
        const lote = loteLimpio === null ? LOTE_SIN_LOTE : recortar(loteLimpio);
        registrarConteo(conteosStock, claveLote(productoId, bodegaId, lote), caducidad);
    }

    const conteosEntradas = new Map<string, Map<string, ConteoFecha>>();
    for (const fila of detallesEntrada) {
        const ordenId = texto(fila.ID_OrdenEntrada);
        const bodegaId = ordenId === null ? undefined : bodegaDeOrden.get(ordenId);
        const productoId = entero(fila.ID_Product);
        const caducidad = fecha(fila.Fecha_Caducidad);
        if (bodegaId === undefined || productoId === null || caducidad === null || !esAnioValido(caducidad)) continue;
        const loteLimpio = texto(fila.Lote);
        const lote = loteLimpio === null ? LOTE_SIN_LOTE : recortar(loteLimpio);
        registrarConteo(conteosEntradas, claveLote(productoId, bodegaId, lote), caducidad);
    }

    const indice: IndiceCaducidad = new Map();
    for (const [clave, porFecha] of conteosStock) {
        const ganadora = seleccionarMasFrecuente(porFecha);
        if (ganadora !== null) indice.set(clave, ganadora);
    }
    for (const [clave, porFecha] of conteosEntradas) {
        if (indice.has(clave)) continue;
        const ganadora = seleccionarMasFrecuente(porFecha);
        if (ganadora !== null) indice.set(clave, ganadora);
    }
    return indice;
}

export function resolverCaducidad(valor: Date | null, clave: string, indice: IndiceCaducidad): ResultadoCaducidad {
    if (valor !== null && !Number.isNaN(valor.getTime())) {
        const anio = valor.getUTCFullYear();
        if (anio > ANIO_MAXIMO) {
            return { fecha: valor, advertencia: "caducidad_lejana" };
        }
        if (anio >= ANIO_MINIMO) {
            return { fecha: valor, advertencia: null };
        }
    }
    const recuperada = indice.get(clave);
    if (recuperada !== undefined) {
        return { fecha: recuperada, advertencia: "caducidad_recuperada" };
    }
    return { fecha: CADUCIDAD_SIN_FECHA, advertencia: "caducidad_sin_fecha" };
}
