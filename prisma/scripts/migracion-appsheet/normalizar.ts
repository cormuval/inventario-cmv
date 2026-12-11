// Conversión de valores crudos de AppSheet y utilidades comunes de las reglas.

// migracion
import { CADUCIDAD_SIN_FECHA, LOTE_SIN_LOTE, type Rechazo, type Tabla, type TablaTransformada, type Valor } from "./tipos";

export function texto(valor: Valor | undefined): string | null {
    if (valor === null || valor === undefined) return null;
    const limpio = (valor instanceof Date ? valor.toISOString() : String(valor)).trim();
    return limpio === "" || limpio.toLowerCase() === "null" ? null : limpio;
}

export function booleano(valor: Valor | undefined): boolean {
    if (typeof valor === "boolean") return valor;
    if (typeof valor === "number" || typeof valor === "bigint") return Number(valor) === 1;
    if (typeof valor === "string") return ["1", "true", "si", "sí"].includes(valor.trim().toLowerCase());
    return false;
}

// Estado nulo en AppSheet se considera activo.
export function estado(valor: Valor | undefined): boolean {
    return valor === null || valor === undefined ? true : booleano(valor);
}

export function entero(valor: Valor | undefined): number | null {
    if (valor === null || valor === undefined || typeof valor === "boolean" || valor instanceof Date) return null;
    if (typeof valor === "string" && valor.trim() === "") return null;
    const numero = Number(valor);
    return Number.isSafeInteger(numero) ? numero : null;
}

export function fecha(valor: Valor | undefined): Date | null {
    if (valor instanceof Date) return Number.isNaN(valor.getTime()) ? null : valor;
    if (typeof valor === "string") {
        const partes = /^(\d{4})-(\d{2})-(\d{2})/.exec(valor.trim());
        return partes ? new Date(Date.UTC(Number(partes[1]), Number(partes[2]) - 1, Number(partes[3]))) : null;
    }
    return null;
}

export function email(valor: Valor | undefined): string | null {
    const limpio = texto(valor);
    return limpio === null ? null : limpio.toLowerCase();
}

export function recortar(valor: string, maximo = 255): string {
    return valor.length > maximo ? valor.slice(0, maximo) : valor;
}

// MySQL (utf8mb4_unicode_ci) compara sin distinguir mayúsculas ni acentos: las claves de deduplicación deben hacer lo mismo.
export function claveComparable(valor: string): string {
    return valor.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

const CODIGOS_BASURA = new Set(["no aplica", "codigo_predeterminado", "1234"]);

// R11: descarta placeholders, dígitos repetidos (0000, 1111) y correos en campos de código.
export function limpiarCodigo(valor: Valor | undefined): string | null {
    const limpio = texto(valor);
    if (limpio === null) return null;
    if (limpio.includes("@")) return null;
    if (CODIGOS_BASURA.has(claveComparable(limpio))) return null;
    if (/^(\d)\1+$/.test(limpio)) return null;
    return limpio;
}

const TIPOS_SALIDA_EQUIVALENCIA: Readonly<Record<string, string>> = {
    consumo: "Consumo Interno",
    "a otra bodega": "A otra bodega"
};

// R6: adapta los nombres de AppSheet a los valores que usa la app.
export function normalizarTipoSalida(valor: string): string {
    return TIPOS_SALIDA_EQUIVALENCIA[claveComparable(valor.trim())] ?? valor;
}

const FORMATEADOR_SANTIAGO = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Santiago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
});

function offsetSantiagoMs(instante: Date): number {
    let anio = 0;
    let mes = 1;
    let dia = 1;
    let hora = 0;
    let minuto = 0;
    let segundo = 0;
    for (const parte of FORMATEADOR_SANTIAGO.formatToParts(instante)) {
        if (parte.type === "year") anio = Number(parte.value);
        else if (parte.type === "month") mes = Number(parte.value);
        else if (parte.type === "day") dia = Number(parte.value);
        else if (parte.type === "hour") hora = Number(parte.value) % 24;
        else if (parte.type === "minute") minuto = Number(parte.value);
        else if (parte.type === "second") segundo = Number(parte.value);
    }
    const comoUtc = new Date(0);
    comoUtc.setUTCFullYear(anio, mes - 1, dia);
    comoUtc.setUTCHours(hora, minuto, segundo, 0);
    const instanteSinMs = instante.getTime() - instante.getUTCMilliseconds();
    return comoUtc.getTime() - instanteSinMs;
}

// MySQL entrega DATETIME en hora local sin zona como si fuera UTC; reconstruye el instante real en America/Santiago.
export function fechaHoraSantiago(valor: Date): Date {
    const msLocal = valor.getTime();
    if (Number.isNaN(msLocal)) return new Date(Number.NaN);
    const candidato = new Date(msLocal - offsetSantiagoMs(valor));
    return new Date(msLocal - offsetSantiagoMs(candidato));
}

export function claveFecha(valor: Date): string {
    return valor.toISOString().slice(0, 10);
}

export function rechazo(tabla: Tabla, clave: string, regla: string, detalle: string): Rechazo {
    return { tabla, clave, regla, detalle };
}

export function nuevaTabla<T>(leidos: number): TablaTransformada<T> {
    return { leidos, aceptados: [], rechazos: [], advertencias: [] };
}

// Devuelve la clave primaria si es válida y no se repite; si no, registra el rechazo.
export function claveUnica<T>(tabla: Tabla, valor: Valor, vistos: Set<string>, resultado: TablaTransformada<T>): string | null {
    const clave = texto(valor);
    if (clave === null) {
        resultado.rechazos.push(rechazo(tabla, "(sin clave)", "clave_nula", "Clave primaria vacía"));
        return null;
    }
    if (vistos.has(clave)) {
        resultado.rechazos.push(rechazo(tabla, clave, "clave_duplicada", "Clave primaria repetida en el origen"));
        return null;
    }
    vistos.add(clave);
    return clave;
}

export interface LoteCaducidad {
    lote: string;
    fechaCaducidad: Date;
    advertencias: Rechazo[];
}

export function normalizarLoteCaducidad(tabla: Tabla, clave: string, lote: Valor, caducidad: Valor): LoteCaducidad {
    const advertencias: Rechazo[] = [];
    const loteLimpio = texto(lote);
    const fechaCaducidad = fecha(caducidad);
    if (loteLimpio === null) {
        advertencias.push(rechazo(tabla, clave, "lote_vacio", `Lote vacío: se usa "${LOTE_SIN_LOTE}"`));
    }
    if (fechaCaducidad === null) {
        advertencias.push(rechazo(tabla, clave, "caducidad_nula", "Caducidad nula: se usa 9999-12-31"));
    }
    return {
        lote: loteLimpio === null ? LOTE_SIN_LOTE : recortar(loteLimpio),
        fechaCaducidad: fechaCaducidad ?? CADUCIDAD_SIN_FECHA,
        advertencias
    };
}
