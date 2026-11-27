import React from "react";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { OrdenSalidaForm } from "@/modules/orden-salida/components/orden-salida-form";

vi.mock("@/modules/orden-salida/actions/lotes-disponibles.action", () => ({
    listarLotesDisponibles: vi.fn().mockResolvedValue({ ok: true, message: "", lotes: [] })
}));

vi.mock("@/modules/orden-salida/actions/orden-salida.action", () => ({
    crearOrdenSalida: vi.fn()
}));

describe("OrdenSalidaForm - selección de bodegas destino para operadores R07", () => {
    const centroBaron = { id: "centro-1", nombre: "CESFAM Barón", estado: true };
    const bodegaFarmacia = { id: "b1", nombre: "Bodega Farmacia", centroId: "centro-1", tipo: "CLINICA" as const, estado: true };
    const bodegaVacunatorio = { id: "b2", nombre: "Bodega Vacunatorio", centroId: "centro-1", tipo: "CLINICA" as const, estado: true };
    const bodegaDental = { id: "b3", nombre: "Bodega Dental", centroId: "centro-1", tipo: "CLINICA" as const, estado: true };
    const bodegaAseo = { id: "b4", nombre: "Bodega Aseo", centroId: "centro-1", tipo: "ASEO" as const, estado: true };
    const lotes = [
        {
            id: "stock-aseo",
            productoId: 10,
            bodegaId: "b1",
            cantidadDisponible: 5,
            fechaUltimaActualizacion: new Date(),
            stockMinimo: 0,
            lote: "LOTE-ASEO",
            fechaCaducidad: new Date("2028-12-31"),
            producto: { descripcion: "Detergente", linea: "ASEO" },
            bodega: { nombre: "Bodega Farmacia" }
        },
        {
            id: "stock-clinico",
            productoId: 20,
            bodegaId: "b1",
            cantidadDisponible: 5,
            fechaUltimaActualizacion: new Date(),
            stockMinimo: 0,
            lote: "LOTE-CLINICO",
            fechaCaducidad: new Date("2028-12-31"),
            producto: { descripcion: "Jeringa", linea: "INSUMOS" },
            bodega: { nombre: "Bodega Farmacia" }
        }
    ];

    function seleccionarLote(indice: number, lote: string): void {
        const selectoresDetalle = screen.getAllByRole("combobox").filter((element) => element.tagName === "BUTTON");
        fireEvent.click(selectoresDetalle[indice]);
        fireEvent.click(screen.getByRole("option", { name: new RegExp(lote) }));
    }

    it("permite a un operador R07 con una sola bodega asignada ver las demás bodegas del centro como destino", async () => {
        // Para R07, bodegas asignadas contiene únicamente Farmacia (b1)
        const bodegasAsignadas = [bodegaFarmacia];
        // bodegasDestino contiene todas las bodegas activas del centro Barón (b1, b2, b3)
        const bodegasDelCentro = [bodegaFarmacia, bodegaVacunatorio, bodegaDental, bodegaAseo];

        render(
            <OrdenSalidaForm
                centros={[centroBaron]}
                bodegas={bodegasAsignadas}
                bodegasDestino={bodegasDelCentro}
                stocks={lotes}
                centroId="centro-1"
                bodegaId="b1"
            />
        );

        // Cambiamos tipoSalida a "A otra bodega"
        const tipoSalidaSelect = screen.getByLabelText(/tipo salida/i);
        fireEvent.change(tipoSalidaSelect, { target: { value: "A otra bodega" } });
        seleccionarLote(0, "LOTE-CLINICO");

        // Verificamos que aparece el selector de Bodega destino (Mismo centro)
        expect(screen.getByText(/Bodega destino \(Mismo centro\)/i)).toBeInTheDocument();

        const bodegaDestinoSelect = screen.getByLabelText(/bodega destino \(mismo centro\)/i);
        await waitFor(() => expect(within(bodegaDestinoSelect).getByRole("option", { name: "Bodega Vacunatorio" })).toBeInTheDocument());
        expect(within(bodegaDestinoSelect).getByRole("option", { name: "Bodega Dental" })).toBeInTheDocument();
        expect(within(bodegaDestinoSelect).queryByRole("option", { name: "Bodega Farmacia" })).not.toBeInTheDocument();
        expect(within(bodegaDestinoSelect).queryByRole("option", { name: "Bodega Aseo" })).not.toBeInTheDocument();
    });

    it("filtra las bodegas incompatibles del centro receptor en préstamos intercentros", async () => {
        const centroDestino = { id: "centro-2", nombre: "CESFAM Puerto", estado: true };
        const farmaciaDestino = { id: "b5", nombre: "Farmacia Puerto", centroId: "centro-2", tipo: "CLINICA" as const, estado: true };
        const aseoDestino = { id: "b6", nombre: "Aseo Puerto", centroId: "centro-2", tipo: "ASEO" as const, estado: true };

        render(
            <OrdenSalidaForm
                centros={[centroBaron]}
                todosCentros={[centroBaron, centroDestino]}
                bodegas={[bodegaFarmacia]}
                bodegasDestino={[farmaciaDestino, aseoDestino]}
                stocks={lotes}
                centroId="centro-1"
                bodegaId="b1"
            />
        );

        fireEvent.change(screen.getByLabelText(/tipo salida/i), { target: { value: "A Otros Centros" } });
        seleccionarLote(0, "LOTE-CLINICO");

        const destino = screen.getByLabelText(/bodega destino \(centro receptor\)/i);
        await waitFor(() => expect(within(destino).getByRole("option", { name: "Farmacia Puerto" })).toBeInTheDocument());
        expect(within(destino).queryByRole("option", { name: "Aseo Puerto" })).not.toBeInTheDocument();
    });

    it("sin detalles no ofrece destinos ni descarta lotes históricos incompatibles con el origen", () => {
        render(
            <OrdenSalidaForm
                centros={[centroBaron]}
                bodegas={[bodegaFarmacia]}
                bodegasDestino={[bodegaFarmacia, bodegaVacunatorio, bodegaAseo]}
                stocks={lotes}
                centroId="centro-1"
                bodegaId="b1"
            />
        );

        fireEvent.change(screen.getByLabelText(/tipo salida/i), { target: { value: "A otra bodega" } });
        const destino = screen.getByLabelText(/bodega destino \(mismo centro\)/i);
        expect(within(destino).getByRole("option", { name: /seleccione productos primero/i })).toBeInTheDocument();
        expect(within(destino).queryByRole("option", { name: "Bodega Vacunatorio" })).not.toBeInTheDocument();

        fireEvent.click(screen.getAllByRole("combobox").at(-1)!);
        expect(screen.getByRole("option", { name: /LOTE-ASEO/ })).toBeInTheDocument();
    });

    it("ofrece solo destino ASEO o CLINICA según la línea del lote seleccionado", async () => {
        const { unmount } = render(
            <OrdenSalidaForm
                centros={[centroBaron]}
                bodegas={[bodegaFarmacia]}
                bodegasDestino={[bodegaFarmacia, bodegaVacunatorio, bodegaAseo]}
                stocks={lotes}
                centroId="centro-1"
                bodegaId="b1"
            />
        );

        fireEvent.change(screen.getByLabelText(/tipo salida/i), { target: { value: "A otra bodega" } });
        seleccionarLote(0, "LOTE-ASEO");
        await waitFor(() => expect(within(screen.getByLabelText(/bodega destino \(mismo centro\)/i)).getByRole("option", { name: "Bodega Aseo" })).toBeInTheDocument());
        expect(within(screen.getByLabelText(/bodega destino \(mismo centro\)/i)).queryByRole("option", { name: "Bodega Vacunatorio" })).not.toBeInTheDocument();

        unmount();
        render(
            <OrdenSalidaForm
                centros={[centroBaron]}
                bodegas={[bodegaFarmacia]}
                bodegasDestino={[bodegaFarmacia, bodegaVacunatorio, bodegaAseo]}
                stocks={lotes}
                centroId="centro-1"
                bodegaId="b1"
            />
        );

        fireEvent.change(screen.getByLabelText(/tipo salida/i), { target: { value: "A otra bodega" } });
        seleccionarLote(0, "LOTE-CLINICO");
        await waitFor(() => expect(within(screen.getByLabelText(/bodega destino \(mismo centro\)/i)).getByRole("option", { name: "Bodega Vacunatorio" })).toBeInTheDocument());
        expect(within(screen.getByLabelText(/bodega destino \(mismo centro\)/i)).queryByRole("option", { name: "Bodega Aseo" })).not.toBeInTheDocument();
    });

    it("no ofrece destinos para una mezcla y limpia la selección inválida al cambiar detalle u origen", async () => {
        render(
            <OrdenSalidaForm
                centros={[centroBaron]}
                bodegas={[bodegaFarmacia, bodegaVacunatorio]}
                bodegasDestino={[bodegaFarmacia, bodegaVacunatorio, bodegaAseo]}
                stocks={lotes}
                centroId="centro-1"
                bodegaId="b1"
            />
        );

        fireEvent.change(screen.getByLabelText(/tipo salida/i), { target: { value: "A otra bodega" } });
        seleccionarLote(0, "LOTE-ASEO");
        const destino = screen.getByLabelText(/bodega destino \(mismo centro\)/i) as HTMLSelectElement;
        await waitFor(() => expect(within(destino).getByRole("option", { name: "Bodega Aseo" })).toBeInTheDocument());
        fireEvent.change(destino, { target: { value: "b4" } });
        expect(destino.value).toBe("b4");

        fireEvent.click(screen.getByRole("button", { name: /agregar/i }));
        seleccionarLote(1, "LOTE-CLINICO");
        await waitFor(() => expect(destino.value).toBe(""));
        expect(within(destino).getByRole("option", { name: /no hay destinos compatibles/i })).toBeInTheDocument();

        fireEvent.click(screen.getAllByRole("button", { name: /quitar/i })[1]);
        await waitFor(() => expect(within(destino).getByRole("option", { name: "Bodega Aseo" })).toBeInTheDocument());
        expect(destino).toHaveValue("");
        expect(within(destino).getByRole("option", { name: "Seleccione la bodega destino" })).toBeInTheDocument();
        expect((destino.form?.querySelector("input[name='destino']") as HTMLInputElement).value).toBe("");
        fireEvent.change(destino, { target: { value: "b4" } });
        fireEvent.change(screen.getByLabelText(/^Bodega$/i), { target: { value: "b2" } });
        await waitFor(() => expect(destino.value).toBe(""));
    });
});
