import {
    AVISO_INACTIVIDAD_SEGUNDOS,
    AVISO_URGENTE_SEGUNDOS,
    INACTIVIDAD_SESION_SEGUNDOS
} from "@/config/auth";

export interface CalculoInactividadInput {
    ahoraMs: number;
    ultimaActividadMs: number;
    expiracionAbsolutaMs: number;
}

export interface EstadoInactividad {
    fase: "activa" | "aviso" | "urgente" | "vencida";
    venceEnMs: number;
    restanteSegundos: number;
    motivoVencimiento: "inactividad" | "duracion_maxima";
}

export function calcularEstadoInactividad(
    input: CalculoInactividadInput
): EstadoInactividad {
    const inactividadExpiraEnMs =
        input.ultimaActividadMs + INACTIVIDAD_SESION_SEGUNDOS * 1_000;
    const venceEnMs = Math.min(inactividadExpiraEnMs, input.expiracionAbsolutaMs);
    const motivoVencimiento =
        inactividadExpiraEnMs <= input.expiracionAbsolutaMs
            ? "inactividad"
            : "duracion_maxima";
    const restanteMs = venceEnMs - input.ahoraMs;
    const restanteSegundos = Math.max(0, Math.ceil(restanteMs / 1_000));

    let fase: EstadoInactividad["fase"];
    if (restanteMs <= 0) {
        fase = "vencida";
    } else if (restanteSegundos <= AVISO_URGENTE_SEGUNDOS) {
        fase = "urgente";
    } else if (restanteSegundos <= AVISO_INACTIVIDAD_SEGUNDOS) {
        fase = "aviso";
    } else {
        fase = "activa";
    }

    return { fase, venceEnMs, restanteSegundos, motivoVencimiento };
}

export function esEventoActividadSignificativa(tipo: string): boolean {
    return tipo === "click" || tipo === "keydown" || tipo === "navigation";
}
