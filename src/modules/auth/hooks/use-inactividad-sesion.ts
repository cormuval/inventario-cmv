"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

// config
import {
    INACTIVIDAD_SESION_SEGUNDOS,
    INTERVALO_REGISTRO_ACTIVIDAD_SEGUNDOS
} from "@/config/auth";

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
import {
    CANAL_INACTIVIDAD,
    CLAVE_STORAGE_INACTIVIDAD,
    EVENTO_CIERRE_SESION_MANUAL,
    publicarCierreSesionManual,
    type MensajeSincronizacion,
    type SolicitudCierreSesionManual
} from "@/modules/auth/utils/sincronizacion";

const INTERVALO_RENOVACION_MS = INTERVALO_REGISTRO_ACTIVIDAD_SEGUNDOS * 1_000;
const INTERVALO_RELOJ_MS = 1_000;
const REINTENTO_CIERRE_MS = 1_000;
const MAX_REINTENTOS_CIERRE = 3;
export interface EstadoInactividadCliente extends EstadoInactividad {
    renovando: boolean;
    cierreEnCurso: boolean;
    cierreError: boolean;
    cierreConfirmado: boolean;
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

    if (
        mensaje.version !== 1 ||
        (mensaje.tipo !== "renovacion" && mensaje.tipo !== "cierre" && mensaje.tipo !== "cierre_manual")
    ) {
        return false;
    }

    if (mensaje.tipo === "renovacion") {
        return esEstadoActividadCliente(mensaje.estado);
    }

    return mensaje.tipo === "cierre_manual" || esMotivoCierre(mensaje.motivo);
}

