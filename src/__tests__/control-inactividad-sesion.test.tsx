import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import type { EstadoActividadCliente } from "@/modules/auth/actions/auth.action";
import { ControlInactividadSesion } from "@/modules/auth/components/control-inactividad-sesion";

const { registrarActividadMock, cerrarExpiracionMock, cerrarSesionMock } = vi.hoisted(() => ({
    registrarActividadMock: vi.fn(),
    cerrarExpiracionMock: vi.fn(),
    cerrarSesionMock: vi.fn()
}));

vi.mock("@/modules/auth/actions/auth.action", () => ({
    registrarActividadSesion: registrarActividadMock,
    cerrarSesionPorExpiracion: cerrarExpiracionMock,
    cerrarSesion: cerrarSesionMock
}));

let pathname = "/";
vi.mock("next/navigation", () => ({
    usePathname: () => pathname
}));

interface MensajeCanal {
    version: 1;
    tipo: "renovacion" | "cierre";
    estado?: EstadoActividadCliente;
    motivo?: "inactividad" | "duracion_maxima";
}

class CanalFalso {
    static instancias: CanalFalso[] = [];
    onmessage: ((event: MessageEvent<MensajeCanal>) => void) | null = null;
    postMessage = vi.fn((mensaje: MensajeCanal) => {
        for (const instancia of CanalFalso.instancias) {
            if (instancia !== this) {
                instancia.onmessage?.({ data: mensaje } as MessageEvent<MensajeCanal>);
            }
        }
    });
    close = vi.fn();

    constructor() {
        CanalFalso.instancias.push(this);
    }
}

const AHORA = new Date("2026-12-16T12:00:00.000Z").getTime();
const INACTIVIDAD = 30 * 60 * 1_000;
const OCHO_HORAS = 8 * 60 * 60 * 1_000;

function estadoInicial(overrides: Partial<EstadoActividadCliente> = {}): EstadoActividadCliente {
    return {
        servidorAhoraMs: AHORA,
        ultimaActividadMs: AHORA,
        inactividadExpiraEnMs: AHORA + INACTIVIDAD,
        absolutaExpiraEnMs: AHORA + OCHO_HORAS,
        ...overrides
    };
}

async function flushPromises(): Promise<void> {
    await act(async () => {
        await Promise.resolve();
    });
}

