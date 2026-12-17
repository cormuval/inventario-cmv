import { render, screen } from "@testing-library/react";
import type * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { AppSidebarShell } from "@/shared/components/layout/app-sidebar-shell";

vi.mock("next/navigation", () => ({
    usePathname: () => "/auditoria"
}));

vi.mock("@/modules/auth/actions/auth.action", () => ({
    cerrarSesion: vi.fn()
}));

const estadoActividad = {
    sesionId: "sesion-1",
    servidorAhoraMs: Date.now(),
    ultimaActividadMs: Date.now(),
    inactividadExpiraEnMs: Date.now() + 1_800_000,
    absolutaExpiraEnMs: Date.now() + 28_800_000
};

describe("Acceso en Barra Lateral a Auditoría", () => {
    it("muestra el enlace a Auditoría únicamente para usuarios con rol R01", () => {
        const { rerender } = render(
            <AppSidebarShell
                profile={{
                    nombreCompleto: "Admin Central",
                    email: "admin@cmvalparaiso.cl",
                    rol: "Administrador",
                    rolId: "R01",
                    centro: "CESFAM Centro",
                    bodegas: ["Bodega 1"],
                    imagen: null
                }}
                estadoActividad={estadoActividad}
            >
                <div>Contenido</div>
            </AppSidebarShell>
        );

        expect(screen.getByText("Auditoría")).toBeInTheDocument();

        // Para rol no administrador (ej: R07)
        rerender(
            <AppSidebarShell
                profile={{
                    nombreCompleto: "Operador Bodega",
                    email: "operador@cmvalparaiso.cl",
                    rol: "Operador Salida",
                    rolId: "R07",
                    centro: "CESFAM Centro",
                    bodegas: ["Bodega 1"],
                    imagen: null
                }}
                estadoActividad={estadoActividad}
            >
                <div>Contenido</div>
            </AppSidebarShell>
        );

        expect(screen.queryByText("Auditoría")).not.toBeInTheDocument();
    });
});
