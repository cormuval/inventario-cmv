import { redirect } from "next/navigation";

// config
import { CODIGO_CIERRE_SESION, RUTA_LOGIN } from "@/config/auth";

// lib
import {
    obtenerContextoSesion,
    obtenerMotivoCierreSesion,
    type SessionUser
} from "@/shared/lib/auth";

/** Redirige al login conservando el motivo conocido de un vencimiento persistente. */
export async function redirigirSesionInvalida(): Promise<never> {
    const motivo = await obtenerMotivoCierreSesion();
    redirect(motivo ? `${RUTA_LOGIN}?error=${motivo}` : `${RUTA_LOGIN}?error=${CODIGO_CIERRE_SESION.INVALIDA}`);
}

/** Protege una página antes de ejecutar sus consultas o Server Actions. */
export async function requireRouteSessionUser(): Promise<SessionUser> {
    const contexto = await obtenerContextoSesion();

    if (contexto) {
        return contexto.user;
    }

    return redirigirSesionInvalida();
}
