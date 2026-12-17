"use client";

import { useCallback, useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import type * as React from "react";

// actions
import type { EstadoActividadCliente } from "@/modules/auth/actions/auth.action";

// components
import { Button } from "@/shared/components/ui/button";

// hooks
import { useInactividadSesion } from "@/modules/auth/hooks/use-inactividad-sesion";

interface ControlInactividadSesionProps {
    estadoInicial: EstadoActividadCliente;
    children?: React.ReactNode;
    onBloqueadaChange?: (bloqueada: boolean) => void;
}

export function ControlInactividadSesion({
    estadoInicial,
    children,
    onBloqueadaChange
}: ControlInactividadSesionProps): React.ReactElement | null {
    const pathname = usePathname();
    const estado = useInactividadSesion(estadoInicial, pathname);
    const dialogoRef = useRef<HTMLDivElement>(null);
    const botonCerrarRef = useRef<HTMLButtonElement>(null);
    const botonContinuarRef = useRef<HTMLButtonElement>(null);
    const abierto = !estado.cierreConfirmado &&
        (estado.fase === "aviso" || estado.fase === "urgente" || estado.fase === "vencida");
    const abiertoAnteriorRef = useRef(false);

    useEffect(() => {
        onBloqueadaChange?.(estado.bloqueada);
    }, [estado.bloqueada, onBloqueadaChange]);

    useEffect(() => {
        if (abierto && !abiertoAnteriorRef.current) {
            if (estado.fase === "vencida") {
                botonCerrarRef.current?.focus();
            } else {
                botonContinuarRef.current?.focus();
            }
        }

        abiertoAnteriorRef.current = abierto;
    }, [abierto, estado.fase]);

    useEffect(() => {
        if (
            abierto &&
            estado.cierreEnCurso &&
            dialogoRef.current &&
            !dialogoRef.current.contains(document.activeElement)
        ) {
            dialogoRef.current.focus();
        }
    }, [abierto, estado.cierreEnCurso]);

    const manejarTeclaDialogo = useCallback((evento: React.KeyboardEvent<HTMLDivElement>): void => {
        if (evento.key !== "Tab") {
            return;
        }

        // Tab solo navega dentro del alertdialog; no debe disparar una renovación global.
        evento.stopPropagation();

        const controles = [botonCerrarRef.current, botonContinuarRef.current].filter(
            (control): control is HTMLButtonElement => Boolean(control && !control.disabled)
        );

        if (controles.length === 0) {
            evento.preventDefault();
            dialogoRef.current?.focus();
            return;
        }

        const primero = controles[0];
        const ultimo = controles[controles.length - 1];

        if (!evento.shiftKey && document.activeElement === ultimo) {
            evento.preventDefault();
            primero.focus();
        } else if (evento.shiftKey && document.activeElement === primero) {
            evento.preventDefault();
            ultimo.focus();
        }
    }, []);

    if (!abierto) {
        return children ? <>{children}</> : null;
    }

    const esDuracionMaxima = estado.motivoVencimiento === "duracion_maxima";
    const esCierreFallido = estado.cierreError;
    const cierreEnCurso = estado.cierreEnCurso;
    const titulo = "Tu sesión está por cerrarse";
    const mensaje = esCierreFallido
        ? "No fue posible cerrar la sesión. Reintenta para completar el cierre seguro."
        : esDuracionMaxima
        ? "Tu sesión debe cerrarse por duración máxima."
        : estado.fase === "urgente"
          ? "Tu sesión se cerrará en menos de un minuto."
          : "Tu sesión está por cerrarse por inactividad.";

    return (
        <>
            {!estado.bloqueada && children}
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950 p-4">
                <div
                    ref={dialogoRef}
                    role="alertdialog"
                    tabIndex={-1}
                    aria-modal="true"
                    aria-labelledby="inactividad-sesion-titulo"
                    onKeyDown={manejarTeclaDialogo}
                    className="w-full max-w-md rounded-lg border border-amber-200 bg-white p-6 shadow-xl"
                >
                    <h2 id="inactividad-sesion-titulo" className="text-lg font-semibold text-slate-950">
                        {titulo}
                    </h2>
                    <p className="mt-3 text-sm text-slate-700">{mensaje}</p>
                    <p aria-live="polite" className="mt-2 text-sm font-medium text-amber-800">
                        Quedan {estado.restanteSegundos} segundos.
                    </p>
                    <div className="mt-6 flex justify-end gap-3">
                        <Button
                            ref={botonCerrarRef}
                            type="button"
                            variant="outline"
                            onClick={() => void estado.cerrarSesionManual()}
                            disabled={cierreEnCurso}
                        >
                            {cierreEnCurso ? "Cerrando..." : esCierreFallido ? "Reintentar cierre" : "Cerrar sesión"}
                        </Button>
                        <Button
                            ref={botonContinuarRef}
                            type="button"
                            onClick={() => void estado.seguirConectado()}
                            disabled={estado.renovando || estado.fase === "vencida" || esCierreFallido}
                        >
                            {estado.renovando ? "Conectando..." : "Seguir conectado"}
                        </Button>
                    </div>
                </div>
            </div>
        </>
    );
}
