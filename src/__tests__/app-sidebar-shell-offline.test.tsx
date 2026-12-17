import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { cerrarExpiracionMock, registrarActividadMock } = vi.hoisted(() => ({
    cerrarExpiracionMock: vi.fn(),
    registrarActividadMock: vi.fn()
}));

vi.mock("next/navigation", () => ({
    usePathname: () => "/stock"
}));

vi.mock("next-themes", () => ({
    useTheme: () => ({ theme: "dark", setTheme: vi.fn() })
}));

vi.mock("@/modules/auth/actions/auth.action", () => ({
    cerrarSesion: vi.fn(),
    cerrarSesionPorExpiracion: cerrarExpiracionMock,
    registrarActividadSesion: registrarActividadMock
}));

vi.mock("@/modules/auth/components/control-inactividad-sesion", () => ({
    ControlInactividadSesion: () => null
}));

import { AppSidebarShell } from "@/shared/components/layout/app-sidebar-shell";

const AHORA = new Date("2026-12-16T12:00:00.000Z").getTime();

describe("AppSidebarShell offline", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(AHORA);
        vi.clearAllMocks();
        vi.stubGlobal("BroadcastChannel", undefined);
        cerrarExpiracionMock.mockRejectedValue(new Error("sin red"));
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it("no monta contenido protegido en el primer render cuando la sesión ya venció", () => {
        render(
            <AppSidebarShell
                profile={{
                    nombreCompleto: "Encargado Centro",
                    email: "encargado@cmvalparaiso.cl",
                    rol: "Encargado Centro",
                    rolId: "R02",
                    centro: "CESFAM Barón",
                    bodegas: [],
                    imagen: null
                }}
                estadoActividad={{
                    sesionId: "sesion-1",
                    servidorAhoraMs: AHORA,
                    ultimaActividadMs: AHORA - 31 * 60 * 1_000,
                    inactividadExpiraEnMs: AHORA - 1_000,
                    absolutaExpiraEnMs: AHORA + 8 * 60 * 60 * 1_000
                }}
            >
                <div data-testid="contenido-protegido">Información confidencial</div>
            </AppSidebarShell>
        );

        expect(screen.queryByTestId("contenido-protegido")).not.toBeInTheDocument();
    });
});
