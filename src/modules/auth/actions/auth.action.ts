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
import { revocarSesionPersistente } from "@/modules/auth/lib/sesion-persistente";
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

const ERROR_SESION_NO_VALIDA =
    "Sesion no valida. Vuelve a iniciar sesion con tu cuenta institucional.";

const CODIGOS_POR_MOTIVO: Record<MotivoCierreSesion, string> = {
    inactividad: CODIGO_CIERRE_SESION.INACTIVIDAD,
    duracion_maxima: CODIGO_CIERRE_SESION.DURACION_MAXIMA
};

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
): Promise<void> {
    if (motivo !== "inactividad" && motivo !== "duracion_maxima") {
        throw new Error("Motivo de cierre de sesión no válido.");
    }

    try {
        await revocarSesionActual();
    } finally {
        await signOut({
            redirectTo: `${RUTA_LOGIN}?error=${CODIGOS_POR_MOTIVO[motivo]}`
        });
    }
}
