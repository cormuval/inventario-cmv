import "server-only";

// config
import {
    DURACION_SESION_SEGUNDOS,
    INACTIVIDAD_SESION_SEGUNDOS,
    INTERVALO_REGISTRO_ACTIVIDAD_SEGUNDOS
} from "@/config/auth";

// lib
import { prisma } from "@/shared/lib/prisma";

export interface EstadoSesionPersistente {
    id: string;
    usuarioId: string;
    ultimaActividad: Date;
    expiraEn: Date;
}

interface RegistroSesion {
    id: string;
    usuarioId: string;
    ultimaActividad: Date;
    expiraEn: Date;
    revocadaEn: Date | null;
}

interface ResultadoRenovacionEnCarrera {
    requiereRelectura: true;
}

function aEstadoSesion(sesion: RegistroSesion): EstadoSesionPersistente {
    return {
        id: sesion.id,
        usuarioId: sesion.usuarioId,
        ultimaActividad: sesion.ultimaActividad,
        expiraEn: sesion.expiraEn
    };
}

function esSesionValida(
    sesion: RegistroSesion | null,
    usuarioId: string,
    ahora: Date,
    corteInactividad: Date
): sesion is RegistroSesion {
    return Boolean(
        sesion &&
            sesion.usuarioId === usuarioId &&
            sesion.revocadaEn === null &&
            sesion.expiraEn > ahora &&
            sesion.ultimaActividad > corteInactividad
    );
}

export async function crearSesionPersistente(
    usuarioId: string,
    ahora: Date = new Date()
): Promise<EstadoSesionPersistente> {
    const expiraEn = new Date(ahora.getTime() + DURACION_SESION_SEGUNDOS * 1_000);

    return prisma.$transaction(async (tx) => {
        const sesion = await tx.sesionUsuario.create({
            data: {
                usuarioId,
                creadaEn: ahora,
                ultimaActividad: ahora,
                expiraEn
            }
        });

        return aEstadoSesion(sesion);
    });
}

export async function validarYRenovarSesion(
    sesionId: string,
    usuarioId: string,
    opciones: { renovar?: boolean; ahora?: Date } = {}
): Promise<EstadoSesionPersistente | null> {
    const ahora = opciones.ahora ?? new Date();
    const renovar = opciones.renovar ?? true;
    const corteInactividad = new Date(
        ahora.getTime() - INACTIVIDAD_SESION_SEGUNDOS * 1_000
    );
    const corteRenovacion = new Date(
        ahora.getTime() - INTERVALO_REGISTRO_ACTIVIDAD_SEGUNDOS * 1_000
    );

    const resultado = await prisma.$transaction(async (tx) => {
        const sesion = await tx.sesionUsuario.findUnique({
            where: { id: sesionId }
        });

        if (!esSesionValida(sesion, usuarioId, ahora, corteInactividad)) {
            return null;
        }

        if (!renovar || sesion.ultimaActividad > corteRenovacion) {
            return aEstadoSesion(sesion);
        }

        const actualizacion = await tx.sesionUsuario.updateMany({
            where: {
                id: sesionId,
                usuarioId,
                revocadaEn: null,
                expiraEn: { gt: ahora },
                ultimaActividad: {
                    gt: corteInactividad,
                    lte: corteRenovacion
                }
            },
            data: { ultimaActividad: ahora }
        });

        if (actualizacion.count > 0) {
            return {
                ...aEstadoSesion(sesion),
                ultimaActividad: ahora
            };
        }

        return { requiereRelectura: true } satisfies ResultadoRenovacionEnCarrera;
    });

    if (resultado && "requiereRelectura" in resultado) {
        // La lectura posterior ocurre fuera de la transacción original para evitar
        // reutilizar un snapshot REPEATABLE READ después de perder la carrera.
        const sesionPosterior = await prisma.sesionUsuario.findUnique({
            where: { id: sesionId }
        });

        return esSesionValida(sesionPosterior, usuarioId, ahora, corteInactividad)
            ? aEstadoSesion(sesionPosterior)
            : null;
    }

    return resultado;
}

export async function revocarSesionPersistente(
    sesionId: string,
    usuarioId?: string
): Promise<void> {
    await prisma.$transaction(async (tx) => {
        await tx.sesionUsuario.updateMany({
            where: {
                id: sesionId,
                ...(usuarioId !== undefined ? { usuarioId } : {}),
                revocadaEn: null
            },
            data: { revocadaEn: new Date() }
        });
    });
}
