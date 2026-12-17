import NextAuth from "next-auth";

// config
import { authConfig } from "@/auth.config";
import {
    MOTIVO_RECHAZO,
    RUTA_LOGIN,
    VENTANA_TECNICA_CIERRE_SEGUNDOS
} from "@/config/auth";

// lib
import { crearSesionPersistente } from "@/modules/auth/lib/sesion-persistente";
import { prisma } from "@/shared/lib/prisma";

// utils
import { esCorreoInstitucional, normalizarEmail } from "@/modules/auth/utils/dominio";

/** Redirige al login mostrando el motivo por el que se rechazo el acceso. */
function rechazar(motivo: string): string {
    return `${RUTA_LOGIN}?error=${motivo}`;
}

export const { handlers, auth, signIn, signOut } = NextAuth({
    ...authConfig,
    callbacks: {
        ...authConfig.callbacks,
        async signIn({ account, profile }) {
            if (account?.provider !== "google") {
                return rechazar(MOTIVO_RECHAZO.PROVEEDOR);
            }

            // Google entrega `email_verified` para cuentas Workspace y Gmail.
            if (profile?.email_verified === false) {
                return rechazar(MOTIVO_RECHAZO.CORREO_NO_VERIFICADO);
            }

            const email = normalizarEmail(profile?.email);

            // Regla 1: solo correos del dominio institucional.
            if (!esCorreoInstitucional(email)) {
                return rechazar(MOTIVO_RECHAZO.DOMINIO);
            }

            // Regla 2: el correo debe existir como funcionario registrado.
            const funcionario = await prisma.usuario.findUnique({
                where: { email },
                select: { id: true, estado: true }
            });

            if (!funcionario) {
                return rechazar(MOTIVO_RECHAZO.NO_REGISTRADO);
            }

            // Regla 3: el funcionario debe estar activo.
            if (!funcionario.estado) {
                return rechazar(MOTIVO_RECHAZO.INACTIVO);
            }

            return true;
        },
        async jwt({ token, user, trigger }) {
            if (token.cierrePendiente === true) {
                return crearTokenCierrePendiente(token);
            }

            if (
                typeof token.sesionExpiraEnMs === "number" &&
                Date.now() >= token.sesionExpiraEnMs
            ) {
                return crearTokenCierrePendiente(token);
            }

            if (token.sesionId && typeof token.sesionExpiraEnMs !== "number") {
                const sesionPersistente = await prisma.sesionUsuario.findUnique({
                    where: { id: token.sesionId },
                    select: {
                        usuarioId: true,
                        expiraEn: true,
                        revocadaEn: true,
                        motivoRevocacion: true
                    }
                });

                if (
                    !sesionPersistente ||
                    (token.idUser && sesionPersistente.usuarioId !== token.idUser)
                ) {
                    return null;
                }

                if (sesionPersistente.revocadaEn !== null) {
                    if (
                        sesionPersistente.motivoRevocacion !== "inactividad" &&
                        sesionPersistente.motivoRevocacion !== "duracion_maxima"
                    ) {
                        return null;
                    }

                    return crearTokenCierrePendiente({
                        ...token,
                        idUser: token.idUser ?? sesionPersistente.usuarioId,
                        sesionExpiraEnMs: sesionPersistente.expiraEn.getTime()
                    });
                }

                if (Date.now() >= sesionPersistente.expiraEn.getTime()) {
                    return crearTokenCierrePendiente({
                        ...token,
                        idUser: token.idUser ?? sesionPersistente.usuarioId,
                        sesionExpiraEnMs: sesionPersistente.expiraEn.getTime()
                    });
                }

                token.sesionExpiraEnMs = sesionPersistente.expiraEn.getTime();
            }

            const email = normalizarEmail(user?.email ?? token.email);

            if (email.length === 0) {
                return token;
            }

            // Se consulta la base solo al iniciar sesion o al refrescar la sesion
            // explicitamente; el resto de las peticiones reutiliza el token.
            const debeRefrescar = Boolean(user) || trigger === "update" || !token.idUser;

            if (!debeRefrescar) {
                return token;
            }

            const funcionario = await prisma.usuario.findUnique({
                where: { email },
                select: {
                    id: true,
                    nombre: true,
                    apPaterno: true,
                    rolId: true,
                    centroId: true,
                    bodegaId: true,
                    estado: true
                }
            });

            if (!funcionario || !funcionario.estado) {
                return token;
            }

            token.email = email;
            token.idUser = funcionario.id;
            token.nombre = funcionario.nombre;
            token.apPaterno = funcionario.apPaterno ?? "";
            token.rol = funcionario.rolId;
            token.centroId = funcionario.centroId;
            token.bodegaId = funcionario.bodegaId;

            if (user && !token.sesionId) {
                // La creación persistente también registra el único evento de inicio
                // asociado a esta identidad, sin copiar datos del token al log.
                const sesion = await crearSesionPersistente(funcionario.id);
                token.sesionId = sesion.id;
                token.sesionExpiraEnMs = sesion.expiraEn.getTime();
            }

            return token;
        },
        session({ session, token }) {
            const cierrePendiente = token.cierrePendiente === true;

            session.user.id = token.idUser ?? "";
            session.user.nombre = cierrePendiente ? "" : token.nombre ?? "";
            session.user.apPaterno = cierrePendiente ? "" : token.apPaterno ?? "";
            session.user.rol = cierrePendiente ? "" : token.rol ?? "";
            session.user.centroId = cierrePendiente ? "" : token.centroId ?? "";
            session.user.bodegaId = cierrePendiente ? null : token.bodegaId ?? null;
            session.user.email = cierrePendiente ? "" : token.email ?? session.user.email;
            session.sesionId = token.sesionId;
            session.cierrePendiente = cierrePendiente;

            return session;
        }
    }
});

function crearTokenCierrePendiente<T extends {
    idUser?: string;
    sesionId?: string;
    sesionExpiraEnMs?: number;
}>(token: T): T | null {
    if (
        typeof token.idUser !== "string" ||
        token.idUser.length === 0 ||
        typeof token.sesionId !== "string" ||
        token.sesionId.length === 0 ||
        typeof token.sesionExpiraEnMs !== "number" ||
        !Number.isFinite(token.sesionExpiraEnMs) ||
        Date.now() >= token.sesionExpiraEnMs + VENTANA_TECNICA_CIERRE_SEGUNDOS * 1_000
    ) {
        return null;
    }

    return {
        idUser: token.idUser,
        sesionId: token.sesionId,
        sesionExpiraEnMs: token.sesionExpiraEnMs,
        cierrePendiente: true
    } as unknown as T;
}
