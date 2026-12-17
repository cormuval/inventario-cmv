import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EstadoActividadCliente } from "@/modules/auth/actions/auth.action";
import { ControlInactividadSesion } from "@/modules/auth/components/control-inactividad-sesion";
import { AppSidebarShell } from "@/shared/components/layout/app-sidebar-shell";

const { cerrarSesionMock, registrarActividadMock, cerrarExpiracionMock } = vi.hoisted(() => ({
    cerrarSesionMock: vi.fn(),
    registrarActividadMock: vi.fn(),
    cerrarExpiracionMock: vi.fn()
}));

vi.mock("@/modules/auth/actions/auth.action", () => ({
    cerrarSesion: cerrarSesionMock,
    registrarActividadSesion: registrarActividadMock,
    cerrarSesionPorExpiracion: cerrarExpiracionMock
}));

vi.mock("next/navigation", () => ({
    usePathname: () => "/"
}));
vi.mock("next-themes", () => ({
    useTheme: () => ({ theme: "system", setTheme: vi.fn() })
}));

interface MensajeCanal {
    version: 1;
    tipo: "renovacion" | "cierre" | "cierre_manual";
    estado?: EstadoActividadCliente;
    motivo?: "inactividad" | "duracion_maxima";
}

class CanalFalso {
    static instancias: CanalFalso[] = [];
    readonly nombre: string;
    cerrado = false;
    onmessage: ((event: MessageEvent<MensajeCanal>) => void) | null = null;

    constructor(nombre: string) {
        this.nombre = nombre;
        CanalFalso.instancias.push(this);
    }

    postMessage = vi.fn((mensaje: MensajeCanal) => {
        for (const instancia of CanalFalso.instancias) {
            if (instancia !== this && instancia.nombre === this.nombre && !instancia.cerrado) {
                instancia.onmessage?.({ data: mensaje } as MessageEvent<MensajeCanal>);
            }
        }
    });

    close = vi.fn(() => {
        this.cerrado = true;
        this.onmessage = null;
    });
}

class CanalAsincrono extends CanalFalso {
    static override instancias: CanalAsincrono[] = [];

    constructor(nombre: string) {
        super(nombre);
        CanalAsincrono.instancias.push(this);
    }

    override postMessage = vi.fn((mensaje: MensajeCanal) => {
        for (const instancia of CanalAsincrono.instancias) {
            if (instancia !== this && instancia.nombre === this.nombre && !instancia.cerrado) {
                window.setTimeout(() => {
                    instancia.onmessage?.({ data: mensaje } as MessageEvent<MensajeCanal>);
                }, 0);
            }
        }
    });
}

const AHORA = new Date("2026-12-16T12:00:00.000Z").getTime();

function estadoActividad(): EstadoActividadCliente {
    return {
        sesionId: "sesion-1",
        servidorAhoraMs: AHORA,
        ultimaActividadMs: AHORA,
        inactividadExpiraEnMs: AHORA + 30 * 60 * 1_000,
        absolutaExpiraEnMs: AHORA + 8 * 60 * 60 * 1_000
    };
}

async function flushPromises(): Promise<void> {
    await act(async () => {
        await Promise.resolve();
    });
}

describe("logout manual coordinado", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers();
        vi.setSystemTime(AHORA);
        CanalFalso.instancias = [];
        vi.stubGlobal("BroadcastChannel", CanalFalso);
        cerrarSesionMock.mockResolvedValue(undefined);
        registrarActividadMock.mockResolvedValue(estadoActividad());
        cerrarExpiracionMock.mockResolvedValue(undefined);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it("el cierre desde el menú de perfil no duplica el cierre local", async () => {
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
                estadoActividad={estadoActividad()}
            >
                <div>Contenido</div>
            </AppSidebarShell>
        );

        fireEvent.click(screen.getByRole("button", { name: "Abrir perfil de Encargado Centro" }));
        fireEvent.click(screen.getByRole("button", { name: "Cerrar sesión" }));
        await flushPromises();

        expect(cerrarSesionMock).toHaveBeenCalledTimes(1);
        expect(cerrarExpiracionMock).not.toHaveBeenCalled();
        const cierresManuales = CanalFalso.instancias.flatMap((canal) =>
            canal.postMessage.mock.calls.filter(([mensaje]) => mensaje.tipo === "cierre_manual")
        );
        expect(cierresManuales).toHaveLength(1);
    });

    it("no reintenta el cierre local cuando el mensaje propio llega después de un rechazo", async () => {
        vi.stubGlobal("BroadcastChannel", CanalAsincrono);
        CanalAsincrono.instancias = [];
        cerrarSesionMock.mockRejectedValueOnce(new Error("sin red"));

        render(<ControlInactividadSesion estadoInicial={estadoActividad()} />);
        act(() => {
            vi.advanceTimersByTime(25 * 60 * 1_000);
        });

        fireEvent.click(screen.getByRole("button", { name: "Cerrar sesión" }));
        await flushPromises();
        expect(cerrarSesionMock).toHaveBeenCalledTimes(1);

        act(() => {
            vi.runOnlyPendingTimers();
        });
        await flushPromises();

        expect(cerrarSesionMock).toHaveBeenCalledTimes(1);
        expect(cerrarExpiracionMock).not.toHaveBeenCalled();
    });

    it("permite que una pestaña receptora cierre una vez con entrega asíncrona", async () => {
        vi.stubGlobal("BroadcastChannel", CanalAsincrono);
        CanalAsincrono.instancias = [];

        render(
            <>
                <ControlInactividadSesion estadoInicial={estadoActividad()} />
                <ControlInactividadSesion estadoInicial={estadoActividad()} />
            </>
        );
        act(() => {
            vi.advanceTimersByTime(25 * 60 * 1_000);
        });

        fireEvent.click(screen.getAllByRole("button", { name: "Cerrar sesión" })[0]);
        await flushPromises();
        act(() => {
            vi.runOnlyPendingTimers();
        });
        await flushPromises();

        expect(cerrarSesionMock).toHaveBeenCalledTimes(2);
        expect(cerrarExpiracionMock).not.toHaveBeenCalled();
    });
});