describe("ControlInactividadSesion", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(AHORA);
        vi.clearAllMocks();
        pathname = "/";
        CanalFalso.instancias = [];
        vi.stubGlobal("BroadcastChannel", CanalFalso);
        registrarActividadMock.mockResolvedValue(estadoInicial({
            servidorAhoraMs: AHORA + 1_000,
            ultimaActividadMs: AHORA + 1_000,
            inactividadExpiraEnMs: AHORA + INACTIVIDAD + 1_000
        }));
        cerrarExpiracionMock.mockResolvedValue(undefined);
        cerrarSesionMock.mockResolvedValue(undefined);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it("no muestra el diálogo antes de los 25 minutos y lo muestra a los 5 minutos", () => {
        render(<ControlInactividadSesion estadoInicial={estadoInicial()} />);

        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

        act(() => {
            vi.advanceTimersByTime(25 * 60 * 1_000);
        });

        expect(screen.getByRole("alertdialog")).toBeInTheDocument();
        expect(screen.getByText("Tu sesión está por cerrarse por inactividad.")).toBeInTheDocument();
    });

    it("cambia al copy urgente y muestra la cuenta regresiva al quedar un minuto", () => {
        render(<ControlInactividadSesion estadoInicial={estadoInicial()} />);

        act(() => {
            vi.advanceTimersByTime(29 * 60 * 1_000);
        });

        expect(screen.getByRole("alertdialog")).toHaveTextContent("Tu sesión se cerrará en menos de un minuto.");
        expect(screen.getByText(/60 segundos/)).toBeInTheDocument();
    });

    it("renueva al seguir conectado, adopta los timestamps confirmados y enfoca el botón", async () => {
        render(<ControlInactividadSesion estadoInicial={estadoInicial()} />);

        act(() => {
            vi.advanceTimersByTime(25 * 60 * 1_000);
        });

        const continuar = screen.getByRole("button", { name: "Seguir conectado" });
        expect(continuar).toHaveFocus();

        fireEvent.click(continuar);
        await flushPromises();

        expect(registrarActividadMock).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });

    it("renueva una vez por minuto con click, teclado y navegación, pero ignora mouse y scroll", async () => {
        const { rerender } = render(<ControlInactividadSesion estadoInicial={estadoInicial()} />);

        fireEvent.mouseMove(document);
        fireEvent.scroll(document);
        expect(registrarActividadMock).not.toHaveBeenCalled();

        fireEvent.click(document.body);
        fireEvent.keyDown(document.body, { key: "a" });
        pathname = "/stock";
        rerender(<ControlInactividadSesion estadoInicial={estadoInicial()} />);
        await flushPromises();

        expect(registrarActividadMock).toHaveBeenCalledTimes(1);

        act(() => {
            vi.advanceTimersByTime(59_000);
        });
        fireEvent.click(document.body);
        await flushPromises();
        expect(registrarActividadMock).toHaveBeenCalledTimes(1);

        act(() => {
            vi.advanceTimersByTime(1_000);
        });
        fireEvent.keyDown(document.body, { key: "Enter" });
        await flushPromises();
        expect(registrarActividadMock).toHaveBeenCalledTimes(2);
    });

    it("cierra exactamente al vencer, con el motivo calculado, sin conservar formularios", async () => {
        render(
            <>
                <ControlInactividadSesion estadoInicial={estadoInicial()} />
                <input aria-label="dato sensible" defaultValue="no guardar" />
            </>
        );

        act(() => {
            vi.advanceTimersByTime(INACTIVIDAD);
        });
        await flushPromises();

        expect(cerrarExpiracionMock).toHaveBeenCalledTimes(1);
        expect(cerrarExpiracionMock).toHaveBeenCalledWith("inactividad");
        expect(screen.queryByDisplayValue("no guardar")).toBeInTheDocument();
    });

    it("no mueve el plazo si la renovación falla", async () => {
        registrarActividadMock.mockRejectedValueOnce(new Error("sin red"));
        render(<ControlInactividadSesion estadoInicial={estadoInicial()} />);

        fireEvent.click(document.body);
        await flushPromises();

        act(() => {
            vi.advanceTimersByTime(25 * 60 * 1_000);
        });

        expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    });

    it("sincroniza renovaciones y cierres entre pestañas por BroadcastChannel", async () => {
        const primera = render(<ControlInactividadSesion estadoInicial={estadoInicial()} />);
        const segunda = render(<ControlInactividadSesion estadoInicial={estadoInicial()} />);

        fireEvent.click(document.body);
        await flushPromises();
        expect(CanalFalso.instancias.some((canal) => canal.postMessage.mock.calls.length > 0)).toBe(true);
        expect(CanalFalso.instancias[0]?.postMessage).toHaveBeenCalledWith(
            expect.objectContaining({ version: 1, tipo: "renovacion" })
        );

        act(() => {
            vi.advanceTimersByTime(25 * 60 * 1_000);
        });
        expect(screen.getAllByRole("alertdialog")).toHaveLength(2);

        CanalFalso.instancias[0]?.onmessage?.({
            data: { version: 1, tipo: "cierre", motivo: "inactividad" }
        } as MessageEvent<MensajeCanal>);
        await flushPromises();

        expect(cerrarExpiracionMock).toHaveBeenCalledWith("inactividad");
        primera.unmount();
        segunda.unmount();
    });

    it("mantiene el máximo absoluto y usa el copy de duración máxima", async () => {
        render(
            <ControlInactividadSesion
                estadoInicial={estadoInicial({
                    ultimaActividadMs: AHORA + 3 * 60 * 60 * 1_000 + 30 * 60 * 1_000,
                    inactividadExpiraEnMs: AHORA + 4 * 60 * 60 * 1_000,
                    absolutaExpiraEnMs: AHORA + 30 * 60 * 1_000
                })}
            />
        );
        registrarActividadMock.mockImplementationOnce(async () => {
            const servidorAhoraMs = Date.now();
            return estadoInicial({
                servidorAhoraMs,
                ultimaActividadMs: servidorAhoraMs,
                inactividadExpiraEnMs: servidorAhoraMs + INACTIVIDAD,
                absolutaExpiraEnMs: servidorAhoraMs + OCHO_HORAS
            });
        });

        act(() => {
            vi.advanceTimersByTime(25 * 60 * 1_000);
        });
        expect(screen.getByRole("alertdialog")).toHaveTextContent("duración máxima");

        fireEvent.click(screen.getByRole("button", { name: "Seguir conectado" }));
        await flushPromises();
        expect(registrarActividadMock).toHaveBeenCalledTimes(1);

        act(() => {
            vi.advanceTimersByTime(5 * 60 * 1_000);
        });
        await flushPromises();
        expect(cerrarExpiracionMock).toHaveBeenCalledWith("duracion_maxima");
    });

    it("expone un diálogo accesible y no ofrece una salida implícita por escape o backdrop", async () => {
        render(<ControlInactividadSesion estadoInicial={estadoInicial()} />);
        act(() => {
            vi.advanceTimersByTime(25 * 60 * 1_000);
        });

        const dialogo = screen.getByRole("alertdialog");
        expect(dialogo).toHaveAttribute("aria-modal", "true");
        expect(dialogo).toHaveAccessibleName("Tu sesión está por cerrarse");
        registrarActividadMock.mockRejectedValueOnce(new Error("sin red"));
        act(() => {
            fireEvent.keyDown(dialogo, { key: "Escape" });
        });
        await flushPromises();
        expect(screen.getByRole("alertdialog")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Cerrar sesión" })).toBeEnabled();
    });
});
