// config
import { ZONA_HORARIA } from "@/config/fechas";

export interface RangoFechaDia {
    desde: Date;
    hasta: Date;
    fechaInicioLocal: string; // "YYYY-MM-DDTHH:mm"
    fechaFinLocal: string;    // "YYYY-MM-DDTHH:mm"
}

export function obtenerFechaCalendarioChile(
    referencia: Date = new Date(),
    zonaHoraria: string = ZONA_HORARIA
): string {
    return obtenerRangoHoyChile(referencia, zonaHoraria).fechaInicioLocal.slice(0, 10);
}

export function restarDiasFechaCalendario(fecha: string, dias: number): string {
    const [anio, mes, dia] = fecha.split("-").map(Number);
    const resultado = new Date(Date.UTC(anio, mes - 1, dia - dias));
    return resultado.toISOString().slice(0, 10);
}

export function validarFechaCalendarioSalida(fecha: string, referencia: Date = new Date()): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
        return false;
    }

    const [anio, mes, dia] = fecha.split("-").map(Number);
    const fechaNormalizada = new Date(Date.UTC(anio, mes - 1, dia)).toISOString().slice(0, 10);
    if (fechaNormalizada !== fecha) {
        return false;
    }

    const fechaMaxima = obtenerFechaCalendarioChile(referencia);
    const fechaMinima = restarDiasFechaCalendario(fechaMaxima, 7);
    return fecha >= fechaMinima && fecha <= fechaMaxima;
}

/**
 * Devuelve el rango [desde, hasta] del día actual en la zona horaria especificada (por defecto "America/Santiago").
 * Respeta el horario de verano y de invierno en Chile usando Intl.DateTimeFormat con timeZone.
 */
export function obtenerRangoHoyChile(
    referencia: Date = new Date(),
    zonaHoraria: string = ZONA_HORARIA
): RangoFechaDia {
    const dtf = new Intl.DateTimeFormat("en-US", {
        timeZone: zonaHoraria,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23"
    });

    const parts = dtf.formatToParts(referencia);
    const getPart = (type: string) => {
        const val = parts.find((p) => p.type === type)?.value;
        return val ? parseInt(val, 10) : 0;
    };

    const anio = getPart("year");
    const mes = getPart("month"); // 1-12
    const dia = getPart("day");
    const hora = getPart("hour");
    const min = getPart("minute");
    const seg = getPart("second");

    const localTimeAsUtc = Date.UTC(anio, mes - 1, dia, hora, min, seg);
    // Se redondea porque localTimeAsUtc no incluye los milisegundos de la referencia
    const offsetMinutos = Math.round((localTimeAsUtc - referencia.getTime()) / 60000);

    const desdeEpoch = Date.UTC(anio, mes - 1, dia, 0, 0, 0, 0) - offsetMinutos * 60000;
    const hastaEpoch = Date.UTC(anio, mes - 1, dia, 23, 59, 59, 999) - offsetMinutos * 60000;

    const mesStr = String(mes).padStart(2, "0");
    const diaStr = String(dia).padStart(2, "0");

    return {
        desde: new Date(desdeEpoch),
        hasta: new Date(hastaEpoch),
        fechaInicioLocal: `${anio}-${mesStr}-${diaStr}T00:00`,
        fechaFinLocal: `${anio}-${mesStr}-${diaStr}T23:59`
    };
}
