import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

// actions
import { listarLotesDisponibles } from "@/modules/orden-salida/actions/lotes-disponibles.action";

// components
import { OrdenSalidaDetallesField } from "@/modules/orden-salida/components/orden-salida-detalles-field";
import { OrdenSalidaForm } from "@/modules/orden-salida/components/orden-salida-form";

vi.mock("@/modules/orden-salida/actions/orden-salida.action", () => ({
    crearOrdenSalida: vi.fn(),
    descargarComprobanteSalidaAction: vi.fn()
}));

vi.mock("@/modules/orden-salida/actions/lotes-disponibles.action", () => ({
    listarLotesDisponibles: vi.fn()
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const centro = { id: "c1", nombre: "CESFAM Barón", estado: true };
const bodegas = [
    { id: "b1", nombre: "Farmacia", centroId: "c1", tipo: "CLINICA" as const, estado: true },
    { id: "b2", nombre: "Dental", centroId: "c1", tipo: "CLINICA" as const, estado: true }
];

const lotesConLineas = [
    {
        id: "stock-aseo-1",
        productoId: 10,
        bodegaId: "b1",
        cantidadDisponible: 5,
        fechaUltimaActualizacion: new Date(),
        stockMinimo: 0,
        lote: "ASEO-1",
        fechaCaducidad: new Date("2028-12-31"),
        producto: { descripcion: "Detergente", linea: "ASEO" },
        bodega: { nombre: "Farmacia" }
    },
    {
        id: "stock-aseo-2",
        productoId: 10,
        bodegaId: "b1",
        cantidadDisponible: 5,
        fechaUltimaActualizacion: new Date(),
        stockMinimo: 0,
        lote: "ASEO-2",
        fechaCaducidad: new Date("2028-12-31"),
        producto: { descripcion: "Detergente", linea: "ASEO" },
        bodega: { nombre: "Farmacia" }
    },
    {
        id: "stock-clinico",
        productoId: 20,
        bodegaId: "b1",
        cantidadDisponible: 5,
        fechaUltimaActualizacion: new Date(),
        stockMinimo: 0,
        lote: "CLINICO-1",
        fechaCaducidad: new Date("2028-12-31"),
        producto: { descripcion: "Jeringa", linea: "INSUMOS" },
        bodega: { nombre: "Farmacia" }
    }
];

describe("OrdenSalidaForm — lotes por bodega", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(listarLotesDisponibles).mockResolvedValue({ ok: true, message: "", lotes: [] });
    });

    it("no pide lotes al abrir con la bodega inicial precargada", () => {
        render(<OrdenSalidaForm centros={[centro]} bodegas={bodegas} stocks={[]} centroId="c1" bodegaId="b1" puedeFiltrarCentro />);

        expect(listarLotesDisponibles).not.toHaveBeenCalled();
    });

    it("pide los lotes de la nueva bodega al cambiarla", async () => {
        render(<OrdenSalidaForm centros={[centro]} bodegas={bodegas} stocks={[]} centroId="c1" bodegaId="b1" puedeFiltrarCentro />);

        // El texto de la etiqueta incluye las opciones del select, por eso se usa una regex de prefijo.
        // Con el tipo por defecto ("Consumo Interno") no existe el select de bodega destino.
        fireEvent.change(screen.getByLabelText(/^Bodega/), { target: { value: "b2" } });

        await waitFor(() => expect(listarLotesDisponibles).toHaveBeenCalledWith("b2"));
    });

    it("avisa cuando la carga de lotes falla por un error de red", async () => {
        vi.mocked(listarLotesDisponibles).mockRejectedValue(new Error("503"));
        render(<OrdenSalidaForm centros={[centro]} bodegas={bodegas} stocks={[]} centroId="c1" bodegaId="b1" puedeFiltrarCentro />);

        fireEvent.change(screen.getByLabelText(/^Bodega/), { target: { value: "b2" } });

        await waitFor(() => expect(toast.error).toHaveBeenCalledWith("No fue posible cargar los lotes de la bodega."));
        expect(screen.queryByText("Cargando lotes de la bodega…")).toBeNull();
    });

    it("quita el aviso de carga al volver a la bodega inicial antes de que termine", async () => {
        vi.mocked(listarLotesDisponibles).mockReturnValue(new Promise(() => undefined));
        render(<OrdenSalidaForm centros={[centro]} bodegas={bodegas} stocks={[]} centroId="c1" bodegaId="b1" puedeFiltrarCentro />);

        fireEvent.change(screen.getByLabelText(/^Bodega/), { target: { value: "b2" } });
        expect(await screen.findByText("Cargando lotes de la bodega…")).toBeTruthy();

        fireEvent.change(screen.getByLabelText(/^Bodega/), { target: { value: "b1" } });

        await waitFor(() => expect(screen.queryByText("Cargando lotes de la bodega…")).toBeNull());
    });

    it("muestra el error de la carga inicial de lotes", async () => {
        render(<OrdenSalidaForm centros={[centro]} bodegas={bodegas} stocks={[]} centroId="c1" bodegaId="b1" errorLotes="No fue posible cargar los lotes de la bodega." puedeFiltrarCentro />);

        await waitFor(() => expect(toast.error).toHaveBeenCalledWith("No fue posible cargar los lotes de la bodega."));
    });

    it("reinicia el detalle al cambiar la bodega de origen", async () => {
        const centroDestino = { id: "c2", nombre: "CESFAM Puerto", estado: true };
        const bodegaDestino = { id: "bd1", nombre: "Farmacia Puerto", centroId: "c2", tipo: "CLINICA" as const, estado: true };
        const loteNuevaBodega = {
            id: "stock-clinico-b2",
            productoId: 30,
            bodegaId: "b2",
            cantidadDisponible: 8,
            fechaUltimaActualizacion: new Date(),
            stockMinimo: 0,
            lote: "CLINICO-B2",
            fechaCaducidad: new Date("2028-12-31"),
            producto: { descripcion: "Guantes", linea: "INSUMOS" },
            bodega: { nombre: "Dental" }
        };
        vi.mocked(listarLotesDisponibles).mockResolvedValueOnce({ ok: true, message: "", lotes: [loteNuevaBodega] });
        render(
            <OrdenSalidaForm
                centros={[centro]}
                todosCentros={[centro, centroDestino]}
                bodegas={bodegas}
                bodegasDestino={[bodegaDestino]}
                stocks={lotesConLineas}
                centroId="c1"
                bodegaId="b1"
                puedeFiltrarCentro
            />
        );

        fireEvent.change(screen.getByLabelText(/tipo salida/i), { target: { value: "A Otros Centros" } });
        fireEvent.change(screen.getByLabelText(/bodega destino \(centro receptor\)/i), { target: { value: "bd1" } });
        fireEvent.click(screen.getByRole("combobox", { name: /producto \/ lote disponible/i }));
        fireEvent.click(screen.getByRole("option", { name: /CLINICO-1/ }));
        expect(document.querySelector<HTMLInputElement>("input[name='productoId']")).toHaveValue("20");

        fireEvent.change(screen.getByLabelText(/^Bodega$/i), { target: { value: "b2" } });

        await waitFor(() => expect(listarLotesDisponibles).toHaveBeenCalledWith("b2"));
        expect(document.querySelector("input[name='productoId']")).not.toHaveValue("20");
        fireEvent.click(screen.getByRole("combobox", { name: /producto \/ lote disponible/i }));
        expect(screen.getByRole("option", { name: /CLINICO-B2/ })).toBeInTheDocument();
        expect(screen.queryByRole("option", { name: /CLINICO-1/ })).not.toBeInTheDocument();
    });
});

