import { act, createEvent, fireEvent, render, screen } from "@testing-library/react";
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
    sesionId: string;
    tipo: "renovacion" | "cierre" | "cierre_manual";
    estado?: EstadoActividadCliente;
    motivo?: "inactividad" | "duracion_maxima";
}

class CanalFalso {
    static instancias: CanalFalso[] = [];
    readonly nombre: string;
    cerrado = false;
    onmessage: ((event: MessageEvent<MensajeCanal>) => void) | null = null;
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

    constructor(nombre: string) {
        this.nombre = nombre;
        CanalFalso.instancias.push(this);
    }
}

class CanalFallaDespuesDelMontaje extends CanalFalso {
    override postMessage = vi.fn(() => {
        throw new Error("canal cerrado después del montaje");
    });
}

const AHORA = new Date("2026-12-16T12:00:00.000Z").getTime();
const INACTIVIDAD = 30 * 60 * 1_000;
const OCHO_HORAS = 8 * 60 * 60 * 1_000;
const ubicacionOriginal = Object.getOwnPropertyDescriptor(window, "location");
let asignarUbicacion: ReturnType<typeof vi.fn>;

function estadoInicial(overrides: Partial<EstadoActividadCliente> = {}): EstadoActividadCliente {
    return {
        sesionId: "sesion-A",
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
        asignarUbicacion = vi.fn();
        Object.defineProperty(window, "location", {
            configurable: true,
            value: { ...window.location, assign: asignarUbicacion }
        });
        vi.stubGlobal("BroadcastChannel", CanalFalso);
        registrarActividadMock.mockResolvedValue(estadoInicial({
            servidorAhoraMs: AHORA + 1_000,
            ultimaActividadMs: AHORA + 1_000,
            inactividadExpiraEnMs: AHORA + INACTIVIDAD + 1_000
        }));
        cerrarExpiracionMock.mockResolvedValue({
            estado: "cerrada",
            motivo: "inactividad",
            revocacion: "propia"
        });
        cerrarSesionMock.mockResolvedValue(undefined);
    });

    afterEach(() => {
        cerrarExpiracionMock.mockReset();
        if (ubicacionOriginal) {
            Object.defineProperty(window, "location", ubicacionOriginal);
        }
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

    it("adopta el nuevo vencimiento confirmado y no cierra en el vencimiento anterior", async () => {
        const nuevoVencimiento = AHORA + 60 * 60 * 1_000;
        registrarActividadMock.mockImplementationOnce(async () => ({
            sesionId: "sesion-A",
            servidorAhoraMs: Date.now(),
            ultimaActividadMs: Date.now(),
            inactividadExpiraEnMs: nuevoVencimiento,
            absolutaExpiraEnMs: AHORA + OCHO_HORAS
        }));
        render(<ControlInactividadSesion estadoInicial={estadoInicial()} />);

        fireEvent.click(document.body);
        await flushPromises();
        act(() => {
            vi.advanceTimersByTime(INACTIVIDAD);
        });
        await flushPromises();

        expect(cerrarExpiracionMock).not.toHaveBeenCalled();
        act(() => {
            vi.advanceTimersByTime(30 * 60 * 1_000);
        });
        await flushPromises();
        expect(cerrarExpiracionMock).toHaveBeenCalledWith("inactividad", expect.any(String), "sesion-A");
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
        vi.stubGlobal("BroadcastChannel", undefined);
        const setItem = vi.spyOn(Storage.prototype, "setItem");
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
        expect(cerrarExpiracionMock).toHaveBeenCalledWith("inactividad", expect.any(String), "sesion-A");
        const cargas = setItem.mock.calls
            .filter(([clave]) => clave === "inventario-aps-inactividad-v1")
            .map(([, valor]) => JSON.parse(valor));
        expect(cargas).toEqual([
            {
                version: 1,
                sesionId: "sesion-A",
                tipo: "cierre",
                motivo: "inactividad"
            }
        ]);
        expect(JSON.stringify(cargas)).not.toContain("no guardar");
    });

    it("cancela un deadline cliente obsoleto cuando el servidor devuelve actividad renovada", async () => {
        cerrarExpiracionMock.mockResolvedValueOnce({
            estado: "activa",
            estadoActividad: estadoInicial({
                servidorAhoraMs: AHORA,
                ultimaActividadMs: AHORA + 5 * 60 * 1_000,
                inactividadExpiraEnMs: AHORA + 35 * 60 * 1_000
            })
        });

        render(
            <ControlInactividadSesion
                estadoInicial={estadoInicial({ inactividadExpiraEnMs: AHORA + 1_000 })}
            />
        );

        act(() => {
            vi.advanceTimersByTime(1_000);
        });
        await flushPromises();

        expect(cerrarExpiracionMock).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

        act(() => {
            vi.advanceTimersByTime(30 * 60 * 1_000);
        });
        await flushPromises();

        expect(cerrarExpiracionMock).toHaveBeenCalledTimes(1);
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

    it("mantiene el plazo anterior si la renovación falla y cierra al vencimiento confirmado", async () => {
        registrarActividadMock.mockRejectedValueOnce(new Error("sin red"));
        render(<ControlInactividadSesion estadoInicial={estadoInicial()} />);

        fireEvent.click(document.body);
        await flushPromises();
        act(() => {
            vi.advanceTimersByTime(INACTIVIDAD);
        });
        await flushPromises();

        expect(cerrarExpiracionMock).toHaveBeenCalledWith("inactividad", expect.any(String), "sesion-A");
    });

    it("mantiene visible el cierre automático y reintenta tras un rechazo", async () => {
        cerrarExpiracionMock.mockRejectedValueOnce(new Error("sin red")).mockResolvedValueOnce(undefined);
        render(
            <ControlInactividadSesion
                estadoInicial={estadoInicial({ inactividadExpiraEnMs: AHORA + 1_000 })}
            />
        );

        act(() => {
            vi.advanceTimersByTime(1_000);
        });
        await flushPromises();
        expect(cerrarExpiracionMock).toHaveBeenCalledTimes(1);
        expect(screen.getByRole("alertdialog")).toBeInTheDocument();

        act(() => {
            vi.advanceTimersByTime(1_000);
        });
        await flushPromises();
        expect(cerrarExpiracionMock).toHaveBeenCalledTimes(2);
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });

    it("desmonta el contenido protegido al vencer sin red y reintenta el cierre al volver online", async () => {
        cerrarExpiracionMock.mockReset();
        cerrarExpiracionMock
            .mockRejectedValueOnce(new Error("sin red"))
            .mockResolvedValueOnce({
                estado: "cerrada",
                motivo: "inactividad",
                revocacion: "propia"
            });

        render(
            <ControlInactividadSesion
                estadoInicial={estadoInicial({ inactividadExpiraEnMs: AHORA + 1_000 })}
            >
                <div data-testid="contenido-protegido">Información confidencial</div>
            </ControlInactividadSesion>
        );

        act(() => {
            vi.advanceTimersByTime(1_000);
        });
        await flushPromises();

        expect(screen.queryByTestId("contenido-protegido")).not.toBeInTheDocument();
        expect(screen.getByRole("alertdialog")).toBeInTheDocument();

        act(() => {
            window.dispatchEvent(new Event("online"));
        });
        await flushPromises();

        expect(cerrarExpiracionMock).toHaveBeenCalledTimes(2);
        expect(asignarUbicacion).toHaveBeenCalledWith("/auth/login?error=sesion_inactividad");
    });

    it("difunde después de confirmar el servidor y navega solo después de difundir", async () => {
        vi.stubGlobal("BroadcastChannel", undefined);
        const orden: string[] = [];
        cerrarExpiracionMock
            .mockImplementationOnce(async () => {
                orden.push("confirmar");
                return { estado: "cerrada", motivo: "inactividad", revocacion: "propia" };
            });
        vi.spyOn(Storage.prototype, "setItem").mockImplementation((_clave, valor) => {
            const mensaje = JSON.parse(valor);
            if (mensaje.tipo === "cierre") {
                orden.push("difundir");
            }
        });
        asignarUbicacion.mockImplementation(() => orden.push("navegar"));

        render(
            <ControlInactividadSesion
                estadoInicial={estadoInicial({ inactividadExpiraEnMs: AHORA + 1_000 })}
            />
        );

        act(() => {
            vi.advanceTimersByTime(1_000);
        });
        await flushPromises();

        expect(orden).toEqual(["confirmar", "difundir", "navegar"]);
        expect(asignarUbicacion).toHaveBeenCalledWith("/auth/login?error=sesion_inactividad");
    });

    it("conserva la intención de difusión al reintentar el cierre automático", async () => {
        vi.stubGlobal("BroadcastChannel", undefined);
        cerrarExpiracionMock
            .mockRejectedValueOnce(new Error("sin red"))
            .mockResolvedValueOnce({ estado: "cerrada", motivo: "inactividad", revocacion: "propia" });
        const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => undefined);

        render(
            <ControlInactividadSesion
                estadoInicial={estadoInicial({ inactividadExpiraEnMs: AHORA + 1_000 })}
            />
        );

        act(() => {
            vi.advanceTimersByTime(1_000);
        });
        await flushPromises();
        act(() => {
            vi.advanceTimersByTime(1_000);
        });
        await flushPromises();

        expect(cerrarExpiracionMock.mock.calls[0]?.[1]).toBe(
            cerrarExpiracionMock.mock.calls[1]?.[1]
        );
        expect(cerrarExpiracionMock.mock.calls[0]?.[1]).toEqual(expect.any(String));
        const cierres = setItem.mock.calls
            .filter(([clave]) => clave === "inventario-aps-inactividad-v1")
            .map(([, valor]) => JSON.parse(valor));
        expect(cierres).toEqual([
            { version: 1, sesionId: "sesion-A", tipo: "cierre", motivo: "inactividad" }
        ]);
    });

    it("difunde una sola vez cuando dos pestañas confirman la misma expiración", async () => {
        vi.stubGlobal("BroadcastChannel", undefined);
        cerrarExpiracionMock
            .mockReset()
            .mockResolvedValueOnce({
                estado: "cerrada",
                motivo: "inactividad",
                revocacion: "propia"
            })
            .mockResolvedValueOnce({
                estado: "cerrada",
                motivo: "inactividad",
                revocacion: "previa"
            });
        const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => undefined);

        render(
            <>
                <ControlInactividadSesion
                    estadoInicial={estadoInicial({ inactividadExpiraEnMs: AHORA + 1_000 })}
                />
                <ControlInactividadSesion
                    estadoInicial={estadoInicial({ inactividadExpiraEnMs: AHORA + 1_000 })}
                />
            </>
        );

        act(() => {
            vi.advanceTimersByTime(1_000);
        });
        await flushPromises();

        expect(cerrarExpiracionMock).toHaveBeenCalledTimes(2);
        const clavesCierre = cerrarExpiracionMock.mock.calls.map(([, clave]) => clave);
        expect(clavesCierre).toEqual([expect.any(String), expect.any(String)]);
        expect(new Set(clavesCierre).size).toBe(2);
        const cierres = setItem.mock.calls.filter(
            ([clave]) => clave === "inventario-aps-inactividad-v1"
        );
        expect(cierres).toHaveLength(1);
    });

    it("no duplica el cierre automático mientras la acción está in-flight", async () => {
        let resolver: (() => void) | undefined;
        cerrarExpiracionMock.mockImplementationOnce(
            () =>
                new Promise<void>((resolve) => {
                    resolver = resolve;
                })
        );
        render(
            <ControlInactividadSesion
                estadoInicial={estadoInicial({ inactividadExpiraEnMs: AHORA + 1_000 })}
            />
        );

        act(() => {
            vi.advanceTimersByTime(1_000);
            vi.advanceTimersByTime(10_000);
        });
        expect(cerrarExpiracionMock).toHaveBeenCalledTimes(1);
        resolver?.();
        await flushPromises();
    });

    it("permite reintentar el cierre manual después de un rechazo", async () => {
        cerrarSesionMock.mockRejectedValueOnce(new Error("sin red")).mockResolvedValueOnce(undefined);
        render(
            <ControlInactividadSesion
                estadoInicial={estadoInicial()}
            />
        );
        act(() => {
            vi.advanceTimersByTime(25 * 60 * 1_000);
        });

        const cerrar = screen.getByRole("button", { name: "Cerrar sesión" });
        fireEvent.click(cerrar);
        await flushPromises();
        expect(cerrarSesionMock).toHaveBeenCalledTimes(1);
        expect(screen.getByRole("alertdialog")).toBeInTheDocument();

        fireEvent.click(screen.getByRole("button", { name: "Reintentar cierre" }));
        await flushPromises();
        expect(cerrarSesionMock).toHaveBeenCalledTimes(2);
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });

    it("sincroniza renovaciones y cierres entre pestañas por BroadcastChannel", async () => {
        const registrarListeners = vi.spyOn(document, "addEventListener").mockImplementation(() => undefined);
        const primera = render(<ControlInactividadSesion estadoInicial={estadoInicial()} />);
        const segunda = render(<ControlInactividadSesion estadoInicial={estadoInicial()} />);
        registrarListeners.mockRestore();
        const nuevoVencimiento = AHORA + 60 * 60 * 1_000;
        registrarActividadMock.mockResolvedValueOnce({
            sesionId: "sesion-A",
            servidorAhoraMs: AHORA,
            ultimaActividadMs: AHORA + 30 * 60 * 1_000,
            inactividadExpiraEnMs: nuevoVencimiento,
            absolutaExpiraEnMs: AHORA + OCHO_HORAS
        });

        act(() => {
            vi.advanceTimersByTime(25 * 60 * 1_000);
        });
        const continuar = screen.getAllByRole("button", { name: "Seguir conectado" })[0];
        act(() => {
            fireEvent.click(continuar);
        });
        await flushPromises();

        expect(registrarActividadMock).toHaveBeenCalledTimes(1);
        expect(CanalFalso.instancias[0]?.postMessage).toHaveBeenCalledWith(
            expect.objectContaining({ version: 1, tipo: "renovacion" })
        );

        act(() => {
            vi.advanceTimersByTime(INACTIVIDAD);
        });
        expect(cerrarExpiracionMock).not.toHaveBeenCalled();

        cerrarExpiracionMock
            .mockReset()
            .mockResolvedValueOnce({ estado: "cerrada", motivo: "inactividad", revocacion: "propia" })
            .mockResolvedValueOnce({ estado: "invalida" });

        act(() => {
            vi.advanceTimersByTime(30 * 60 * 1_000);
        });
        expect(screen.getAllByRole("alertdialog")).toHaveLength(2);

        act(() => {
            vi.advanceTimersByTime(5 * 60 * 1_000);
        });
        await flushPromises();
        expect(cerrarExpiracionMock).toHaveBeenCalledTimes(2);
        const cierresDifundidos = CanalFalso.instancias.flatMap((canal) =>
            canal.postMessage.mock.calls.filter(([mensaje]) => mensaje.tipo === "cierre")
        );
        expect(cierresDifundidos).toHaveLength(1);

        primera.unmount();
        segunda.unmount();
    });

    it("ignora un cierre tardío de la sesión A cuando la pestaña ya opera con la sesión B", async () => {
        render(<ControlInactividadSesion estadoInicial={estadoInicial({ sesionId: "sesion-A" })} />);
        render(<ControlInactividadSesion estadoInicial={estadoInicial({ sesionId: "sesion-B" })} />);

        act(() => {
            CanalFalso.instancias[0]?.postMessage({
                version: 1,
                sesionId: "sesion-A",
                tipo: "cierre_manual"
            });
        });
        await flushPromises();

        expect(cerrarSesionMock).not.toHaveBeenCalled();
        expect(cerrarExpiracionMock).not.toHaveBeenCalled();
        expect(asignarUbicacion).not.toHaveBeenCalled();
    });

    it("sincroniza un cierre manual sin convertirlo en un motivo de expiración", async () => {
        const primera = render(<ControlInactividadSesion estadoInicial={estadoInicial()} />);
        render(<ControlInactividadSesion estadoInicial={estadoInicial()} />);

        act(() => {
            vi.advanceTimersByTime(25 * 60 * 1_000);
        });

        const cerrar = screen.getAllByRole("button", { name: "Cerrar sesión" })[0];
        fireEvent.click(cerrar);
        await flushPromises();

        expect(cerrarSesionMock).toHaveBeenCalledTimes(2);
        expect(cerrarExpiracionMock).not.toHaveBeenCalled();
        const cierresManuales = CanalFalso.instancias.flatMap((canal) =>
            canal.postMessage.mock.calls.filter(([mensaje]) => mensaje.tipo === "cierre_manual")
        );
        expect(cierresManuales).toHaveLength(1);

        primera.unmount();
    });

    it("ignora una renovación recibida que sea más antigua que la actividad confirmada", async () => {
        render(
            <ControlInactividadSesion
                estadoInicial={estadoInicial({
                    ultimaActividadMs: AHORA + 5 * 60 * 1_000,
                    inactividadExpiraEnMs: AHORA + 35 * 60 * 1_000
                })}
            />
        );

        act(() => {
            CanalFalso.instancias[0]?.onmessage?.({
                data: {
                    version: 1,
                    sesionId: "sesion-A",
                    tipo: "renovacion",
                    estado: estadoInicial({
                        ultimaActividadMs: AHORA + 1 * 60 * 1_000,
                        inactividadExpiraEnMs: AHORA + 31 * 60 * 1_000
                    })
                }
            } as MessageEvent<MensajeCanal>);
        });

        act(() => {
            vi.advanceTimersByTime(30 * 60 * 1_000);
        });

        expect(cerrarExpiracionMock).not.toHaveBeenCalled();
        act(() => {
            vi.advanceTimersByTime(5 * 60 * 1_000);
        });
        await flushPromises();
        expect(cerrarExpiracionMock).toHaveBeenCalledWith("inactividad", expect.any(String), "sesion-A");
    });

    it("no retrocede el reloj con igual actividad y un servidor anterior", async () => {
        render(<ControlInactividadSesion estadoInicial={estadoInicial()} />);

        act(() => {
            CanalFalso.instancias[0]?.onmessage?.({
                data: {
                    version: 1,
                    sesionId: "sesion-A",
                    tipo: "renovacion",
                    estado: estadoInicial({
                        servidorAhoraMs: AHORA - 10 * 60 * 1_000,
                        ultimaActividadMs: AHORA,
                        inactividadExpiraEnMs: AHORA + INACTIVIDAD
                    })
                }
            } as MessageEvent<MensajeCanal>);
        });

        act(() => {
            vi.advanceTimersByTime(INACTIVIDAD);
        });
        await flushPromises();

        expect(cerrarExpiracionMock).toHaveBeenCalledWith("inactividad", expect.any(String), "sesion-A");
    });
    it("usa el fallback storage para recibir renovaciones sin BroadcastChannel", async () => {
        vi.stubGlobal("BroadcastChannel", undefined);
        render(<ControlInactividadSesion estadoInicial={estadoInicial()} />);
        const nuevoVencimiento = AHORA + 60 * 60 * 1_000;
        act(() => {
            window.dispatchEvent(
                new StorageEvent("storage", {
                    key: "inventario-aps-inactividad-v1",
                    newValue: JSON.stringify({
                        version: 1,
                        sesionId: "sesion-A",
                        tipo: "renovacion",
                        estado: estadoInicial({ inactividadExpiraEnMs: nuevoVencimiento })
                    })
                })
            );
        });

        act(() => {
            vi.advanceTimersByTime(INACTIVIDAD);
        });
        expect(cerrarExpiracionMock).not.toHaveBeenCalled();
    });

    it("entrega por storage una renovación cuando el canal falla después del montaje", async () => {
        vi.stubGlobal("BroadcastChannel", CanalFallaDespuesDelMontaje);
        const nuevoVencimiento = AHORA + 60 * 60 * 1_000;
        registrarActividadMock.mockResolvedValueOnce(
            estadoInicial({
                servidorAhoraMs: AHORA,
                ultimaActividadMs: AHORA + 30 * 60 * 1_000,
                inactividadExpiraEnMs: nuevoVencimiento
            })
        );
        vi.spyOn(Storage.prototype, "setItem").mockImplementation((clave, valor) => {
            window.dispatchEvent(
                new StorageEvent("storage", {
                    key: clave,
                    newValue: valor
                })
            );
        });

        render(
            <>
                <ControlInactividadSesion estadoInicial={estadoInicial()} />
                <ControlInactividadSesion estadoInicial={estadoInicial()} />
            </>
        );

        fireEvent.click(document.body);
        await flushPromises();
        act(() => {
            vi.advanceTimersByTime(30 * 60 * 1_000);
        });
        await flushPromises();

        expect(cerrarExpiracionMock).not.toHaveBeenCalled();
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
                sesionId: "sesion-A",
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
        expect(cerrarExpiracionMock).toHaveBeenCalledWith("duracion_maxima", expect.any(String), "sesion-A");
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

    it("atrapa Tab y Shift+Tab entre los dos controles del diálogo", () => {
        render(<ControlInactividadSesion estadoInicial={estadoInicial()} />);
        act(() => {
            vi.advanceTimersByTime(25 * 60 * 1_000);
        });

        const dialogo = screen.getByRole("alertdialog");
        const cerrar = screen.getByRole("button", { name: "Cerrar sesión" });
        const continuar = screen.getByRole("button", { name: "Seguir conectado" });
        continuar.focus();
        fireEvent.keyDown(dialogo, { key: "Tab" });
        expect(cerrar).toHaveFocus();
        fireEvent.keyDown(dialogo, { key: "Tab", shiftKey: true });
        expect(continuar).toHaveFocus();
    });

    it("mantiene el foco en el alertdialog cuando ambos controles están deshabilitados", async () => {
        let resolverCierre: (() => void) | undefined;
        cerrarExpiracionMock.mockImplementationOnce(
            () =>
                new Promise<void>((resolve) => {
                    resolverCierre = resolve;
                })
        );
        render(<ControlInactividadSesion estadoInicial={estadoInicial({ inactividadExpiraEnMs: AHORA + 1_000 })} />);

        act(() => {
            vi.advanceTimersByTime(1_000);
        });
        await flushPromises();

        const dialogo = screen.getByRole("alertdialog");
        const cerrar = screen.getByRole("button", { name: "Cerrando..." });
        const continuar = screen.getByRole("button", { name: "Seguir conectado" });
        expect(cerrar).toBeDisabled();
        expect(continuar).toBeDisabled();
        dialogo.focus();

        const tab = createEvent.keyDown(dialogo, { key: "Tab" });
        fireEvent(dialogo, tab);
        expect(tab.defaultPrevented).toBe(true);
        expect(dialogo).toHaveFocus();

        const shiftTab = createEvent.keyDown(dialogo, { key: "Tab", shiftKey: true });
        fireEvent(dialogo, shiftTab);
        expect(shiftTab.defaultPrevented).toBe(true);
        expect(dialogo).toHaveFocus();

        resolverCierre?.();
        await flushPromises();
    });

    it("ignora una respuesta tardía de renovación después de comenzar el cierre", async () => {
        let resolver: ((value: EstadoActividadCliente) => void) | undefined;
        let resolverCierre: (() => void) | undefined;
        registrarActividadMock.mockImplementationOnce(
            () =>
                new Promise<EstadoActividadCliente>((resolve) => {
                    resolver = resolve;
                })
        );
        cerrarExpiracionMock.mockImplementationOnce(
            () =>
                new Promise<void>((resolve) => {
                    resolverCierre = resolve;
                })
        );
        render(<ControlInactividadSesion estadoInicial={estadoInicial({ inactividadExpiraEnMs: AHORA + 1_000 })} />);
        fireEvent.click(document.body);
        await flushPromises();
        act(() => {
            vi.advanceTimersByTime(1_000);
        });
        await flushPromises();
        expect(cerrarExpiracionMock).toHaveBeenCalledTimes(1);
        expect(screen.getByRole("alertdialog")).toHaveTextContent("Quedan 0 segundos.");
        expect(screen.getByRole("button", { name: "Cerrando..." })).toBeDisabled();

        resolver?.(estadoInicial({ inactividadExpiraEnMs: AHORA + 60 * 60 * 1_000 }));
        await flushPromises();
        expect(cerrarExpiracionMock).toHaveBeenCalledTimes(1);
        expect(screen.getByRole("alertdialog")).toHaveTextContent("Quedan 0 segundos.");
        expect(screen.getByRole("button", { name: "Cerrando..." })).toBeDisabled();

        resolverCierre?.();
        await flushPromises();
    });

    it("limpia listeners, canal y timers al desmontar", async () => {
        const { unmount } = render(<ControlInactividadSesion estadoInicial={estadoInicial()} />);
        const canal = CanalFalso.instancias[0];
        unmount();
        fireEvent.click(document.body);
        await flushPromises();
        expect(registrarActividadMock).not.toHaveBeenCalled();
        expect(canal?.close).toHaveBeenCalledTimes(1);
    });

    it("mantiene storage junto a BroadcastChannel y limpia ambos listeners", () => {
        const agregar = vi.spyOn(window, "addEventListener");
        const remover = vi.spyOn(window, "removeEventListener");
        const { unmount } = render(<ControlInactividadSesion estadoInicial={estadoInicial()} />);

        expect(agregar.mock.calls.filter(([tipo]) => tipo === "storage")).toHaveLength(1);

        unmount();

        expect(remover.mock.calls.filter(([tipo]) => tipo === "storage")).toHaveLength(1);
        expect(CanalFalso.instancias[0]?.close).toHaveBeenCalledTimes(1);
    });

    it("cancela el retry automático programado al desmontar", async () => {
        cerrarExpiracionMock.mockRejectedValueOnce(new Error("sin red"));
        const { unmount } = render(
            <ControlInactividadSesion
                estadoInicial={estadoInicial({ inactividadExpiraEnMs: AHORA + 1_000 })}
            />
        );

        act(() => {
            vi.advanceTimersByTime(1_000);
        });
        await flushPromises();
        expect(cerrarExpiracionMock).toHaveBeenCalledTimes(1);

        unmount();
        act(() => {
            vi.advanceTimersByTime(10_000);
        });
        expect(cerrarExpiracionMock).toHaveBeenCalledTimes(1);
    });

    it("remueve el listener storage al desmontar y no procesa cargas posteriores", async () => {
        vi.stubGlobal("BroadcastChannel", undefined);
        const remover = vi.spyOn(window, "removeEventListener");
        const { unmount } = render(<ControlInactividadSesion estadoInicial={estadoInicial()} />);
        unmount();

        expect(remover).toHaveBeenCalledWith("storage", expect.any(Function));
        act(() => {
            window.dispatchEvent(
                new StorageEvent("storage", {
                    key: "inventario-aps-inactividad-v1",
                    newValue: JSON.stringify({
                        version: 1,
                        tipo: "cierre",
                        motivo: "inactividad"
                    })
                })
            );
        });
        await flushPromises();
        expect(cerrarExpiracionMock).not.toHaveBeenCalled();
    });
});
