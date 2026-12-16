import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppLayout } from "@/shared/components/layout/app-layout";
import type { EstadoActividadCliente } from "@/modules/auth/actions/auth.action";

const { contextoMock, notificacionesMock, usuarioMock, controlMountMock } = vi.hoisted(() => ({
    contextoMock: vi.fn(),
    notificacionesMock: vi.fn(),
    usuarioMock: vi.fn(),
    controlMountMock: vi.fn()
}));

vi.mock("@/shared/lib/auth", () => ({ obtenerContextoSesion: contextoMock }));
vi.mock("@/modules/orden-entrada/actions/notificaciones-prestamos.action", () => ({
    obtenerPrestamosEnTransitoCentroAction: notificacionesMock
}));
vi.mock("@/shared/lib/prisma", () => ({
    prisma: { usuario: { findUnique: usuarioMock } }
}));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), usePathname: () => "/" }));
vi.mock("@/modules/auth/actions/auth.action", () => ({ cerrarSesion: vi.fn() }));
vi.mock("@/modules/auth/components/control-inactividad-sesion", () => ({
    ControlInactividadSesion: ({ estadoInicial }: { estadoInicial: EstadoActividadCliente }) => {
        controlMountMock(estadoInicial);
        return null;
    }
}));

const AHORA = new Date("2026-12-16T12:00:00.000Z");

describe("AppLayout y el controlador de inactividad", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(AHORA);
        vi.clearAllMocks();
        contextoMock.mockResolvedValue({
            user: { id: "usuario-1" },
            session: {
                ultimaActividad: new Date("2026-12-16T11:35:00.000Z"),
                expiraEn: new Date("2026-12-16T20:00:00.000Z")
            }
        });
        usuarioMock.mockResolvedValue({
            nombre: "Ana",
            apPaterno: "Pérez",
            email: "ana@cmvalparaiso.cl",
            rolId: "R01",
            rol: { descripcion: "Administrador" },
            centro: { nombre: "Centro" },
            bodega: null,
            encargos: []
        });
        notificacionesMock.mockResolvedValue({ total: 0, ordenes: [] });
    });

    it("deriva el estado confirmado y siempre lo entrega al shell protegido", async () => {
        const layout = await AppLayout({ children: null });
        const props = layout.props as { estadoActividad: EstadoActividadCliente };

        expect(props.estadoActividad).toEqual({
            servidorAhoraMs: AHORA.getTime(),
            ultimaActividadMs: new Date("2026-12-16T11:35:00.000Z").getTime(),
            inactividadExpiraEnMs: new Date("2026-12-16T12:05:00.000Z").getTime(),
            absolutaExpiraEnMs: new Date("2026-12-16T20:00:00.000Z").getTime()
        });

        render(layout);
        expect(controlMountMock).toHaveBeenCalledWith(props.estadoActividad);
    });
});
