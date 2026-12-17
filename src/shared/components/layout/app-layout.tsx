import { redirect } from "next/navigation";
import type * as React from "react";
import type { ReactNode } from "react";

// config
import { INACTIVIDAD_SESION_SEGUNDOS, RUTA_LOGIN } from "@/config/auth";

// components
import { AppSidebarShell, type LayoutUserProfile } from "@/shared/components/layout/app-sidebar-shell";

// lib
import { obtenerContextoSesion } from "@/shared/lib/auth";
import { prisma } from "@/shared/lib/prisma";
import { redirigirSesionInvalida } from "@/shared/lib/ruta-protegida";

// actions
import { obtenerPrestamosEnTransitoCentroAction } from "@/modules/orden-entrada/actions/notificaciones-prestamos.action";

export async function AppLayout({ children }: { children: ReactNode }): Promise<React.ReactElement> {
    const contexto = await obtenerContextoSesion();

    if (!contexto) {
        return redirigirSesionInvalida();
    }

    const user = contexto.user;
    const estadoActividad = {
        sesionId: contexto.session.id,
        servidorAhoraMs: Date.now(),
        ultimaActividadMs: contexto.session.ultimaActividad.getTime(),
        inactividadExpiraEnMs:
            contexto.session.ultimaActividad.getTime() + INACTIVIDAD_SESION_SEGUNDOS * 1_000,
        absolutaExpiraEnMs: contexto.session.expiraEn.getTime()
    };

    const [profile, notificaciones] = await Promise.all([
        obtenerLayoutUserProfile(user.id, user.imagen ?? null),
        obtenerPrestamosEnTransitoCentroAction()
    ]);

    return (
        <AppSidebarShell profile={profile} notificaciones={notificaciones} estadoActividad={estadoActividad}>
            {children}
        </AppSidebarShell>
    );
}

async function obtenerLayoutUserProfile(userId: string, imagen: string | null): Promise<LayoutUserProfile> {
    const usuario = await prisma.usuario.findUnique({
        where: { id: userId },
        select: {
            nombre: true,
            apPaterno: true,
            email: true,
            rolId: true,
            rol: { select: { descripcion: true } },
            centro: { select: { nombre: true } },
            bodega: { select: { id: true, nombre: true, centro: { select: { nombre: true } } } },
            encargos: {
                select: {
                    bodega: { select: { id: true, nombre: true } },
                    centro: { select: { nombre: true } }
                },
                orderBy: { bodega: { nombre: "asc" } }
            }
        }
    });

    if (!usuario) {
        redirect(RUTA_LOGIN);
    }

    const bodegas = new Map<string, string>();

    if (usuario.bodega) {
        bodegas.set(usuario.bodega.id, crearBodegaLabel(usuario.bodega.nombre, usuario.bodega.centro.nombre));
    }

    for (const encargo of usuario.encargos) {
        bodegas.set(encargo.bodega.id, crearBodegaLabel(encargo.bodega.nombre, encargo.centro.nombre));
    }

    return {
        nombreCompleto: [usuario.nombre, usuario.apPaterno].filter(Boolean).join(" "),
        email: usuario.email,
        rol: usuario.rol.descripcion,
        rolId: usuario.rolId,
        centro: usuario.centro.nombre,
        bodegas: [...bodegas.values()],
        imagen
    };
}

function crearBodegaLabel(nombreBodega: string, nombreCentro: string): string {
    return `${nombreBodega} (${nombreCentro})`;
}
