import { beforeEach, describe, expect, it, vi } from "vitest";

const { contextoMock, motivoMock, redirectMock } = vi.hoisted(() => ({
    contextoMock: vi.fn(),
    motivoMock: vi.fn(),
    redirectMock: vi.fn()
}));

vi.mock("@/shared/lib/auth", () => ({
    obtenerContextoSesion: contextoMock,
    obtenerMotivoCierreSesion: motivoMock
}));
vi.mock("next/navigation", () => ({ redirect: redirectMock }));

import { requireRouteSessionUser } from "@/shared/lib/ruta-protegida";

describe("guard de rutas protegidas", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        contextoMock.mockResolvedValue({
            user: { id: "usuario-1", rol: "R01" },
            session: {}
        });
        motivoMock.mockResolvedValue(null);
    });

    it("entrega el usuario vigente sin redirigir", async () => {
        await expect(requireRouteSessionUser()).resolves.toEqual({ id: "usuario-1", rol: "R01" });
        expect(redirectMock).not.toHaveBeenCalled();
    });

    it("redirige una ruta cuando el JWT conserva la cookie pero la sesión persistente venció por inactividad", async () => {
        contextoMock.mockResolvedValue(null);
        motivoMock.mockResolvedValue("sesion_inactividad");

        await requireRouteSessionUser();

        expect(redirectMock).toHaveBeenCalledWith("/auth/login?error=sesion_inactividad");
    });

    it("redirige con un código seguro para un token legado o una sesión sin clasificación de cierre", async () => {
        contextoMock.mockResolvedValue(null);

        await requireRouteSessionUser();

        expect(redirectMock).toHaveBeenCalledWith("/auth/login?error=sesion_invalida");
    });
});