describe("OrdenSalidaDetallesField — líneas seleccionadas", () => {
    it.each([
        {
            tipoBodegaDestino: "ASEO" as const,
            loteVisible: "ASEO-1",
            loteOculto: "CLINICO-1"
        },
        {
            tipoBodegaDestino: "CLINICA" as const,
            loteVisible: "CLINICO-1",
            loteOculto: "ASEO-1"
        },
        {
            tipoBodegaDestino: undefined,
            loteVisible: "ASEO-1",
            loteOculto: null
        }
    ])("filtra los lotes compatibles para la bodega receptora $tipoBodegaDestino", ({
        tipoBodegaDestino,
        loteVisible,
        loteOculto
    }) => {
        render(
            <OrdenSalidaDetallesField
                bodegaId="b1"
                stocks={lotesConLineas}
                tipoBodegaDestino={tipoBodegaDestino}
            />
        );

        fireEvent.click(screen.getByRole("combobox"));

        expect(screen.getByRole("option", { name: new RegExp(loteVisible) })).toBeInTheDocument();
        if (loteOculto) {
            expect(screen.queryByRole("option", { name: new RegExp(loteOculto) })).not.toBeInTheDocument();
        } else {
            expect(screen.getByRole("option", { name: /CLINICO-1/ })).toBeInTheDocument();
        }
    });

    it("reinicia el detalle al cambiar el tipo de bodega receptora", async () => {
        const onLineasSeleccionadasChange = vi.fn();
        const { rerender } = render(
            <OrdenSalidaDetallesField
                bodegaId="b1"
                stocks={lotesConLineas}
                tipoBodegaDestino="CLINICA"
                onLineasSeleccionadasChange={onLineasSeleccionadasChange}
            />
        );

        fireEvent.click(screen.getByRole("combobox"));
        fireEvent.click(screen.getByRole("option", { name: /CLINICO-1/ }));
        expect(document.querySelector<HTMLInputElement>("input[name='productoId']")).toHaveValue("20");

        rerender(
            <OrdenSalidaDetallesField
                bodegaId="b1"
                stocks={lotesConLineas}
                tipoBodegaDestino="ASEO"
                onLineasSeleccionadasChange={onLineasSeleccionadasChange}
            />
        );

        await waitFor(() => {
            expect(document.querySelector<HTMLInputElement>("input[name='productoId']")).toHaveValue("");
            expect(screen.getByRole("combobox")).toHaveTextContent("Seleccione stock disponible...");
            expect(onLineasSeleccionadasChange).toHaveBeenLastCalledWith([]);
        });
    });

    it("propaga líneas únicas al seleccionar y quitar lotes, incluso con productos repetidos y mezcla", async () => {
        const onLineasSeleccionadasChange = vi.fn();
        render(
            <OrdenSalidaDetallesField
                bodegaId="b1"
                stocks={lotesConLineas}
                onLineasSeleccionadasChange={onLineasSeleccionadasChange}
            />
        );

        fireEvent.click(screen.getAllByRole("combobox")[0]);
        fireEvent.click(screen.getByRole("option", { name: /ASEO-1/ }));
        await waitFor(() => expect(onLineasSeleccionadasChange).toHaveBeenLastCalledWith(["ASEO"]));

        fireEvent.click(screen.getByRole("button", { name: /agregar/i }));
        fireEvent.click(screen.getAllByRole("combobox")[1]);
        fireEvent.click(screen.getByRole("option", { name: /ASEO-2/ }));
        await waitFor(() => expect(onLineasSeleccionadasChange).toHaveBeenLastCalledWith(["ASEO"]));

        fireEvent.click(screen.getAllByRole("button", { name: /agregar/i })[1]);
        fireEvent.click(screen.getAllByRole("combobox")[2]);
        fireEvent.click(screen.getByRole("option", { name: /CLINICO-1/ }));
        await waitFor(() => expect(onLineasSeleccionadasChange).toHaveBeenLastCalledWith(["ASEO", "INSUMOS"]));

        fireEvent.click(screen.getAllByRole("button", { name: /quitar/i })[0]);
        await waitFor(() => expect(onLineasSeleccionadasChange).toHaveBeenLastCalledWith(["ASEO", "INSUMOS"]));

        fireEvent.click(screen.getAllByRole("button", { name: /quitar/i })[0]);
        await waitFor(() => expect(onLineasSeleccionadasChange).toHaveBeenLastCalledWith(["INSUMOS"]));
    });
});
