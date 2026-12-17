"use client";

import { Building2, ChevronDown, LogOut, ShieldCheck, Warehouse } from "lucide-react";
import type * as React from "react";
import { useTransition } from "react";

// components
import type { LayoutUserProfile } from "@/shared/components/layout/app-sidebar-shell";
import { ThemeSelector } from "@/shared/components/theme/theme-selector";
import { Avatar, AvatarFallback, AvatarImage } from "@/shared/components/ui/avatar";
import { Button } from "@/shared/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/components/ui/popover";

// utils
import { solicitarCierreSesionManual } from "@/modules/auth/utils/sincronizacion";
import { obtenerIniciales } from "@/shared/utils/iniciales";

export function UserProfileMenu({
    profile,
    sesionId
}: {
    profile: LayoutUserProfile;
    sesionId: string;
}): React.ReactElement {
    const [cerrandoSesion, iniciarCierreSesion] = useTransition();

    return (
        <Popover>
            <PopoverTrigger asChild>
                <Button
                    type="button"
                    variant="ghost"
                    className="h-10 max-w-64 gap-2 px-1.5 sm:px-2"
                    aria-label={`Abrir perfil de ${profile.nombreCompleto}`}
                >
                    <Avatar className="h-8 w-8 border border-border">
                        {profile.imagen ? <AvatarImage src={profile.imagen} alt={profile.nombreCompleto} /> : null}
                        <AvatarFallback className="bg-primary/10 text-xs font-semibold text-primary">
                            {obtenerIniciales(profile.nombreCompleto)}
                        </AvatarFallback>
                    </Avatar>
                    <span className="hidden max-w-40 truncate text-sm font-medium sm:inline">
                        {profile.nombreCompleto}
                    </span>
                    <ChevronDown className="hidden h-4 w-4 text-muted-foreground sm:block" aria-hidden="true" />
                </Button>
            </PopoverTrigger>

            <PopoverContent
                align="end"
                sideOffset={8}
                role="dialog"
                aria-label={`Perfil de ${profile.nombreCompleto}`}
                className="max-h-[var(--radix-popover-content-available-height)] w-[min(22rem,calc(100vw-2rem))] overflow-y-auto overscroll-contain p-2"
            >
                <div className="px-2 py-2">
                    <p className="truncate text-sm font-semibold">{profile.nombreCompleto}</p>
                    <p className="truncate text-xs text-muted-foreground">{profile.email}</p>
                </div>

                <div role="separator" className="my-1 h-px bg-muted" />

                <dl className="space-y-3 px-2 py-2 text-xs">
                    <ProfileDatum icon={ShieldCheck} label="Rol" value={profile.rol} />
                    <ProfileDatum icon={Building2} label="Centro" value={profile.centro} />
                    <div>
                        <dt className="mb-1 flex items-center gap-2 font-medium text-foreground">
                            <Warehouse className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                            Bodegas asignadas
                        </dt>
                        <dd className="text-muted-foreground">
                            {profile.bodegas.length > 0 ? (
                                <ul
                                    aria-label="Bodegas asignadas"
                                    tabIndex={0}
                                    className="space-y-1 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                >
                                    {profile.bodegas.map((bodega) => (
                                        <li key={bodega} className="rounded-sm bg-muted px-2 py-1.5">
                                            {bodega}
                                        </li>
                                    ))}
                                </ul>
                            ) : (
                                <span className="block rounded-sm bg-muted px-2 py-1.5">Sin bodegas asociadas</span>
                            )}
                        </dd>
                    </div>
                </dl>

                <div role="separator" className="my-1 h-px bg-muted" />

                <div className="px-2 py-2">
                    <p className="mb-1.5 text-xs font-medium">Apariencia</p>
                    <ThemeSelector />
                </div>

                <div role="separator" className="my-1 h-px bg-muted" />

                <Button
                    type="button"
                    variant="ghost"
                    disabled={cerrandoSesion}
                    className="w-full justify-start gap-2 text-destructive hover:bg-destructive/10 hover:text-red-800 focus-visible:ring-2 focus-visible:ring-ring dark:text-red-300 dark:hover:text-red-300"
                    onClick={() => {
                        iniciarCierreSesion(async () => {
                            await solicitarCierreSesionManual(sesionId);
                        });
                    }}
                >
                    <LogOut className="h-4 w-4" aria-hidden="true" />
                    {cerrandoSesion ? "Saliendo..." : "Cerrar sesión"}
                </Button>
            </PopoverContent>
        </Popover>
    );
}

function ProfileDatum({
    icon: Icon,
    label,
    value
}: {
    icon: React.ComponentType<{ className?: string }>;
    label: string;
    value: string;
}): React.ReactElement {
    return (
        <div>
            <dt className="mb-1 flex items-center gap-2 font-medium text-foreground">
                <Icon className="h-3.5 w-3.5 text-primary" />
                {label}
            </dt>
            <dd className="truncate text-muted-foreground">{value}</dd>
        </div>
    );
}
