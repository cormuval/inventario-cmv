import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// components
import { OrdenSalidaForm } from "@/modules/orden-salida/components/orden-salida-form";

const crearOrdenSalidaMock = vi.hoisted(() => vi.fn(async () => ({
    ok: false,
    message: "No fue posible registrar la salida."
})));

vi.mock("@/modules/orden-salida/actions/orden-salida.action", () => ({
    crearOrdenSalida: crearOrdenSalidaMock,
    descargarComprobanteSalidaAction: vi.fn()
}));

vi.mock("@/modules/orden-salida/actions/lotes-disponibles.action", () => ({
    listarLotesDisponibles: vi.fn().mockResolvedValue({ ok: true, message: "", lotes: [] })
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const centro = { id: "c1", nombre: "CESFAM Barón", estado: true };
const centroDestino = { id: "c2", nombre: "CESFAM Puerto", estado: true };
const bodega = { id: "b1", nombre: "Farmacia", centroId: "c1", tipo: "CLINICA" as const, estado: true };
const bodegaDestino = { id: "b2", nombre: "Farmacia Puerto", centroId: "c2", tipo: "CLINICA" as const, estado: true };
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

describe("OrdenSalidaForm — error real de Server Action", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("conserva correo y destino ante el reinicio nativo que React ejecuta al finalizar la acción", () => {
        const propiedades = {
            centros: [centro],
            bodegas: [bodega],
            stocks: [stock],
            unidades: [
                { id: "u1", descripcion: "Box", estado: true },
                { id: "u2", descripcion: "SAPU", estado: true }
            ],
            centroId: "c1",
            bodegaId: "b1"
        };
        const { rerender } = render(
            <OrdenSalidaForm
                {...propiedades}
            />
        );

        fireEvent.change(screen.getByLabelText(/servicio \/ unidad clínica destino/i), { target: { value: "SAPU" } });
        fireEvent.change(screen.getByLabelText(/correo destino/i), { target: { value: "destino@cmvalparaiso.cl" } });
        const formulario = screen.getByRole("button", { name: /registrar salida/i }).closest("form");
        expect(formulario).not.toBeNull();
        formulario!.reset();
        rerender(<OrdenSalidaForm {...propiedades} />);

        expect(screen.getByLabelText(/servicio \/ unidad clínica destino/i)).toHaveValue("SAPU");
        expect(screen.getByLabelText(/correo destino/i)).toHaveValue("destino@cmvalparaiso.cl");
    });

    it("conserva la confirmación sanitaria ante un error intercentros", () => {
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
        fireEvent.change(screen.getByLabelText(/bodega destino \(centro receptor\)/i), { target: { value: "b2" } });
        fireEvent.click(screen.getByRole("checkbox", { name: /advertencia sanitaria/i }));

        const formulario = screen.getByRole("button", { name: /registrar salida/i }).closest("form");
        expect(formulario).not.toBeNull();
        formulario!.reset();
        rerender(<OrdenSalidaForm {...propiedades} />);

        expect(screen.getByRole("checkbox", { name: /advertencia sanitaria/i })).toBeChecked();
    });
});
