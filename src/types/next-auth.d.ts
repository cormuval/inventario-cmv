import type { DefaultSession } from "next-auth";

/** Datos del funcionario que la sesion expone a la app. */
export interface FuncionarioSesion {
    id: string;
    nombre: string;
    apPaterno: string;
    rol: string;
    centroId: string;
    bodegaId: string | null;
}

declare module "next-auth" {
    interface Session {
        user: FuncionarioSesion & DefaultSession["user"];
        /** Identificador interno de la sesión persistente del servidor. */
        sesionId?: string;
        /** Identidad limitada únicamente para confirmar un cierre pendiente. */
        cierrePendiente?: boolean;
    }
}

// `next-auth/jwt` solo reexporta desde `@auth/core/jwt`, por lo que la interfaz JWT
// debe extenderse en el modulo original para que el merge de declaraciones funcione.
declare module "@auth/core/jwt" {
    interface JWT {
        idUser?: string;
        nombre?: string;
        apPaterno?: string;
        rol?: string;
        centroId?: string;
        bodegaId?: string | null;
        sesionId?: string;
        sesionExpiraEnMs?: number;
        cierrePendiente?: boolean;
    }
}
