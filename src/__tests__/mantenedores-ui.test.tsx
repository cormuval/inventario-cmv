import React from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/modules/auth/actions/auth.action", () => ({
    cerrarSesion: vi.fn()
}));

// config
import nextConfig from "../../next.config";

// components
import { AppSidebarShell } from "@/shared/components/layout/app-sidebar-shell";

describe("Estandarización de Mantenedores en Interfaz", () => {
    const mockProfile = {
        nombreCompleto: "Administrador Central",
        email: "admin@cmvalparaiso.cl",
        rol: "Administrador Central",
        rolId: "R01",
        centro: "Dirección de Salud",
        bodegas: ["Bodega Farmacia Central"],
        imagen: null
    };
    const estadoActividad = {
        sesionId: "sesion-1",
        servidorAhoraMs: Date.now(),
        ultimaActividadMs: Date.now(),
        inactividadExpiraEnMs: Date.now() + 1_800_000,
        absolutaExpiraEnMs: Date.now() + 28_800_000
    };

    it("renderiza 'Mantenedores' en la barra lateral con enlace a /mantenedores", () => {
        render(
            <AppSidebarShell profile={mockProfile} estadoActividad={estadoActividad}>
                <div>Contenido principal</div>
            </AppSidebarShell>
        );

        // Debe existir el enlace a Mantenedores
        const mantenedoresLinks = screen.getAllByRole("link", { name: /mantenedores/i });
        expect(mantenedoresLinks.length).toBeGreaterThan(0);
        expect(mantenedoresLinks[0]).toHaveAttribute("href", "/mantenedores");

        // No debe existir 'Configuraciones' en los enlaces del menú
        expect(screen.queryByRole("link", { name: /^configuraciones$/i })).toBeNull();
    });

    it("no renderiza 'Mantenedores' en la barra lateral para usuarios sin rol R01 (ej. R08 Droguería)", () => {
        render(
            <AppSidebarShell
                profile={{
                    ...mockProfile,
                    rol: "Visualizador Global Droguería",
                    rolId: "R08"
                }}
                estadoActividad={estadoActividad}
            >
                <div>Contenido principal</div>
            </AppSidebarShell>
        );

        expect(screen.queryByRole("link", { name: /mantenedores/i })).toBeNull();
    });

    it("redirige permanentemente la ruta historica /configuraciones a /mantenedores", async () => {
        const redirects = await nextConfig.redirects?.();

        expect(redirects).toContainEqual({
            source: "/configuraciones",
            destination: "/mantenedores",
            permanent: true
        });
    });
});
