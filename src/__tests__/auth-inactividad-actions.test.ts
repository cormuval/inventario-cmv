import { beforeEach, describe, expect, it, vi } from "vitest";

const { authMock, signOutMock, contextMock, revokeMock } = vi.hoisted(() => ({
    authMock: vi.fn(),
    signOutMock: vi.fn(),
    contextMock: vi.fn(),
    revokeMock: vi.fn()
}));

vi.mock("@/auth", () => ({ auth: authMock, signOut: signOutMock }));
vi.mock("@/shared/lib/auth", () => ({ obtenerContextoSesion: contextMock }));
vi.mock("@/modules/auth/lib/sesion-persistente", () => ({
    revocarSesionPersistente: revokeMock
}));

import {
    cerrarSesion,
    cerrarSesionPorExpiracion,
    registrarActividadSesion
} from "@/modules/auth/actions/auth.action";

const ULTIMA_ACTIVIDAD = new Date("2026-12-16T12:00:00.000Z");
const EXPIRACION_ABSOLUTA = new Date("2026-12-16T20:00:00.000Z");

describe("acciones de inactividad de sesión", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(Date, "now").mockReturnValue(new Date("2026-12-16T12:05:00.000Z").getTime());
        contextMock.mockResolvedValue({
            user: { id: "usuario-1" },
            session: {
                id: "sesion-1",
                usuarioId: "usuario-1",
                ultimaActividad: ULTIMA_ACTIVIDAD,
                expiraEn: EXPIRACION_ABSOLUTA
            }
        });
        authMock.mockResolvedValue({
            user: { id: "usuario-1" },
            sesionId: "sesion-1"
        });
        revokeMock.mockResolvedValue(undefined);
        signOutMock.mockResolvedValue(undefined);
    });

    it("serializa el estado persistente con los cuatro timestamps del servidor", async () => {
        await expect(registrarActividadSesion()).resolves.toEqual({
            servidorAhoraMs: new Date("2026-12-16T12:05:00.000Z").getTime(),
            ultimaActividadMs: ULTIMA_ACTIVIDAD.getTime(),
            inactividadExpiraEnMs: new Date("2026-12-16T12:30:00.000Z").getTime(),
            absolutaExpiraEnMs: EXPIRACION_ABSOLUTA.getTime()
        });
        expect(contextMock).toHaveBeenCalledWith({ renovar: true });
    });

    it("rechaza registrar actividad con el error estándar si no hay contexto válido", async () => {
        contextMock.mockResolvedValue(null);

        await expect(registrarActividadSesion()).rejects.toThrow(
            "Sesion no valida. Vuelve a iniciar sesion con tu cuenta institucional."
        );
    });

    it("revoca la sesión antes de cerrar voluntariamente", async () => {
        const orden: string[] = [];
        revokeMock.mockImplementation(async () => {
            orden.push("revocar");
        });
        signOutMock.mockImplementation(async () => {
            orden.push("signOut");
        });

        await cerrarSesion();

        expect(revokeMock).toHaveBeenCalledWith("sesion-1", "usuario-1");
        expect(signOutMock).toHaveBeenCalledWith({ redirectTo: "/auth/login" });
        expect(orden).toEqual(["revocar", "signOut"]);
    });

    it("revoca una sesión expirada usando la identidad JWT antes de redirigir", async () => {
        const orden: string[] = [];
        revokeMock.mockImplementation(async () => {
            orden.push("revocar");
        });
        signOutMock.mockImplementation(async () => {
            orden.push("signOut");
        });

        await cerrarSesionPorExpiracion("inactividad");

        expect(contextMock).not.toHaveBeenCalled();
        expect(revokeMock).toHaveBeenCalledWith("sesion-1", "usuario-1");
        expect(signOutMock).toHaveBeenCalledWith({
            redirectTo: "/auth/login?error=sesion_inactividad"
        });
        expect(orden).toEqual(["revocar", "signOut"]);
    });

    it("ejecuta signOut aunque la revocación de la sesión falle", async () => {
        revokeMock.mockRejectedValueOnce(new Error("base de datos no disponible"));

        await expect(cerrarSesion()).rejects.toThrow("base de datos no disponible");

        expect(signOutMock).toHaveBeenCalledWith({ redirectTo: "/auth/login" });
    });

    it("usa un código distinto para duración máxima aunque la inactividad también venció", async () => {
        await cerrarSesionPorExpiracion("duracion_maxima");

        expect(signOutMock).toHaveBeenCalledWith({
            redirectTo: "/auth/login?error=sesion_duracion_maxima"
        });
    });

    it("rechaza motivos no permitidos sin autenticar ni cerrar sesión", async () => {
        await expect(
            cerrarSesionPorExpiracion("otro" as never)
        ).rejects.toThrow("Motivo de cierre de sesión no válido.");
        expect(authMock).not.toHaveBeenCalled();
        expect(revokeMock).not.toHaveBeenCalled();
        expect(signOutMock).not.toHaveBeenCalled();
    });
});
