import type { NextAuthConfig } from "next-auth";
import Google from "next-auth/providers/google";

// config
import {
    DOMINIO_INSTITUCIONAL,
    DURACION_SESION_SEGUNDOS,
    VENTANA_TECNICA_CIERRE_SEGUNDOS,
    CODIGO_CIERRE_SESION,
    RUTA_INICIO,
    RUTA_LOGIN,
    RUTAS_PUBLICAS
} from "@/config/auth";

/**
 * Configuracion compartida y segura para el runtime edge (middleware).
 * No importa Prisma ni ningun modulo de Node; los callbacks con base de datos viven en `src/auth.ts`.
 */
export const authConfig = {
    providers: [
        Google({
            clientId: process.env.AUTH_GOOGLE_ID,
            clientSecret: process.env.AUTH_GOOGLE_SECRET,
            authorization: {
                params: {
                    // `hd` solo sugiere el dominio en la pantalla de Google: la validacion real
                    // se hace en el callback `signIn` de src/auth.ts.
                    hd: DOMINIO_INSTITUCIONAL,
                    prompt: "select_account"
                }
            }
        })
    ],
    session: {
        strategy: "jwt",
        maxAge: DURACION_SESION_SEGUNDOS + VENTANA_TECNICA_CIERRE_SEGUNDOS
    },
    pages: {
        signIn: RUTA_LOGIN,
        error: RUTA_LOGIN
    },
    callbacks: {
        jwt({ token }) {
            if (token.cierrePendiente === true) {
                return crearTokenCierrePendiente(token);
            }

            if (
                typeof token.sesionExpiraEnMs === "number" &&
                Date.now() >= token.sesionExpiraEnMs
            ) {
                return crearTokenCierrePendiente(token);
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
        },
        authorized({ auth, request }) {
            const { pathname } = request.nextUrl;
            const tieneSesion = Boolean(auth?.user) && auth?.cierrePendiente !== true;
            const esRutaPublica = RUTAS_PUBLICAS.some(
                (ruta) => pathname === ruta || pathname.startsWith(`${ruta}/`)
            );
            const codigo = request.nextUrl.searchParams.get("error");
            const esReautenticacionPorCierre =
                pathname === RUTA_LOGIN &&
                Object.values(CODIGO_CIERRE_SESION).includes(
                    codigo as (typeof CODIGO_CIERRE_SESION)[keyof typeof CODIGO_CIERRE_SESION]
                );

            if (esReautenticacionPorCierre) {
                return true;
            }

            if (auth?.cierrePendiente === true) {
                // Next.js identifica las invocaciones de Server Actions con `next-action`
                // en un POST. Solo se deja pasar ese canal para que la acción de cierre
                // pueda validar la identidad limitada; las acciones de negocio siguen
                // rechazando `cierrePendiente` en `obtenerContextoSesion`.
                if (request.method === "POST" && request.headers.get("next-action")) {
                    return true;
                }

                return Response.redirect(
                    new URL(
                        `${RUTA_LOGIN}?error=${CODIGO_CIERRE_SESION.DURACION_MAXIMA}`,
                        request.nextUrl
                    )
                );
            }

            if (esRutaPublica) {
                if (tieneSesion) {
                    return Response.redirect(new URL(RUTA_INICIO, request.nextUrl));
                }

                return true;
            }

            return tieneSesion;
        }
    }
} satisfies NextAuthConfig;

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
