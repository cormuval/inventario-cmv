// config
import {
    CODIGO_CIERRE_SESION,
    INACTIVIDAD_SESION_SEGUNDOS,
    ROL_ADMINISTRADOR,
    ROL_VISUALIZADOR_DROGUERIA,
    ROLES_GESTIONAN_PEDIDOS,
    ROLES_OPERAN_ENTRADA,
    ROLES_OPERAN_SALIDA,
    type CodigoCierreSesion
} from "@/config/auth";

// lib
import {
    validarYRenovarSesion,
    type EstadoSesionPersistente
} from "@/modules/auth/lib/sesion-persistente";
import { auth } from "@/auth";
import { prisma } from "@/shared/lib/prisma";

// utils
import { esCorreoInstitucional, normalizarEmail } from "@/modules/auth/utils/dominio";

export interface SessionUser {
    id: string;
    nombre: string;
    apPaterno: string;
    email: string;
    rol: string;
    centroId: string;
    bodegaId: string | null;
    imagen?: string | null;
}

export interface SessionContext {
    user: SessionUser;
    session: EstadoSesionPersistente;
}

/** Clasifica un JWT con sesión persistente inválida para el guard de rutas. */
export async function obtenerMotivoCierreSesion(): Promise<CodigoCierreSesion | null> {
    const session = await auth();
    const usuarioId = session?.user?.id;
    const sesionId = session?.sesionId;

    if (
        typeof usuarioId !== "string" ||
        usuarioId.length === 0 ||
        typeof sesionId !== "string" ||
        sesionId.length === 0
    ) {
        return null;
    }

    const sesion = await prisma.sesionUsuario.findUnique({
        where: { id: sesionId },
        select: {
            usuarioId: true,
            ultimaActividad: true,
            expiraEn: true,
            revocadaEn: true,
            motivoRevocacion: true
        }
    });

    if (!sesion || sesion.usuarioId !== usuarioId) {
        return null;
    }

    if (sesion.revocadaEn !== null) {
        return sesion.motivoRevocacion === "inactividad"
            ? CODIGO_CIERRE_SESION.INACTIVIDAD
            : sesion.motivoRevocacion === "duracion_maxima"
              ? CODIGO_CIERRE_SESION.DURACION_MAXIMA
              : null;
    }

    const ahoraMs = Date.now();

    if (sesion.expiraEn.getTime() <= ahoraMs) {
        return CODIGO_CIERRE_SESION.DURACION_MAXIMA;
    }

    if (sesion.ultimaActividad.getTime() <= ahoraMs - INACTIVIDAD_SESION_SEGUNDOS * 1_000) {
        return CODIGO_CIERRE_SESION.INACTIVIDAD;
    }

    return null;
}

/**
 * Valida la identidad actual y su sesión persistente antes de autorizar una
 * operación del servidor. La renovación se puede desactivar para lecturas que
 * solo necesiten comprobar el estado de la sesión.
 */
export async function obtenerContextoSesion(
    opciones: { renovar?: boolean } = {}
): Promise<SessionContext | null> {
    const session = await auth();
    const email = normalizarEmail(session?.user?.email);
    const usuarioId = session?.user?.id;
    const sesionId = session?.sesionId;

    if (session?.cierrePendiente === true) {
        return null;
    }

    if (
        email.length === 0 ||
        !esCorreoInstitucional(email) ||
        typeof usuarioId !== "string" ||
        usuarioId.length === 0 ||
        typeof sesionId !== "string" ||
        sesionId.length === 0
    ) {
        return null;
    }

    const usuario = await prisma.usuario.findUnique({
        where: { id: usuarioId },
        select: {
            id: true,
            nombre: true,
            apPaterno: true,
            email: true,
            rolId: true,
            centroId: true,
            bodegaId: true,
            estado: true
        }
    });

    if (!usuario || usuario.id !== usuarioId || !usuario.estado) {
        return null;
    }

    if (normalizarEmail(usuario.email) !== email) {
        return null;
    }

    const sesionPersistente = await validarYRenovarSesion(sesionId, usuarioId, {
        renovar: opciones.renovar ?? true
    });

    if (!sesionPersistente || sesionPersistente.usuarioId !== usuarioId) {
        return null;
    }

    return {
        user: {
            id: usuario.id,
            nombre: usuario.nombre,
            apPaterno: usuario.apPaterno ?? "",
            email: usuario.email,
            rol: usuario.rolId,
            centroId: usuario.centroId,
            bodegaId: usuario.bodegaId,
            imagen: session?.user?.image ?? null
        },
        session: sesionPersistente
    };
}

/**
 * Resuelve el funcionario de la sesion actual.
 * Revalida contra la base en cada llamada para que las bajas y los cambios de rol
 * tengan efecto inmediato, sin esperar a que expire el token.
 * Retorna `null` si no hay sesion valida.
 */
export async function obtenerSessionUser(): Promise<SessionUser | null> {
    const contexto = await obtenerContextoSesion();
    return contexto?.user ?? null;
}

/** Igual que `obtenerSessionUser`, pero lanza si no hay sesion valida. */
export async function requireSessionUser(): Promise<SessionUser> {
    const usuario = await obtenerSessionUser();

    if (!usuario) {
        throw new Error("Sesion no valida. Vuelve a iniciar sesion con tu cuenta institucional.");
    }

    return usuario;
}

export function puedeAdministrar(rol: string): boolean {
    return rol === ROL_ADMINISTRADOR;
}

export function puedeOperarEntrada(rol: string): boolean {
    return (ROLES_OPERAN_ENTRADA as readonly string[]).includes(rol);
}

export function puedeOperarSalida(rol: string): boolean {
    return (ROLES_OPERAN_SALIDA as readonly string[]).includes(rol);
}

export function puedeGestionarPedidos(rol: string): boolean {
    return (ROLES_GESTIONAN_PEDIDOS as readonly string[]).includes(rol);
}

export function esVisualizadorSoloLectura(rol: string): boolean {
    return rol === ROL_VISUALIZADOR_DROGUERIA;
}
