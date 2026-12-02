import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// components
import { OrdenSalidaForm } from "@/modules/orden-salida/components/orden-salida-form";

// actions
import { listarLotesDisponibles } from "@/modules/orden-salida/actions/lotes-disponibles.action";

// types
import type { ActionState } from "@/shared/types/action-state";

// utils

const estadoAccion = vi.hoisted(() => ({
    actual: { ok: false, message: "" } as ActionState
}));

const centro = { id: "c1", nombre: "CESFAM Barón", estado: true };
const bodega = { id: "b1", nombre: "Farmacia", centroId: "c1", tipo: "CLINICA" as const, estado: true };
const bodegaSecundaria = { id: "b2", nombre: "Dental", centroId: "c1", tipo: "CLINICA" as const, estado: true };
const stock = {
    id: "stock-1",
    productoId: 10,
    bodegaId: "b1",
    cantidadDisponible: 20,
    fechaUltimaActualizacion: new Date("2026-11-01T12:00:00.000Z"),
    stockMinimo: 0,
    lote: "LOTE-1",
    fechaCaducidad: new Date("2028-12-31T00:00:00.000Z"),
    producto: { descripcion: "Jeringa", linea: "INSUMOS" },
    bodega: { nombre: "Farmacia" }
};

vi.mock("react", async (importOriginal) => {
    const react = await importOriginal<typeof import("react")>();
    return {
        ...react,
        useActionState: vi.fn(() => [estadoAccion.actual, vi.fn(), false])
    };
});

vi.mock("@/modules/orden-salida/actions/orden-salida.action", () => ({
    crearOrdenSalida: vi.fn(),
    descargarComprobanteSalidaAction: vi.fn()
}));

