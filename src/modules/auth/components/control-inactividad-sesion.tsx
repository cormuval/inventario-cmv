"use client";

import { useEffect, useRef } from "react";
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
}

export function ControlInactividadSesion({ estadoInicial }: ControlInactividadSesionProps): React.ReactElement | null {
    const pathname = usePathname();
    const estado = useInactividadSesion(estadoInicial, pathname);
    const botonContinuarRef = useRef<HTMLButtonElement>(null);
    const abierto = estado.fase === "aviso" || estado.fase === "urgente";
    const abiertoAnteriorRef = useRef(false);

    useEffect(() => {
        if (abierto && !abiertoAnteriorRef.current) {
            botonContinuarRef.current?.focus();
        }

        abiertoAnteriorRef.current = abierto;
    }, [abierto]);

    if (!abierto) {
        return null;
    }

    const esDuracionMaxima = estado.motivoVencimiento === "duracion_maxima";
    const titulo = "Tu sesión está por cerrarse";
    const mensaje = esDuracionMaxima
        ? "Tu sesión debe cerrarse por duración máxima."
        : estado.fase === "urgente"
          ? "Tu sesión se cerrará en menos de un minuto."
          : "Tu sesión está por cerrarse por inactividad.";

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4">
            <div
                role="alertdialog"
                aria-modal="true"
                aria-labelledby="inactividad-sesion-titulo"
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
                    <Button type="button" variant="outline" onClick={() => void estado.cerrarSesionManual()}>
                        Cerrar sesión
                    </Button>
                    <button
                        ref={botonContinuarRef}
                        type="button"
                        onClick={() => void estado.seguirConectado()}
                        disabled={estado.renovando}
                        className="inline-flex h-10 items-center justify-center gap-2 rounded-md border border-primary bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-50"
                    >
                        {estado.renovando ? "Conectando..." : "Seguir conectado"}
                    </button>
                </div>
            </div>
        </div>
    );
}
