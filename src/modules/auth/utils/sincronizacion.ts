import type {
    EstadoActividadCliente,
    MotivoCierreSesion
} from "@/modules/auth/actions/auth.action";

// actions
import { cerrarSesion } from "@/modules/auth/actions/auth.action";

export const CANAL_INACTIVIDAD = "inventario-aps-inactividad";
export const CLAVE_STORAGE_INACTIVIDAD = "inventario-aps-inactividad-v1";
export const EVENTO_CIERRE_SESION_MANUAL = "inventario-aps-solicitar-cierre-manual";

export interface SolicitudCierreSesionManual {
    resolver: () => void;
    rechazador: (error: unknown) => void;
}

export interface MensajeSincronizacion {
    version: 1;
    tipo: "renovacion" | "cierre" | "cierre_manual";
    estado?: EstadoActividadCliente;
    motivo?: MotivoCierreSesion;
}

/** Solicita al controlador montado que coordine el cierre local y su difusión. */
export function solicitarCierreSesionManual(_formData?: FormData): Promise<void> {
    if (typeof window === "undefined") {
        return Promise.resolve();
    }

    return new Promise<void>((resolver, rechazador) => {
        const evento = new CustomEvent<SolicitudCierreSesionManual>(EVENTO_CIERRE_SESION_MANUAL, {
            detail: { resolver, rechazador },
            cancelable: true
        });

        window.dispatchEvent(evento);

        // El sidebar siempre se monta junto al controlador. Si el helper se
        // reutiliza fuera de ese contexto, conserva la difusión independiente
        // y ejecuta un logout local seguro.
        if (!evento.defaultPrevented) {
            publicarCierreSesionManual();
            void cerrarSesion().then(resolver, rechazador);
        }
    });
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

    let canal: BroadcastChannel | null = null;

    try {
        if (typeof window.BroadcastChannel === "function") {
            canal = new window.BroadcastChannel(CANAL_INACTIVIDAD);
            canal.postMessage(mensaje);
            return;
        }
    } catch {
        // Usa storage como respaldo cuando BroadcastChannel no está disponible.
    } finally {
        if (canal) {
            try {
                canal.close();
            } catch {
                // Un canal ya cerrado no debe impedir el fallback.
            }
        }
    }

    try {
        window.localStorage.setItem(CLAVE_STORAGE_INACTIVIDAD, JSON.stringify(mensaje));
        window.localStorage.removeItem(CLAVE_STORAGE_INACTIVIDAD);
    } catch {
        // Un almacenamiento bloqueado no debe impedir el logout de esta pestaña.
    }
}
