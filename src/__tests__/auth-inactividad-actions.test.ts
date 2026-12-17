import { beforeEach, describe, expect, it, vi } from "vitest";

const { authMock, signOutMock, contextMock, revokeMock, readSessionMock, revokeExpiredMock } = vi.hoisted(() => ({
    authMock: vi.fn(),
    signOutMock: vi.fn(),
    contextMock: vi.fn(),
    revokeMock: vi.fn(),
    readSessionMock: vi.fn(),
    revokeExpiredMock: vi.fn()
}));

vi.mock("@/auth", () => ({ auth: authMock, signOut: signOutMock }));
vi.mock("@/shared/lib/auth", () => ({ obtenerContextoSesion: contextMock }));
vi.mock("@/modules/auth/lib/sesion-persistente", () => ({
    revocarSesionPersistente: revokeMock,
    obtenerSesionPersistente: readSessionMock,
    revocarSesionPersistenteSiExpirada: revokeExpiredMock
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
        readSessionMock.mockResolvedValue({
            id: "sesion-1",
            usuarioId: "usuario-1",
            ultimaActividad: ULTIMA_ACTIVIDAD,
            expiraEn: EXPIRACION_ABSOLUTA,
            revocadaEn: null,
            claveCierre: null
        });
        revokeExpiredMock.mockResolvedValue(true);
        signOutMock.mockResolvedValue(undefined);
    });

    it("serializa el estado persistente con los cuatro timestamps del servidor", async () => {
        await expect(registrarActividadSesion("sesion-1")).resolves.toEqual({
            sesionId: "sesion-1",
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

    it("devuelve el estado fresco y cancela el cierre si otra pestaña renovó la sesión", async () => {
        await expect(cerrarSesionPorExpiracion("inactividad")).resolves.toEqual({
            estado: "activa",
            estadoActividad: {
                sesionId: "sesion-1",
                servidorAhoraMs: new Date("2026-12-16T12:05:00.000Z").getTime(),
                ultimaActividadMs: ULTIMA_ACTIVIDAD.getTime(),
                inactividadExpiraEnMs: new Date("2026-12-16T12:30:00.000Z").getTime(),
                absolutaExpiraEnMs: EXPIRACION_ABSOLUTA.getTime()
            }
        });

        expect(revokeExpiredMock).not.toHaveBeenCalled();
        expect(signOutMock).not.toHaveBeenCalled();
    });

    it("deriva duración máxima en servidor y revoca solo después de confirmar el vencimiento", async () => {
        readSessionMock.mockResolvedValueOnce({
            id: "sesion-1",
            usuarioId: "usuario-1",
            ultimaActividad: ULTIMA_ACTIVIDAD,
            expiraEn: new Date("2026-12-16T12:04:59.000Z"),
            revocadaEn: null,
            claveCierre: null
        });

        await expect(cerrarSesionPorExpiracion("inactividad")).resolves.toEqual({
            estado: "cerrada",
            motivo: "duracion_maxima",
            revocacion: "propia"
        });

        expect(revokeExpiredMock).toHaveBeenCalledWith(
            "sesion-1",
            "usuario-1",
            expect.any(Date),
            "duracion_maxima"
        );
        expect(signOutMock).toHaveBeenCalledWith({
            redirect: false
        });
    });

    it("limpia la cookie aunque falle la auditoría de la revocación automática", async () => {
        readSessionMock.mockResolvedValueOnce({
            id: "sesion-1",
            usuarioId: "usuario-1",
            ultimaActividad: ULTIMA_ACTIVIDAD,
            expiraEn: new Date("2026-12-16T12:04:59.000Z"),
            revocadaEn: null,
            claveCierre: null
        });
        revokeExpiredMock.mockRejectedValueOnce(new Error("falló auditoría"));

        await expect(cerrarSesionPorExpiracion("inactividad")).rejects.toThrow("falló auditoría");
        expect(signOutMock).toHaveBeenCalledWith({ redirect: false });
    });

    it("confirma y revoca exactamente al máximo absoluto sin navegar desde la acción", async () => {
        vi.spyOn(Date, "now").mockReturnValue(EXPIRACION_ABSOLUTA.getTime());
        readSessionMock.mockResolvedValueOnce({
            id: "sesion-1",
            usuarioId: "usuario-1",
            ultimaActividad: ULTIMA_ACTIVIDAD,
            expiraEn: EXPIRACION_ABSOLUTA,
            revocadaEn: null,
            motivoRevocacion: null,
            claveCierre: null
        });
        revokeExpiredMock.mockResolvedValueOnce(true);

        await expect(cerrarSesionPorExpiracion("inactividad")).resolves.toEqual({
            estado: "cerrada",
            motivo: "duracion_maxima",
            revocacion: "propia"
        });

        expect(revokeExpiredMock).toHaveBeenCalledWith(
            "sesion-1",
            "usuario-1",
            expect.any(Date),
            "duracion_maxima"
        );
        expect(signOutMock).toHaveBeenCalledWith({ redirect: false });
    });

    it("recupera el motivo de expiración confirmado aunque otra pestaña ya revocó la sesión", async () => {
        readSessionMock.mockResolvedValueOnce({
            id: "sesion-1",
            usuarioId: "usuario-1",
            ultimaActividad: ULTIMA_ACTIVIDAD,
            expiraEn: EXPIRACION_ABSOLUTA,
            revocadaEn: new Date("2026-12-16T12:06:00.000Z"),
            motivoRevocacion: "duracion_maxima",
            claveCierre: null
        });

        await expect(cerrarSesionPorExpiracion("inactividad")).resolves.toEqual({
            estado: "cerrada",
            motivo: "duracion_maxima",
            revocacion: "previa"
        });
        expect(signOutMock).toHaveBeenCalledWith({ redirect: false });
    });

    it("recupera la propiedad en un retry cuando la primera respuesta se pierde después de revocar", async () => {
        readSessionMock
            .mockResolvedValueOnce({
                id: "sesion-1",
                usuarioId: "usuario-1",
                ultimaActividad: ULTIMA_ACTIVIDAD,
                expiraEn: new Date("2026-12-16T12:04:59.000Z"),
                revocadaEn: null,
                motivoRevocacion: null,
                claveCierre: null
            })
            .mockResolvedValueOnce({
                id: "sesion-1",
                usuarioId: "usuario-1",
                ultimaActividad: ULTIMA_ACTIVIDAD,
                expiraEn: new Date("2026-12-16T12:04:59.000Z"),
                revocadaEn: new Date("2026-12-16T12:05:00.000Z"),
                motivoRevocacion: "duracion_maxima",
                claveCierre: "cierre-ganador"
            });
        revokeExpiredMock.mockResolvedValueOnce(true);
        signOutMock
            .mockRejectedValueOnce(new Error("respuesta perdida"))
            .mockResolvedValueOnce(undefined);

        await expect(
            cerrarSesionPorExpiracion("inactividad", "cierre-ganador")
        ).rejects.toThrow("respuesta perdida");
        expect(revokeExpiredMock).toHaveBeenCalledWith(
            "sesion-1",
            "usuario-1",
            expect.any(Date),
            "duracion_maxima",
            "cierre-ganador"
        );

        await expect(
            cerrarSesionPorExpiracion("inactividad", "cierre-ganador")
        ).resolves.toEqual({
            estado: "cerrada",
            motivo: "duracion_maxima",
            revocacion: "propia"
        });
    });

    it("clasifica como previa una expiración ganada por otra clave", async () => {
        readSessionMock.mockResolvedValueOnce({
            id: "sesion-1",
            usuarioId: "usuario-1",
            ultimaActividad: ULTIMA_ACTIVIDAD,
            expiraEn: EXPIRACION_ABSOLUTA,
            revocadaEn: new Date("2026-12-16T12:06:00.000Z"),
            motivoRevocacion: "duracion_maxima",
            claveCierre: "otra-pestaña"
        });

        await expect(
            cerrarSesionPorExpiracion("inactividad", "cierre-distinto")
        ).resolves.toEqual({
            estado: "cerrada",
            motivo: "duracion_maxima",
            revocacion: "previa"
        });
    });

    it("mantiene una revocación manual como sesión inválida sin motivo de expiración", async () => {
        readSessionMock.mockResolvedValueOnce({
            id: "sesion-1",
            usuarioId: "usuario-1",
            ultimaActividad: ULTIMA_ACTIVIDAD,
            expiraEn: EXPIRACION_ABSOLUTA,
            revocadaEn: new Date("2026-12-16T12:06:00.000Z"),
            motivoRevocacion: null,
            claveCierre: null
        });

        await expect(cerrarSesionPorExpiracion("inactividad")).resolves.toEqual({
            estado: "invalida"
        });
        expect(signOutMock).toHaveBeenCalledWith({ redirect: false });
    });

    it("revoca una sesión inactiva aunque el cliente haya enviado el motivo equivocado", async () => {
        readSessionMock.mockResolvedValueOnce({
            id: "sesion-1",
            usuarioId: "usuario-1",
            ultimaActividad: new Date("2026-12-16T11:34:59.000Z"),
            expiraEn: EXPIRACION_ABSOLUTA,
            revocadaEn: null,
            claveCierre: null
        });

        await expect(cerrarSesionPorExpiracion("duracion_maxima")).resolves.toEqual({
            estado: "cerrada",
            motivo: "inactividad",
            revocacion: "propia"
        });

        expect(signOutMock).toHaveBeenCalledWith({
            redirect: false
        });
    });

    it("usa la identidad JWT al cerrar una sesión ya vencida", async () => {
        readSessionMock.mockResolvedValueOnce({
            id: "sesion-1",
            usuarioId: "usuario-1",
            ultimaActividad: new Date("2026-12-16T11:34:59.000Z"),
            expiraEn: EXPIRACION_ABSOLUTA,
            revocadaEn: null,
            claveCierre: null
        });
        const orden: string[] = [];
        revokeExpiredMock.mockImplementation(async () => {
            orden.push("revocar");
            return true;
        });
        signOutMock.mockImplementation(async () => {
            orden.push("signOut");
        });

        await cerrarSesionPorExpiracion("inactividad");

        expect(contextMock).not.toHaveBeenCalled();
        expect(revokeExpiredMock).toHaveBeenCalledWith(
            "sesion-1",
            "usuario-1",
            expect.any(Date),
            "inactividad"
        );
        expect(signOutMock).toHaveBeenCalledWith({
            redirect: false
        });
        expect(orden).toEqual(["revocar", "signOut"]);
    });

    it("devuelve obsoleto y no cierra cookie si el cierre manual pertenece a otra sesión", async () => {
        authMock.mockResolvedValueOnce({
            user: { id: "usuario-1" },
            sesionId: "sesion-B"
        });

        await expect(cerrarSesion("sesion-A")).resolves.toEqual({ estado: "obsoleta" });

        expect(revokeMock).not.toHaveBeenCalled();
        expect(signOutMock).not.toHaveBeenCalled();
    });

    it("acepta la identidad limitada solo para completar el cierre y no consulta el contexto de negocio", async () => {
        authMock.mockResolvedValueOnce({
            user: { id: "usuario-1" },
            sesionId: "sesion-1",
            cierrePendiente: true
        });
        readSessionMock.mockResolvedValueOnce({
            id: "sesion-1",
            usuarioId: "usuario-1",
            ultimaActividad: new Date("2026-12-16T11:34:59.000Z"),
            expiraEn: EXPIRACION_ABSOLUTA,
            revocadaEn: null,
            motivoRevocacion: null,
            claveCierre: null
        });

        await expect(cerrarSesionPorExpiracion("inactividad")).resolves.toEqual({
            estado: "cerrada",
            motivo: "inactividad",
            revocacion: "propia"
        });

        expect(contextMock).not.toHaveBeenCalled();
        expect(signOutMock).toHaveBeenCalledWith({ redirect: false });
    });

    it("devuelve obsoleto y no revoca ni limpia cookie si cambió la sesión autenticada", async () => {
        authMock.mockResolvedValueOnce({
            user: { id: "usuario-1" },
            sesionId: "sesion-B"
        });
        readSessionMock.mockResolvedValueOnce({
            id: "sesion-B",
            usuarioId: "usuario-1",
            ultimaActividad: new Date("2026-12-16T11:34:59.000Z"),
            expiraEn: EXPIRACION_ABSOLUTA,
            revocadaEn: null,
            motivoRevocacion: null,
            claveCierre: null
        });

        await expect(
            cerrarSesionPorExpiracion("inactividad", undefined, "sesion-A")
        ).resolves.toEqual({ estado: "obsoleta" });

        expect(revokeExpiredMock).not.toHaveBeenCalled();
        expect(signOutMock).not.toHaveBeenCalled();
    });

    it("ejecuta signOut aunque la revocación de la sesión falle", async () => {
        revokeMock.mockRejectedValueOnce(new Error("base de datos no disponible"));

        await expect(cerrarSesion()).rejects.toThrow("base de datos no disponible");

        expect(signOutMock).toHaveBeenCalledWith({ redirectTo: "/auth/login" });
    });

    it("usa un código distinto para duración máxima aunque la inactividad también venció", async () => {
        readSessionMock.mockResolvedValueOnce({
            id: "sesion-1",
            usuarioId: "usuario-1",
            ultimaActividad: ULTIMA_ACTIVIDAD,
            expiraEn: new Date("2026-12-16T12:04:59.000Z"),
            revocadaEn: null,
            claveCierre: null
        });

        await cerrarSesionPorExpiracion("duracion_maxima");

        expect(signOutMock).toHaveBeenCalledWith({
            redirect: false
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
