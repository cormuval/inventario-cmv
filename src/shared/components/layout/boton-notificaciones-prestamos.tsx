"use client";

import * as React from "react";
import Link from "next/link";
import { Bell, PackageCheck, AlertTriangle } from "lucide-react";

// components
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/components/ui/popover";
import { Badge } from "@/shared/components/ui/badge";

// types
import type { NotificacionesPrestamoResultado } from "@/modules/orden-entrada/actions/notificaciones-prestamos.action";

interface BotonNotificacionesPrestamosProps {
    initialData?: NotificacionesPrestamoResultado;
}

export function BotonNotificacionesPrestamos({
    initialData = { total: 0, ordenes: [] }
}: BotonNotificacionesPrestamosProps): React.ReactElement {
    const [data] = React.useState<NotificacionesPrestamoResultado>(initialData);
    const [abierto, setAbierto] = React.useState(false);

    const hayPendientes = data.total > 0;

    return (
        <Popover open={abierto} onOpenChange={setAbierto}>
            <PopoverTrigger asChild>
                <button
                    type="button"
                    aria-label="Notificaciones de préstamos intercentros"
                    className="relative flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-background text-foreground shadow-sm transition hover:bg-accent hover:text-accent-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                >
                    <Bell className="h-4 w-4" />
                    {hayPendientes && (
                        <span
                            data-testid="punto-rojo-notificacion"
                            className="absolute right-1 top-1 h-2.5 w-2.5 animate-pulse rounded-full bg-red-500 ring-2 ring-background"
                            title={`${data.total} envíos en tránsito`}
                        />
                    )}
                </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-80 border-border bg-popover p-0 shadow-lg">
                <div className="flex items-center justify-between border-b border-border bg-accent/60 px-4 py-3">
                    <div className="flex items-center gap-2">
                        <PackageCheck className="h-4 w-4 text-primary" />
                        <span className="text-xs font-semibold uppercase tracking-wider text-accent-foreground">
                            Envíos en Tránsito ({data.total})
                        </span>
                    </div>
                    {hayPendientes && (
                        <Badge tone="default" className="border-teal-300 bg-teal-100 text-[10px] text-teal-800">
                            Pendientes
                        </Badge>
                    )}
                </div>

                <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 p-2">
                    {!hayPendientes ? (
                        <div className="py-6 text-center text-xs text-muted-foreground">
                            No hay préstamos ni traspasos en camino hacia tu centro.
                        </div>
                    ) : (
                        data.ordenes.map((orden) => (
                            <div key={orden.id} className="rounded-md p-2.5 text-xs transition hover:bg-muted/50">
                                <div className="flex items-start justify-between gap-2">
                                    <span className="font-semibold text-foreground">{orden.centroOrigen}</span>
                                    <span className="font-mono font-bold text-teal-700 bg-teal-50 px-1.5 py-0.5 rounded border border-teal-200 text-[11px]">
                                        {orden.codigo}
                                    </span>
                                </div>
                                <p className="mt-0.5 text-muted-foreground">
                                    {orden.bodegaOrigen} • {orden.totalItems} producto{orden.totalItems !== 1 ? "s" : ""}
                                </p>
                                {orden.esDemorado && (
                                    <div className="mt-1.5 flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                                        <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-300" />
                                        <span>Tránsito Demorado (&gt; 1 semana)</span>
                                    </div>
                                )}
                            </div>
                        ))
                    )}
                </div>

                <div className="border-t border-border bg-muted/50 p-2 text-center">
                    <Link
                        href="/orden-entrada/recepcion-prestamos"
                        onClick={() => setAbierto(false)}
                        className="inline-flex w-full items-center justify-center rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white shadow-sm hover:bg-teal-800 transition"
                    >
                        Ir a recepcionar con código →
                    </Link>
                </div>
            </PopoverContent>
        </Popover>
    );
}
