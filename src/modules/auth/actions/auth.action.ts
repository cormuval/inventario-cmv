"use server";

// config
import {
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
    type EstadoSesionPersistenteCompleto,
    type MotivoCierrePorExpiracion
} from "@/modules/auth/lib/sesion-persistente";
import { obtenerContextoSesion } from "@/shared/lib/auth";

// types
import type { Session } from "next-auth";

export type MotivoCierreSesion = MotivoCierrePorExpiracion;

export interface EstadoActividadCliente {
    sesionId: string;
    servidorAhoraMs: number;
    ultimaActividadMs: number;
    inactividadExpiraEnMs: number;
    absolutaExpiraEnMs: number;
}

export interface ResultadoSesionObsoleta {
    estado: "obsoleta";
}

export type ResultadoRegistroActividadSesion =
    | EstadoActividadCliente
    | ResultadoSesionObsoleta;

export type ResultadoCierreSesionManual =
    | { estado: "cerrada" }
    | ResultadoSesionObsoleta;

export type ResultadoCierreSesionPorExpiracion =
    | { estado: "activa"; estadoActividad: EstadoActividadCliente }
    | {
          estado: "cerrada";
          motivo: MotivoCierreSesion;
          revocacion: "propia" | "previa";
      }
    | { estado: "invalida" }
    | ResultadoSesionObsoleta;

const ERROR_SESION_NO_VALIDA =
    "Sesion no valida. Vuelve a iniciar sesion con tu cuenta institucional.";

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

function obtenerMotivoRevocacionConfirmado(
    sesion: EstadoSesionPersistenteCompleto
): MotivoCierreSesion | null {
    return sesion.motivoRevocacion === "inactividad" ||
        sesion.motivoRevocacion === "duracion_maxima"
        ? sesion.motivoRevocacion
        : null;
}

function normalizarClaveCierre(claveCierre: string | undefined): string | null {
    return typeof claveCierre === "string" &&
        claveCierre.length > 0 &&
        claveCierre.length <= 64
        ? claveCierre
        : null;
}

function esRevocacionPropia(
    sesion: EstadoSesionPersistenteCompleto,
    claveCierre: string | null
): boolean {
    return claveCierre !== null && sesion.claveCierre === claveCierre;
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
        sesionId: sesion.id,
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

/** Limpia la cookie de Auth.js sin decidir la navegación del cliente. */
async function limpiarSesionSinNavegar(): Promise<void> {
    await signOut({ redirect: false });
}

/** Inicia el flujo de OAuth con Google. */
export async function iniciarSesionGoogle(): Promise<void> {
    await signIn("google", { redirectTo: RUTA_INICIO });
}

/** Cierra la sesion y vuelve al formulario de login. */
export async function cerrarSesion(
    sesionIdEsperada?: string
): Promise<ResultadoCierreSesionManual> {
    const session = await auth();

    if (
        tieneIdentidadSesion(session) &&
        sesionIdEsperada !== undefined &&
        session.sesionId !== sesionIdEsperada
    ) {
        return { estado: "obsoleta" };
    }

    try {
        if (tieneIdentidadSesion(session)) {
            await revocarSesionPersistente(session.sesionId, session.user.id);
        }
    } finally {
        await signOut({ redirectTo: RUTA_LOGIN });
    }

    return { estado: "cerrada" };
}

/** Devuelve al cliente los plazos calculados desde el estado persistente validado. */
export async function registrarActividadSesion(
    sesionIdEsperada?: string
): Promise<ResultadoRegistroActividadSesion> {
    const session = await auth();

    if (
        tieneIdentidadSesion(session) &&
        sesionIdEsperada !== undefined &&
        session.sesionId !== sesionIdEsperada
    ) {
        return { estado: "obsoleta" };
    }

    const contexto = await obtenerContextoSesion({ renovar: true });

    if (!contexto) {
        throw new Error(ERROR_SESION_NO_VALIDA);
    }

    const ultimaActividadMs = contexto.session.ultimaActividad.getTime();

    return {
        sesionId: contexto.session.id,
        servidorAhoraMs: Date.now(),
        ultimaActividadMs,
        inactividadExpiraEnMs:
            ultimaActividadMs + INACTIVIDAD_SESION_SEGUNDOS * 1_000,
        absolutaExpiraEnMs: contexto.session.expiraEn.getTime()
    };
}

/** Revoca y cierra una sesión por uno de los dos motivos permitidos. */
export async function cerrarSesionPorExpiracion(
    motivo: MotivoCierreSesion,
    claveCierre?: string,
    sesionIdEsperada?: string
): Promise<ResultadoCierreSesionPorExpiracion> {
    if (motivo !== "inactividad" && motivo !== "duracion_maxima") {
        throw new Error("Motivo de cierre de sesión no válido.");
    }

    const claveCierreNormalizada = normalizarClaveCierre(claveCierre);
    const session = await auth();

    if (!tieneIdentidadSesion(session)) {
        await limpiarSesionSinNavegar();
        return { estado: "invalida" };
    }

    if (
        sesionIdEsperada !== undefined &&
        session.sesionId !== sesionIdEsperada
    ) {
        return { estado: "obsoleta" };
    }

    const ahora = new Date(Date.now());
    let sesionPersistente = await obtenerSesionPersistente(session.sesionId);

    if (!sesionPersistente || sesionPersistente.usuarioId !== session.user.id) {
        await limpiarSesionSinNavegar();
        return { estado: "invalida" };
    }

    if (sesionPersistente.revocadaEn !== null) {
        const motivoConfirmado = obtenerMotivoRevocacionConfirmado(sesionPersistente);

        await limpiarSesionSinNavegar();
        return motivoConfirmado
            ? {
                  estado: "cerrada",
                  motivo: motivoConfirmado,
                  revocacion: esRevocacionPropia(sesionPersistente, claveCierreNormalizada)
                      ? "propia"
                      : "previa"
              }
            : { estado: "invalida" };
    }

    let motivoReal = obtenerMotivoVencimiento(sesionPersistente, ahora.getTime());

    if (motivoReal === null) {
        return {
            estado: "activa",
            estadoActividad: crearEstadoActividad(sesionPersistente, ahora.getTime())
        };
    }

    try {
        const revocada = claveCierreNormalizada
            ? await revocarSesionPersistenteSiExpirada(
                  session.sesionId,
                  session.user.id,
                  ahora,
                  motivoReal,
                  claveCierreNormalizada
              )
            : await revocarSesionPersistenteSiExpirada(
                  session.sesionId,
                  session.user.id,
                  ahora,
                  motivoReal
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
                if (sesionPersistente.revocadaEn !== null) {
                    const motivoConfirmado = obtenerMotivoRevocacionConfirmado(sesionPersistente);
                    await limpiarSesionSinNavegar();
                    return motivoConfirmado
                        ? {
                              estado: "cerrada",
                              motivo: motivoConfirmado,
                              revocacion: esRevocacionPropia(
                                  sesionPersistente,
                                  claveCierreNormalizada
                              )
                                  ? "propia"
                                  : "previa"
                          }
                        : { estado: "invalida" };
                }

                motivoReal = obtenerMotivoVencimiento(sesionPersistente, ahoraPosterior) ?? motivoReal;
            }
        }

        await limpiarSesionSinNavegar();

        return { estado: "cerrada", motivo: motivoReal, revocacion: "propia" };
    } catch (error) {
        try {
            await limpiarSesionSinNavegar();
        } finally {
            throw error;
        }
    }
}
