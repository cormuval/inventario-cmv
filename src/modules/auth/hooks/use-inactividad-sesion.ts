"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

// config
import { INACTIVIDAD_SESION_SEGUNDOS } from "@/config/auth";

// actions
import {
    cerrarSesion,
    cerrarSesionPorExpiracion,
    registrarActividadSesion,
    type EstadoActividadCliente,
    type MotivoCierreSesion
} from "@/modules/auth/actions/auth.action";

// utils
import { calcularEstadoInactividad, type EstadoInactividad } from "@/modules/auth/utils/inactividad";

const INTERVALO_RENOVACION_MS = 60_000;
const INTERVALO_RELOJ_MS = 1_000;
const CANAL_INACTIVIDAD = "inventario-aps-inactividad";
const CLAVE_STORAGE = "inventario-aps-inactividad-v1";

interface MensajeSincronizacion {
    version: 1;
    tipo: "renovacion" | "cierre";
    estado?: EstadoActividadCliente;
    motivo?: MotivoCierreSesion;
}

export interface EstadoInactividadCliente extends EstadoInactividad {
    renovando: boolean;
    cerrarSesionManual: () => Promise<void>;
    seguirConectado: () => Promise<void>;
}

function esEstadoActividadCliente(valor: unknown): valor is EstadoActividadCliente {
    if (!valor || typeof valor !== "object") {
        return false;
    }

    const estado = valor as Record<string, unknown>;

    return [
        estado.servidorAhoraMs,
        estado.ultimaActividadMs,
        estado.inactividadExpiraEnMs,
        estado.absolutaExpiraEnMs
    ].every((campo) => typeof campo === "number" && Number.isFinite(campo));
}

function esMotivoCierre(valor: unknown): valor is MotivoCierreSesion {
    return valor === "inactividad" || valor === "duracion_maxima";
}

function esMensajeSincronizacion(valor: unknown): valor is MensajeSincronizacion {
    if (!valor || typeof valor !== "object") {
        return false;
    }

    const mensaje = valor as Record<string, unknown>;

    if (mensaje.version !== 1 || (mensaje.tipo !== "renovacion" && mensaje.tipo !== "cierre")) {
        return false;
    }

    if (mensaje.tipo === "renovacion") {
        return esEstadoActividadCliente(mensaje.estado);
    }

    return esMotivoCierre(mensaje.motivo);
}

