"use client";

import { Building2, ChevronDown, LogOut, ShieldCheck, Warehouse } from "lucide-react";
import type * as React from "react";
import { useTransition } from "react";

// actions
import { cerrarSesion } from "@/modules/auth/actions/auth.action";

// components
import type { LayoutUserProfile } from "@/shared/components/layout/app-sidebar-shell";
import { ThemeSelector } from "@/shared/components/theme/theme-selector";
import { Avatar, AvatarFallback, AvatarImage } from "@/shared/components/ui/avatar";
import { Button } from "@/shared/components/ui/button";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger
} from "@/shared/components/ui/dropdown-menu";

// utils
import { obtenerIniciales } from "@/shared/utils/iniciales";

export function UserProfileMenu({ profile }: { profile: LayoutUserProfile }): React.ReactElement {
    const [cerrandoSesion, iniciarCierreSesion] = useTransition();

    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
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
            </DropdownMenuTrigger>

            <DropdownMenuContent align="end" className="w-[min(22rem,calc(100vw-2rem))] p-2">
                <div className="px-2 py-2">
                    <p className="truncate text-sm font-semibold">{profile.nombreCompleto}</p>
                    <p className="truncate text-xs text-muted-foreground">{profile.email}</p>
                </div>

                <DropdownMenuSeparator />

                <dl className="space-y-3 px-2 py-2 text-xs">
                    <ProfileDatum icon={ShieldCheck} label="Rol" value={profile.rol} />
                    <ProfileDatum icon={Building2} label="Centro" value={profile.centro} />
                    <div>
                        <dt className="mb-1 flex items-center gap-2 font-medium text-foreground">
                            <Warehouse className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                            Bodegas asignadas
                        </dt>
                        <dd className="max-h-32 space-y-1 overflow-y-auto text-muted-foreground">
                            {profile.bodegas.length > 0 ? (
                                profile.bodegas.map((bodega) => (
                                    <span key={bodega} className="block rounded-sm bg-muted px-2 py-1.5">
                                        {bodega}
                                    </span>
                                ))
                            ) : (
                                <span className="block rounded-sm bg-muted px-2 py-1.5">Sin bodegas asociadas</span>
                            )}
                        </dd>
                    </div>
                </dl>

                <DropdownMenuSeparator />

                <div className="px-2 py-2">
                    <p className="mb-1.5 text-xs font-medium">Apariencia</p>
                    <ThemeSelector dentroDeMenu />
                </div>

                <DropdownMenuSeparator />

                <DropdownMenuItem
                    disabled={cerrandoSesion}
                    className="m-1 gap-2 text-destructive focus:text-destructive"
                    onSelect={(event) => {
                        event.preventDefault();
                        iniciarCierreSesion(async () => {
                            await cerrarSesion();
                        });
                    }}
                >
                    <LogOut className="h-4 w-4" aria-hidden="true" />
                    {cerrandoSesion ? "Saliendo..." : "Cerrar sesión"}
                </DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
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
