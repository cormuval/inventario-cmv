"use server";

// config
import {
    CODIGO_CIERRE_SESION,
    INACTIVIDAD_SESION_SEGUNDOS,
    RUTA_INICIO,
    RUTA_LOGIN
} from "@/config/auth";

// lib
import { auth, signIn, signOut } from "@/auth";
import {
    obtenerSesionPersistente,
    revocarSesionPersistente,
    revocarSesionPersistenteSiExpirada,
    type EstadoSesionPersistenteCompleto
} from "@/modules/auth/lib/sesion-persistente";
import { obtenerContextoSesion } from "@/shared/lib/auth";

// types
import type { Session } from "next-auth";

export type MotivoCierreSesion = "inactividad" | "duracion_maxima";

export interface EstadoActividadCliente {
    servidorAhoraMs: number;
    ultimaActividadMs: number;
    inactividadExpiraEnMs: number;
    absolutaExpiraEnMs: number;
}

export type ResultadoCierreSesionPorExpiracion =
    | { estado: "activa"; estadoActividad: EstadoActividadCliente }
    | { estado: "cerrada"; motivo: MotivoCierreSesion }
    | { estado: "invalida" };

const ERROR_SESION_NO_VALIDA =
    "Sesion no valida. Vuelve a iniciar sesion con tu cuenta institucional.";

const CODIGOS_POR_MOTIVO: Record<MotivoCierreSesion, string> = {
    inactividad: CODIGO_CIERRE_SESION.INACTIVIDAD,
    duracion_maxima: CODIGO_CIERRE_SESION.DURACION_MAXIMA
};

function obtenerMotivoVencimiento(
    sesion: EstadoSesionPersistenteCompleto,
    ahoraMs: number
): MotivoCierreSesion | null {
    if (sesion.expiraEn.getTime() <= ahoraMs) {
        return "duracion_maxima";
    }

    if (
        sesion.ultimaActividad.getTime() <=
        ahoraMs - INACTIVIDAD_SESION_SEGUNDOS * 1_000
    ) {
        return "inactividad";
    }

    return null;
}

function estaActiva(sesion: EstadoSesionPersistenteCompleto, ahoraMs: number): boolean {
    return (
        sesion.revocadaEn === null &&
        obtenerMotivoVencimiento(sesion, ahoraMs) === null
    );
}

function crearEstadoActividad(
    sesion: EstadoSesionPersistenteCompleto,
    servidorAhoraMs: number
): EstadoActividadCliente {
    const ultimaActividadMs = sesion.ultimaActividad.getTime();

    return {
        servidorAhoraMs,
        ultimaActividadMs,
        inactividadExpiraEnMs:
            ultimaActividadMs + INACTIVIDAD_SESION_SEGUNDOS * 1_000,
        absolutaExpiraEnMs: sesion.expiraEn.getTime()
    };
}

function tieneIdentidadSesion(
    session: Session | null
): session is Session & { sesionId: string } {
    return Boolean(
        session &&
            typeof session.user?.id === "string" &&
            session.user.id.length > 0 &&
            typeof session.sesionId === "string" &&
            session.sesionId.length > 0
    );
}

async function revocarSesionActual(): Promise<void> {
    const session = await auth();

    if (tieneIdentidadSesion(session)) {
        await revocarSesionPersistente(session.sesionId, session.user.id);
    }
}

/** Inicia el flujo de OAuth con Google. */
export async function iniciarSesionGoogle(): Promise<void> {
    await signIn("google", { redirectTo: RUTA_INICIO });
}

/** Cierra la sesion y vuelve al formulario de login. */
export async function cerrarSesion(): Promise<void> {
    try {
        await revocarSesionActual();
    } finally {
        await signOut({ redirectTo: RUTA_LOGIN });
    }
}

/** Devuelve al cliente los plazos calculados desde el estado persistente validado. */
export async function registrarActividadSesion(): Promise<EstadoActividadCliente> {
    const contexto = await obtenerContextoSesion({ renovar: true });

    if (!contexto) {
        throw new Error(ERROR_SESION_NO_VALIDA);
    }

    const ultimaActividadMs = contexto.session.ultimaActividad.getTime();

    return {
        servidorAhoraMs: Date.now(),
        ultimaActividadMs,
        inactividadExpiraEnMs:
            ultimaActividadMs + INACTIVIDAD_SESION_SEGUNDOS * 1_000,
        absolutaExpiraEnMs: contexto.session.expiraEn.getTime()
    };
}

/** Revoca y cierra una sesión por uno de los dos motivos permitidos. */
export async function cerrarSesionPorExpiracion(
    motivo: MotivoCierreSesion
): Promise<ResultadoCierreSesionPorExpiracion> {
    if (motivo !== "inactividad" && motivo !== "duracion_maxima") {
        throw new Error("Motivo de cierre de sesión no válido.");
    }

    const session = await auth();

    if (!tieneIdentidadSesion(session)) {
        await signOut({ redirectTo: RUTA_LOGIN });
        return { estado: "invalida" };
    }

    const ahora = new Date(Date.now());
    let sesionPersistente = await obtenerSesionPersistente(session.sesionId);

    if (
        !sesionPersistente ||
        sesionPersistente.usuarioId !== session.user.id ||
        sesionPersistente.revocadaEn !== null
    ) {
        await signOut({ redirectTo: RUTA_LOGIN });
        return { estado: "invalida" };
    }

    let motivoReal = obtenerMotivoVencimiento(sesionPersistente, ahora.getTime());

    if (motivoReal === null) {
        return {
            estado: "activa",
            estadoActividad: crearEstadoActividad(sesionPersistente, ahora.getTime())
        };
    }

    const revocada = await revocarSesionPersistenteSiExpirada(
        session.sesionId,
        session.user.id,
        ahora
    );

    if (!revocada) {
        sesionPersistente = await obtenerSesionPersistente(session.sesionId);
        const ahoraPosterior = Date.now();

        if (sesionPersistente && estaActiva(sesionPersistente, ahoraPosterior)) {
            return {
                estado: "activa",
                estadoActividad: crearEstadoActividad(sesionPersistente, ahoraPosterior)
            };
        }

        if (sesionPersistente) {
            motivoReal = obtenerMotivoVencimiento(sesionPersistente, ahoraPosterior) ?? motivoReal;
        }
    }

    await signOut({
        redirectTo: `${RUTA_LOGIN}?error=${CODIGOS_POR_MOTIVO[motivoReal]}`
    });

    return { estado: "cerrada", motivo: motivoReal };
}
