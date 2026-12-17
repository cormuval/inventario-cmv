"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { HeartPulse, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type * as React from "react";
import type { ReactNode } from "react";

// components
import { ControlInactividadSesion } from "@/modules/auth/components/control-inactividad-sesion";
import { BotonNotificacionesPrestamos } from "@/shared/components/layout/boton-notificaciones-prestamos";
import { aplanarMenu, construirMenu, esRutaActiva, type EnlaceMenu } from "@/shared/components/layout/menu";
import { UserProfileMenu } from "@/shared/components/layout/user-profile-menu";
import { Button } from "@/shared/components/ui/button";

// types
import type { EstadoActividadCliente } from "@/modules/auth/actions/auth.action";
import type { NotificacionesPrestamoResultado } from "@/modules/orden-entrada/actions/notificaciones-prestamos.action";

// utils
import { cn } from "@/shared/utils/cn";

export interface LayoutUserProfile {
    nombreCompleto: string;
    email: string;
    rol: string;
    rolId: string;
    centro: string;
    bodegas: string[];
    imagen: string | null;
}
interface AppSidebarShellProps {
    children: ReactNode;
    profile: LayoutUserProfile;
    notificaciones?: NotificacionesPrestamoResultado;
    estadoActividad: EstadoActividadCliente;
}
const STORAGE_KEY = "inventario-aps-sidebar-collapsed";

export function AppSidebarShell({ children, profile, notificaciones, estadoActividad }: AppSidebarShellProps): React.ReactElement {
    const pathname = usePathname();
    const [collapsed, setCollapsed] = useState(false);
    const [mounted, setMounted] = useState(false);
    const [contenidoBloqueado, setContenidoBloqueado] = useState(false);

    const menu = useMemo(() => construirMenu(profile.rolId), [profile.rolId]);
    const enlacesMoviles = useMemo(() => aplanarMenu(menu).slice(1, 5), [menu]);

    useEffect(() => {
        setMounted(true);
        setCollapsed(window.localStorage.getItem(STORAGE_KEY) === "true");
    }, []);

    function toggleCollapsed(): void {
        setCollapsed((current) => {
            const next = !current;
            window.localStorage.setItem(STORAGE_KEY, String(next));
            return next;
        });
    }

    const isCollapsed = mounted && collapsed;

    return (
        <>
            <ControlInactividadSesion
                estadoInicial={estadoActividad}
                onBloqueadaChange={setContenidoBloqueado}
            />
            {!contenidoBloqueado && (
                <div className="min-h-screen bg-gradient-to-br from-background via-background to-accent/40 text-foreground">
            <aside
                className={cn(
                    "fixed inset-y-0 left-0 hidden border-r bg-card/95 shadow-sm backdrop-blur lg:flex lg:flex-col",
                    isCollapsed ? "w-20" : "w-72"
                )}
            >
                <div className={cn("border-b px-4 py-4", isCollapsed && "px-3")}>
                    <div className="flex items-center gap-3">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-teal-600 text-white shadow-sm shadow-teal-900/20">
                            <HeartPulse className="h-6 w-6" />
                        </div>
                        {!isCollapsed && (
                            <div className="min-w-0">
                                <h1 className="truncate text-base font-bold tracking-tight text-foreground">
                                    Inventario CMV
                                </h1>
                                <p className="truncate text-xs font-medium text-primary">Atencion Primaria de Salud</p>
                            </div>
                        )}
                    </div>
                </div>

                <div className="flex flex-1 flex-col justify-between overflow-y-auto">
                    <nav className={cn("space-y-1 p-3", isCollapsed && "px-2")}>
                        {menu.map((item) =>
                            item.tipo === "enlace" ? (
                                <EnlaceLateral
                                    key={item.href}
                                    item={item}
                                    activo={esRutaActiva(pathname, item.href)}
                                    colapsado={isCollapsed}
                                />
                            ) : (
                                <div key={item.label} role="group" aria-label={item.label} className="space-y-1">
                                    {!isCollapsed && (
                                        <p className="flex items-center gap-3 px-3 pt-3 text-xs font-semibold uppercase text-muted-foreground">
                                            <item.icon className="h-4 w-4 shrink-0" />
                                            {item.label}
                                        </p>
                                    )}
                                    {item.items.map((subItem) => (
                                        <EnlaceLateral
                                            key={subItem.href}
                                            item={subItem}
                                            activo={esRutaActiva(pathname, subItem.href)}
                                            colapsado={isCollapsed}
                                            sangria
                                        />
                                    ))}
                                </div>
                            )
                        )}
                    </nav>

                    <div className={cn("mt-auto border-t p-3", isCollapsed && "px-2")}>
                        <div>
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={toggleCollapsed}
                                aria-label={isCollapsed ? "Expandir barra lateral" : "Contraer barra lateral"}
                                title={isCollapsed ? "Expandir barra lateral" : "Contraer barra lateral"}
                                className={cn(
                                    "border-border bg-background text-foreground hover:bg-accent",
                                    isCollapsed ? "h-9 w-full px-0" : "flex-1"
                                )}
                            >
                                {isCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
                                {!isCollapsed && <span>Contraer</span>}
                            </Button>
                        </div>
                    </div>
                </div>
            </aside>

            <div className={cn("transition-[padding] duration-200", isCollapsed ? "lg:pl-20" : "lg:pl-72")}>
                <header className="sticky top-0 z-10 border-b bg-background/90 px-4 py-3 backdrop-blur lg:px-8">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                            <p className="text-xs uppercase text-primary">Gestion de demanda APS</p>
                            <p className="text-sm font-medium text-foreground">Inventario clinico y bodegas</p>
                        </div>
                        <div className="flex items-center gap-2">
                            <BotonNotificacionesPrestamos initialData={notificaciones} />
                            <UserProfileMenu profile={profile} />
                        </div>
                        <nav className="order-3 flex w-full gap-2 overflow-x-auto lg:hidden" aria-label="Navegación rápida">
                            {enlacesMoviles.map((item) => (
                                <Link
                                    key={item.href}
                                    href={item.href}
                                    className="shrink-0 rounded-md border bg-card px-2 py-1 text-xs text-primary"
                                >
                                    {item.label}
                                </Link>
                            ))}
                        </nav>
                    </div>
                </header>
                <main className="mx-auto max-w-7xl px-4 py-6 lg:px-8">{children}</main>
            </div>
                </div>
            )}
        </>
    );
}

function EnlaceLateral({
    item,
    activo,
    colapsado,
    sangria = false
}: {
    item: EnlaceMenu;
    activo: boolean;
    colapsado: boolean;
    sangria?: boolean;
}): React.ReactElement {
    return (
        <Link
            href={item.href}
            title={colapsado ? item.label : undefined}
            aria-label={item.label}
            aria-current={activo ? "page" : undefined}
            className={cn(
                "flex h-10 items-center rounded-md text-sm font-medium transition-colors",
                colapsado ? "justify-center px-2" : "gap-3 px-3",
                sangria && !colapsado && "pl-9",
                activo
                    ? "bg-teal-600 text-white shadow-sm shadow-teal-900/10"
                    : "text-muted-foreground hover:bg-accent hover:text-accent-foreground"
            )}
        >
            <item.icon className="h-4 w-4 shrink-0" />
            {!colapsado && <span className="truncate">{item.label}</span>}
        </Link>
    );
}
