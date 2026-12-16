import type {
    EstadoActividadCliente,
    MotivoCierreSesion
} from "@/modules/auth/actions/auth.action";

export const CANAL_INACTIVIDAD = "inventario-aps-inactividad";
export const CLAVE_STORAGE_INACTIVIDAD = "inventario-aps-inactividad-v1";

export interface MensajeSincronizacion {
    version: 1;
    tipo: "renovacion" | "cierre" | "cierre_manual";
    estado?: EstadoActividadCliente;
    motivo?: MotivoCierreSesion;
}

/** Difunde un cierre voluntario sin asociarlo a una causa de expiración. */
export function publicarCierreSesionManual(): void {
    if (typeof window === "undefined") {
        return;
    }

    const mensaje: MensajeSincronizacion = {
        version: 1,
        tipo: "cierre_manual"
    };

    if (typeof window.BroadcastChannel === "function") {
        try {
            const canal = new window.BroadcastChannel(CANAL_INACTIVIDAD);
            canal.postMessage(mensaje);
            canal.close();
            return;
        } catch {
            // Usa storage como respaldo cuando BroadcastChannel no está disponible.
        }
    }

    try {
        window.localStorage.setItem(CLAVE_STORAGE_INACTIVIDAD, JSON.stringify(mensaje));
        window.localStorage.removeItem(CLAVE_STORAGE_INACTIVIDAD);
    } catch {
        // Un almacenamiento bloqueado no debe impedir el logout de esta pestaña.
    }
}