export function useInactividadSesion(
    estadoInicial: EstadoActividadCliente,
    pathname?: string
): EstadoInactividadCliente {
    const [estado, setEstado] = useState<EstadoActividadCliente>(estadoInicial);
    const [marcaReloj, setMarcaReloj] = useState(0);
    const [renovando, setRenovando] = useState(false);
    const estadoRef = useRef(estadoInicial);
    const desfaseRelojRef = useRef(estadoInicial.servidorAhoraMs - Date.now());
    const ultimaRenovacionRef = useRef<number | null>(null);
    const renovacionEnCursoRef = useRef(false);
    const expiracionIniciadaRef = useRef(false);
    const cierreManualIniciadoRef = useRef(false);
    const montadoRef = useRef(false);
    const canalRef = useRef<BroadcastChannel | null>(null);
    const pathnameRef = useRef(pathname);

    const aplicarEstado = useCallback((siguiente: EstadoActividadCliente): EstadoActividadCliente => {
        const estadoConfirmado: EstadoActividadCliente = {
            ...siguiente,
            absolutaExpiraEnMs: Math.min(
                estadoRef.current.absolutaExpiraEnMs,
                siguiente.absolutaExpiraEnMs
            )
        };

        estadoRef.current = estadoConfirmado;
        desfaseRelojRef.current = estadoConfirmado.servidorAhoraMs - Date.now();
        setEstado(estadoConfirmado);
        setMarcaReloj((actual) => actual + 1);
        return estadoConfirmado;
    }, []);

    const publicar = useCallback((mensaje: MensajeSincronizacion): void => {
        if (canalRef.current) {
            canalRef.current.postMessage(mensaje);
            return;
        }

        try {
            window.localStorage.setItem(CLAVE_STORAGE, JSON.stringify(mensaje));
            window.localStorage.removeItem(CLAVE_STORAGE);
        } catch {
            // El almacenamiento puede estar bloqueado; la pestaña sigue funcionando sola.
        }
    }, []);

    const cerrarPorExpiracion = useCallback(
        (motivo: MotivoCierreSesion, difundir: boolean): void => {
            if (expiracionIniciadaRef.current) {
                return;
            }

            expiracionIniciadaRef.current = true;

            if (difundir) {
                publicar({ version: 1, tipo: "cierre", motivo });
            }

            void cerrarSesionPorExpiracion(motivo).catch(() => undefined);
        },
        [publicar]
    );

    const renovar = useCallback(
        async (forzar: boolean): Promise<void> => {
            if (!montadoRef.current || expiracionIniciadaRef.current || renovacionEnCursoRef.current) {
                return;
            }

            const ahoraMs = Date.now();
            const ultimaRenovacionMs = ultimaRenovacionRef.current;

            if (!forzar && ultimaRenovacionMs !== null && ahoraMs - ultimaRenovacionMs < INTERVALO_RENOVACION_MS) {
                return;
            }

            ultimaRenovacionRef.current = ahoraMs;
            renovacionEnCursoRef.current = true;
            setRenovando(true);

            try {
                const confirmado = await registrarActividadSesion();

                if (!montadoRef.current || expiracionIniciadaRef.current) {
                    return;
                }

                const estadoConfirmado = aplicarEstado(confirmado);
                publicar({ version: 1, tipo: "renovacion", estado: estadoConfirmado });
            } catch {
                // Un fallo no extiende el plazo local; el reloj confirmado continúa avanzando.
            } finally {
                renovacionEnCursoRef.current = false;
                if (montadoRef.current) {
                    setRenovando(false);
                }
            }
        },
        [aplicarEstado, publicar]
    );

    const cerrarSesionManual = useCallback(async (): Promise<void> => {
        if (cierreManualIniciadoRef.current || expiracionIniciadaRef.current) {
            return;
        }

        cierreManualIniciadoRef.current = true;
        expiracionIniciadaRef.current = true;
        publicar({
            version: 1,
            tipo: "cierre",
            motivo:
                estadoRef.current.absolutaExpiraEnMs < estadoRef.current.inactividadExpiraEnMs
                    ? "duracion_maxima"
                    : "inactividad"
        });
        await cerrarSesion().catch(() => undefined);
    }, [publicar]);

    const calculo = useMemo(
        () =>
            calcularEstadoInactividad({
                ahoraMs: Date.now() + desfaseRelojRef.current,
                // El límite recibido del servidor es la fuente confirmada. Se
                // adapta al calculador común sin volver a confiar en el reloj
                // del cliente para construir un nuevo vencimiento.
                ultimaActividadMs:
                    estado.inactividadExpiraEnMs - INACTIVIDAD_SESION_SEGUNDOS * 1_000,
                expiracionAbsolutaMs: estado.absolutaExpiraEnMs
            }),
        [estado, marcaReloj]
    );


    useEffect(() => {
        montadoRef.current = true;

        const intervalo = window.setInterval(() => {
            setMarcaReloj((actual) => actual + 1);
        }, INTERVALO_RELOJ_MS);

        return () => {
            montadoRef.current = false;
            window.clearInterval(intervalo);
        };
    }, []);

    useEffect(() => {
        const canalDisponible = typeof window.BroadcastChannel === "function";

        if (canalDisponible) {
            try {
                const canal = new window.BroadcastChannel(CANAL_INACTIVIDAD);
                canalRef.current = canal;

                const recibir = (evento: MessageEvent<unknown>): void => {
                    if (!esMensajeSincronizacion(evento.data)) {
                        return;
                    }

                    if (
                        evento.data.tipo === "renovacion" &&
                        evento.data.estado &&
                        !expiracionIniciadaRef.current
                    ) {
                        aplicarEstado(evento.data.estado);
                        return;
                    }

                    if (evento.data.tipo === "cierre" && evento.data.motivo) {
                        cerrarPorExpiracion(evento.data.motivo, false);
                    }
                };

                canal.onmessage = recibir;

                return () => {
                    canal.onmessage = null;
                    canal.close();
                    canalRef.current = null;
                };
            } catch {
                // Si el canal no puede inicializarse, continúa con storage.
            }
        }

        const recibirStorage = (evento: StorageEvent): void => {
            if (evento.key !== CLAVE_STORAGE || !evento.newValue) {
                return;
            }

            try {
                const mensaje: unknown = JSON.parse(evento.newValue);

                if (!esMensajeSincronizacion(mensaje)) {
                    return;
                }

                if (mensaje.tipo === "renovacion" && mensaje.estado) {
                    aplicarEstado(mensaje.estado);
                } else if (mensaje.tipo === "cierre" && mensaje.motivo) {
                    cerrarPorExpiracion(mensaje.motivo, false);
                }
            } catch {
                // Ignora cargas externas o corruptas sin alterar el estado confirmado.
            }
        };

        window.addEventListener("storage", recibirStorage);
        return () => window.removeEventListener("storage", recibirStorage);
    }, [aplicarEstado, cerrarPorExpiracion]);

    useEffect(() => {
        const registrarEvento = (): void => {
            void renovar(false);
        };

        document.addEventListener("click", registrarEvento);
        document.addEventListener("keydown", registrarEvento);

        return () => {
            document.removeEventListener("click", registrarEvento);
            document.removeEventListener("keydown", registrarEvento);
        };
    }, [renovar]);

    useEffect(() => {
        if (pathnameRef.current === pathname) {
            return;
        }

        pathnameRef.current = pathname;
        void renovar(false);
    }, [pathname, renovar]);

    useEffect(() => {
        if (calculo.fase === "vencida") {
            cerrarPorExpiracion(calculo.motivoVencimiento, true);
        }
    }, [calculo.fase, calculo.motivoVencimiento, cerrarPorExpiracion]);

    return {
        ...calculo,
        renovando,
        cerrarSesionManual,
        seguirConectado: () => renovar(true)
    };
}