vi.mock("@/modules/orden-salida/actions/lotes-disponibles.action", () => ({
    listarLotesDisponibles: vi.fn().mockResolvedValue({ ok: true, message: "", lotes: [] })
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

describe("OrdenSalidaForm — reinicio después de registrar", () => {
    afterEach(() => {
        estadoAccion.actual = { ok: false, message: "" };
        vi.clearAllMocks();
        vi.useRealTimers();
    });

    it("limita la fecha desde siete días atrás hasta hoy", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-02T15:00:00.000Z"));

        render(<OrdenSalidaForm centros={[centro]} bodegas={[bodega]} stocks={[]} centroId="c1" bodegaId="b1" />);

        expect(screen.getByLabelText(/^Fecha$/i)).toHaveAttribute("min", "2026-11-25");
        expect(screen.getByLabelText(/^Fecha$/i)).toHaveAttribute("max", "2026-12-02");
    });

    it("usa el día vigente en Chile aunque UTC ya esté en el día siguiente", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-03T01:30:00.000Z"));

        render(<OrdenSalidaForm centros={[centro]} bodegas={[bodega]} stocks={[]} centroId="c1" bodegaId="b1" />);

        expect(screen.getByLabelText(/^Fecha$/i)).toHaveValue("2026-12-02");
        expect(screen.getByLabelText(/^Fecha$/i)).toHaveAttribute("min", "2026-11-25");
        expect(screen.getByLabelText(/^Fecha$/i)).toHaveAttribute("max", "2026-12-02");
    });

    it("restablece la fecha actual después de registros consecutivos", async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-03T01:30:00.000Z"));
        const { rerender } = render(
            <OrdenSalidaForm centros={[centro]} bodegas={[bodega]} stocks={[]} centroId="c1" bodegaId="b1" />
        );

        fireEvent.change(screen.getByLabelText(/^Fecha$/i), { target: { value: "2026-11-30" } });
        expect(screen.getByLabelText(/^Fecha$/i)).toHaveValue("2026-11-30");

        await act(async () => {
            estadoAccion.actual = { ok: true, message: "Orden de salida registrada.", id: "sal-1" };
            rerender(<OrdenSalidaForm centros={[centro]} bodegas={[bodega]} stocks={[]} centroId="c1" bodegaId="b1" />);
        });

        expect(screen.getByLabelText(/^Fecha$/i)).toHaveValue("2026-12-02");

        fireEvent.change(screen.getByLabelText(/^Fecha$/i), { target: { value: "2026-11-29" } });
        await act(async () => {
            estadoAccion.actual = { ok: true, message: "Orden de salida registrada.", id: "sal-2" };
            rerender(<OrdenSalidaForm centros={[centro]} bodegas={[bodega]} stocks={[]} centroId="c1" bodegaId="b1" />);
        });

        expect(screen.getByLabelText(/^Fecha$/i)).toHaveValue("2026-12-02");
    });

    it("limpia los datos operativos y conserva la descarga PDF después del éxito", async () => {
        const { rerender } = render(
            <OrdenSalidaForm centros={[centro]} bodegas={[bodega]} stocks={[stock]} centroId="c1" bodegaId="b1" />
        );

        fireEvent.change(screen.getByLabelText(/tipo salida/i), { target: { value: "Merma" } });
        fireEvent.change(screen.getByLabelText(/correo destino/i), { target: { value: "destino@cmvalparaiso.cl" } });
        fireEvent.click(screen.getByRole("combobox", { name: /producto \/ lote disponible/i }));
        fireEvent.click(screen.getByRole("option", { name: /LOTE-1/ }));
        fireEvent.change(screen.getByLabelText(/cantidad/i), { target: { value: "10" } });

        await act(async () => {
            estadoAccion.actual = { ok: true, message: "Orden de salida registrada.", id: "sal-1" };
            rerender(<OrdenSalidaForm centros={[centro]} bodegas={[bodega]} stocks={[stock]} centroId="c1" bodegaId="b1" />);
        });

        await waitFor(() => {
            expect(screen.getByLabelText(/tipo salida/i)).toHaveValue("Consumo Interno");
            expect(screen.getByLabelText(/correo destino/i)).toHaveValue("");
            expect(screen.getByLabelText(/cantidad/i)).toHaveValue(1);
            expect(document.querySelector<HTMLInputElement>("input[name='productoId']")).toHaveValue("");
        });
        expect(screen.getByText(/Salida registrada con éxito/i)).toBeInTheDocument();
        expect(screen.getByText(/sal-1/i)).toBeInTheDocument();
        expect(screen.getByRole("button", { name: /Descargar PDF/i })).toBeInTheDocument();
    });

    it("mantiene los datos ingresados cuando el registro falla", async () => {
        const { rerender } = render(
            <OrdenSalidaForm centros={[centro]} bodegas={[bodega]} stocks={[stock]} centroId="c1" bodegaId="b1" />
        );

        fireEvent.change(screen.getByLabelText(/tipo salida/i), { target: { value: "Merma" } });
        fireEvent.change(screen.getByLabelText(/correo destino/i), { target: { value: "destino@cmvalparaiso.cl" } });
        fireEvent.click(screen.getByRole("combobox", { name: /producto \/ lote disponible/i }));
        fireEvent.click(screen.getByRole("option", { name: /LOTE-1/ }));
        fireEvent.change(screen.getByLabelText(/cantidad/i), { target: { value: "10" } });

        await act(async () => {
            estadoAccion.actual = { ok: false, message: "No fue posible registrar la salida." };
            rerender(<OrdenSalidaForm centros={[centro]} bodegas={[bodega]} stocks={[stock]} centroId="c1" bodegaId="b1" />);
        });

        expect(screen.getByLabelText(/tipo salida/i)).toHaveValue("Merma");
        expect(screen.getByLabelText(/correo destino/i)).toHaveValue("destino@cmvalparaiso.cl");
        expect(screen.getByLabelText(/cantidad/i)).toHaveValue(10);
        expect(document.querySelector<HTMLInputElement>("input[name='productoId']")).toHaveValue("10");
    });

    it("reinicializa la bodega asignada después del éxito", async () => {
        const { rerender } = render(
            <OrdenSalidaForm
                centros={[centro]}
                bodegas={[bodega, bodegaSecundaria]}
                stocks={[]}
                centroId="c1"
                bodegaId="b1"
            />
        );

        fireEvent.change(screen.getByLabelText(/^Bodega$/i), { target: { value: "b2" } });

        await act(async () => {
            estadoAccion.actual = { ok: true, message: "Orden de salida registrada.", id: "sal-2" };
            rerender(
                <OrdenSalidaForm
                    centros={[centro]}
                    bodegas={[bodega, bodegaSecundaria]}
                    stocks={[]}
                    centroId="c1"
                    bodegaId="b1"
                />
            );
        });

        await waitFor(() => expect(screen.getByLabelText(/^Bodega$/i)).toHaveValue("b1"));
        expect(screen.getByRole("button", { name: /Descargar PDF/i })).toBeInTheDocument();
    });

    it("procesa cada id exitoso una sola vez y permite preparar otra salida en otro centro", async () => {
        const centroSecundario = { id: "c2", nombre: "CESFAM Puerto", estado: true };
        const bodegaOtroCentro = {
            id: "b3",
            nombre: "Farmacia Puerto",
            centroId: "c2",
            tipo: "CLINICA" as const,
            estado: true
        };
        const { rerender } = render(
            <OrdenSalidaForm
                centros={[centro, centroSecundario]}
                bodegas={[bodega, bodegaOtroCentro]}
                stocks={[]}
                centroId="c1"
                bodegaId="b1"
                puedeFiltrarCentro
            />
        );

        await act(async () => {
            estadoAccion.actual = { ok: true, message: "Orden registrada.", id: "sal-centro-1" };
            rerender(
                <OrdenSalidaForm
                    centros={[centro, centroSecundario]}
                    bodegas={[bodega, bodegaOtroCentro]}
                    stocks={[]}
                    centroId="c1"
                    bodegaId="b1"
                    puedeFiltrarCentro
                />
            );
        });

        fireEvent.change(screen.getByLabelText(/^Centro$/i), { target: { value: "c2" } });

        await waitFor(() => {
            expect(screen.getByLabelText(/^Centro$/i)).toHaveValue("c2");
            expect(screen.getByLabelText(/^Bodega$/i)).toHaveValue("b3");
        });
    });

    it("descarta una bodega asignada obsoleta y no intenta recargarla tras el éxito", async () => {
        const { rerender } = render(
            <OrdenSalidaForm centros={[centro]} bodegas={[bodega]} stocks={[]} centroId="c1" bodegaId="b-obsoleta" />
        );

        await act(async () => {
            estadoAccion.actual = { ok: true, message: "Orden registrada.", id: "sal-obsoleta" };
            rerender(
                <OrdenSalidaForm centros={[centro]} bodegas={[bodega]} stocks={[]} centroId="c1" bodegaId="b-obsoleta" />
            );
        });

        await waitFor(() => expect(screen.getByLabelText(/^Bodega$/i)).toHaveValue(""));
        expect(listarLotesDisponibles).not.toHaveBeenCalledWith("b-obsoleta");
    });

    it("permanece sin bodega cuando el centro no tiene bodegas disponibles", async () => {
        const { rerender } = render(
            <OrdenSalidaForm centros={[centro]} bodegas={[]} stocks={[]} centroId="c1" bodegaId={null} />
        );

        await act(async () => {
            estadoAccion.actual = { ok: true, message: "Orden registrada.", id: "sal-sin-bodega" };
            rerender(<OrdenSalidaForm centros={[centro]} bodegas={[]} stocks={[]} centroId="c1" bodegaId={null} />);
        });

        await waitFor(() => expect(screen.getByLabelText(/^Bodega$/i)).toHaveValue(""));
        expect(screen.getByRole("option", { name: /sin bodegas disponibles/i })).toBeInTheDocument();
        expect(listarLotesDisponibles).not.toHaveBeenCalled();
    });

    it("limpia un envío intercentros exitoso y conserva código y PDF", async () => {
        const centroDestino = { id: "c2", nombre: "CESFAM Puerto", estado: true };
        const bodegaDestino = {
            id: "b3",
            nombre: "Farmacia Puerto",
            centroId: "c2",
            tipo: "CLINICA" as const,
            estado: true
        };
        const propiedades = {
            centros: [centro],
            todosCentros: [centro, centroDestino],
            bodegas: [bodega],
            bodegasDestino: [bodegaDestino],
            stocks: [stock],
            centroId: "c1",
            bodegaId: "b1"
        };
        const { rerender } = render(<OrdenSalidaForm {...propiedades} />);

        fireEvent.change(screen.getByLabelText(/tipo salida/i), { target: { value: "A Otros Centros" } });
        fireEvent.change(screen.getByLabelText(/bodega destino \(centro receptor\)/i), { target: { value: "b3" } });
        fireEvent.click(screen.getByRole("checkbox", { name: /advertencia sanitaria/i }));

        await act(async () => {
            estadoAccion.actual = {
                ok: true,
                message: "Orden registrada.",
                id: "sal-intercentros",
                codigoRecepcion: "ABC1234"
            };
            rerender(<OrdenSalidaForm {...propiedades} />);
        });

        await waitFor(() => expect(screen.getByLabelText(/tipo salida/i)).toHaveValue("Consumo Interno"));
        expect(screen.getByText("ABC1234")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: /Descargar PDF/i })).toBeInTheDocument();

        fireEvent.change(screen.getByLabelText(/tipo salida/i), { target: { value: "A Otros Centros" } });
        expect(screen.getByLabelText(/bodega destino \(centro receptor\)/i)).toHaveValue("");
        expect(screen.getByRole("checkbox", { name: /advertencia sanitaria/i })).not.toBeChecked();
    });
});