export function useInactividadSesion(
    estadoInicial: EstadoActividadCliente,
    pathname?: string
): EstadoInactividadCliente {
    const [estado, setEstado] = useState<EstadoActividadCliente>(estadoInicial);
    const [marcaReloj, setMarcaReloj] = useState(0);
    const [renovando, setRenovando] = useState(false);
    const [cierreEnCurso, setCierreEnCurso] = useState(false);
    const [cierreError, setCierreError] = useState(false);
    const [cierreConfirmado, setCierreConfirmado] = useState(false);
    const estadoRef = useRef(estadoInicial);
    const desfaseRelojRef = useRef(estadoInicial.servidorAhoraMs - Date.now());
    const ultimaRenovacionRef = useRef<number | null>(null);
    const renovacionEnCursoRef = useRef(false);
    const expiracionIniciadaRef = useRef(false);
    const cierreManualIniciadoRef = useRef(false);
    const cierreEnCursoRef = useRef(false);
    const cierreConfirmadoRef = useRef(false);
    const cierreDifundidoRef = useRef(false);
    const cierreReintentosRef = useRef(0);
    const cierreReintentoTimerRef = useRef<number | null>(null);
    const ejecutarCierreExpiracionRef = useRef<
        (motivo: MotivoCierreSesion, difundir: boolean, reintentoAutomatico: boolean) => void
    >(() => undefined);
    const montadoRef = useRef(false);
    const canalRef = useRef<BroadcastChannel | null>(null);
    const pathnameRef = useRef(pathname);

    const aplicarEstado = useCallback((siguiente: EstadoActividadCliente): EstadoActividadCliente => {
        if (siguiente.ultimaActividadMs < estadoRef.current.ultimaActividadMs) {
            return estadoRef.current;
        }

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
            try {
                canalRef.current.postMessage(mensaje);
                return;
            } catch {
                // Un canal cerrado o bloqueado no debe interrumpir el cierre.
            }
        }

        try {
            window.localStorage.setItem(CLAVE_STORAGE_INACTIVIDAD, JSON.stringify(mensaje));
            window.localStorage.removeItem(CLAVE_STORAGE_INACTIVIDAD);
        } catch {
            // El almacenamiento puede estar bloqueado; la pestaña sigue funcionando sola.
        }
    }, []);

    const ejecutarCierreExpiracion = useCallback(
        (motivo: MotivoCierreSesion, difundir: boolean, reintentoAutomatico: boolean): void => {
            if (cierreConfirmadoRef.current || cierreEnCursoRef.current) {
                return;
            }

            expiracionIniciadaRef.current = true;
            if (cierreReintentoTimerRef.current !== null) {
                window.clearTimeout(cierreReintentoTimerRef.current);
                cierreReintentoTimerRef.current = null;
            }

            if (difundir && !cierreDifundidoRef.current) {
                cierreDifundidoRef.current = true;
                publicar({ version: 1, tipo: "cierre", motivo });
            }

            cierreEnCursoRef.current = true;
            setCierreEnCurso(true);
            setCierreError(false);

            void cerrarSesionPorExpiracion(motivo)
                .then(() => {
                    cierreEnCursoRef.current = false;
                    cierreConfirmadoRef.current = true;
                    if (montadoRef.current) {
                        setCierreEnCurso(false);
                        setCierreError(false);
                        setCierreConfirmado(true);
                    }
                })
                .catch(() => {
                    cierreEnCursoRef.current = false;
                    if (montadoRef.current) {
                        setCierreEnCurso(false);
                        setCierreError(true);
                    }

                    if (
                        reintentoAutomatico &&
                        montadoRef.current &&
                        cierreReintentosRef.current < MAX_REINTENTOS_CIERRE
                    ) {
                        cierreReintentosRef.current += 1;
                        cierreReintentoTimerRef.current = window.setTimeout(() => {
                            cierreReintentoTimerRef.current = null;
                            ejecutarCierreExpiracionRef.current(motivo, false, true);
                        }, REINTENTO_CIERRE_MS);
                    }
                });
        },
        [publicar]
    );

    ejecutarCierreExpiracionRef.current = ejecutarCierreExpiracion;

    const cerrarPorExpiracion = useCallback(
        (motivo: MotivoCierreSesion, difundir: boolean): void => {
            ejecutarCierreExpiracion(motivo, difundir, true);
        },
        [ejecutarCierreExpiracion]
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

    const cerrarSesionManualInterno = useCallback(async (difundir: boolean): Promise<void> => {
        if (
            cierreManualIniciadoRef.current ||
            cierreEnCursoRef.current ||
            cierreConfirmadoRef.current ||
            (!difundir && expiracionIniciadaRef.current)
        ) {
            return;
        }

        cierreManualIniciadoRef.current = true;
        expiracionIniciadaRef.current = true;
        if (cierreReintentoTimerRef.current !== null) {
            window.clearTimeout(cierreReintentoTimerRef.current);
            cierreReintentoTimerRef.current = null;
        }

        if (difundir && !cierreDifundidoRef.current) {
            cierreDifundidoRef.current = true;
            publicarCierreSesionManual();
        }

        cierreEnCursoRef.current = true;
        setCierreEnCurso(true);
        setCierreError(false);

        try {
            await cerrarSesion();
            cierreConfirmadoRef.current = true;
            if (montadoRef.current) {
                setCierreEnCurso(false);
                setCierreError(false);
                setCierreConfirmado(true);
            }
        } catch {
            if (montadoRef.current) {
                setCierreEnCurso(false);
                setCierreError(true);
            }
        } finally {
            cierreEnCursoRef.current = false;
            cierreManualIniciadoRef.current = false;
        }
    }, []);

    const cerrarSesionManual = useCallback(
        (): Promise<void> => cerrarSesionManualInterno(true),
        [cerrarSesionManualInterno]
    );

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
            if (cierreReintentoTimerRef.current !== null) {
                window.clearTimeout(cierreReintentoTimerRef.current);
                cierreReintentoTimerRef.current = null;
            }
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
                        !expiracionIniciadaRef.current &&
                        !cierreConfirmadoRef.current
                    ) {
                        aplicarEstado(evento.data.estado);
                        return;
                    }

                    if (evento.data.tipo === "cierre_manual") {
                        void cerrarSesionManualInterno(false);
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
            if (evento.key !== CLAVE_STORAGE_INACTIVIDAD || !evento.newValue) {
                return;
            }

            try {
                const mensaje: unknown = JSON.parse(evento.newValue);

                if (!esMensajeSincronizacion(mensaje)) {
                    return;
                }

                if (
                    mensaje.tipo === "renovacion" &&
                    mensaje.estado &&
                    !expiracionIniciadaRef.current &&
                    !cierreConfirmadoRef.current
                ) {
                    aplicarEstado(mensaje.estado);
                } else if (mensaje.tipo === "cierre_manual") {
                    void cerrarSesionManualInterno(false);
                } else if (mensaje.tipo === "cierre" && mensaje.motivo) {
                    cerrarPorExpiracion(mensaje.motivo, false);
                }
            } catch {
                // Ignora cargas externas o corruptas sin alterar el estado confirmado.
            }
        };

        window.addEventListener("storage", recibirStorage);
        return () => window.removeEventListener("storage", recibirStorage);
    }, [aplicarEstado, cerrarPorExpiracion, cerrarSesionManualInterno]);

    useEffect(() => {
        const recibirSolicitud = (evento: Event): void => {
            if (!(evento instanceof CustomEvent)) {
                return;
            }

            const detalle = evento.detail as Partial<SolicitudCierreSesionManual> | undefined;
            evento.preventDefault();
            void cerrarSesionManualInterno(true).then(detalle?.resolver, detalle?.rechazador);
        };

        window.addEventListener(EVENTO_CIERRE_SESION_MANUAL, recibirSolicitud);
        return () => window.removeEventListener(EVENTO_CIERRE_SESION_MANUAL, recibirSolicitud);
    }, [cerrarSesionManualInterno]);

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
        cierreEnCurso,
        cierreError,
        cierreConfirmado,
        cerrarSesionManual,
        seguirConectado: () => renovar(true)
    };
}
