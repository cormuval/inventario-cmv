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
    const centroPuerto = { id: "centro-2", nombre: "CESFAM Puerto", estado: true };
    const centroPlaceres = { id: "centro-3", nombre: "CESFAM Placeres", estado: true };
    const centroSinBodegas = { id: "centro-4", nombre: "CESFAM Sin Bodegas", estado: true };
    const farmaciaPuerto = { id: "b5", nombre: "Farmacia Puerto", centroId: "centro-2", tipo: "CLINICA" as const, estado: true };
    const aseoPuerto = { id: "b6", nombre: "Aseo Puerto", centroId: "centro-2", tipo: "ASEO" as const, estado: true };
    const farmaciaInactivaPuerto = { id: "b7", nombre: "Farmacia Puerto Inactiva", centroId: "centro-2", tipo: "CLINICA" as const, estado: false };
    const farmaciaPlaceres = { id: "b8", nombre: "Farmacia Placeres", centroId: "centro-3", tipo: "CLINICA" as const, estado: true };
    const farmaciaDosPuerto = { id: "b9", nombre: "Farmacia Dos Puerto", centroId: "centro-2", tipo: "CLINICA" as const, estado: true };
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

    it("ofrece las bodegas activas del centro receptor antes de agregar productos", () => {
        render(
            <OrdenSalidaForm
                centros={[centroBaron]}
                todosCentros={[centroBaron, centroPuerto]}
                bodegas={[bodegaFarmacia]}
                bodegasDestino={[farmaciaPuerto, aseoPuerto, farmaciaInactivaPuerto]}
                stocks={lotes}
                centroId="centro-1"
                bodegaId="b1"
            />
        );

        fireEvent.change(screen.getByLabelText(/tipo salida/i), { target: { value: "A Otros Centros" } });

        const destino = screen.getByLabelText(/bodega destino \(centro receptor\)/i);
        expect(within(destino).getByRole("option", { name: "Farmacia Puerto" })).toBeInTheDocument();
        expect(within(destino).getByRole("option", { name: "Aseo Puerto" })).toBeInTheDocument();
        expect(within(destino).queryByRole("option", { name: "Farmacia Puerto Inactiva" })).not.toBeInTheDocument();
        expect(screen.getByText("Complete fecha, tipo de salida, centro de destino y bodega de destino para agregar productos.")).toBeInTheDocument();
        expect(screen.queryByRole("combobox", { name: /producto \/ lote disponible/i })).not.toBeInTheDocument();
    });

    it("habilita el detalle al seleccionar centro y bodega receptores", () => {
        render(
            <OrdenSalidaForm
                centros={[centroBaron]}
                todosCentros={[centroBaron, centroPuerto]}
                bodegas={[bodegaFarmacia]}
                bodegasDestino={[farmaciaPuerto, farmaciaDosPuerto]}
                stocks={lotes}
                centroId="centro-1"
                bodegaId="b1"
            />
        );

        fireEvent.change(screen.getByLabelText(/tipo salida/i), { target: { value: "A Otros Centros" } });
        fireEvent.change(screen.getByLabelText(/bodega destino \(centro receptor\)/i), { target: { value: "b5" } });
        expect(screen.queryByText(/Complete fecha, tipo de salida/i)).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole("combobox", { name: /producto \/ lote disponible/i }));
        expect(screen.getByRole("option", { name: /LOTE-CLINICO/ })).toBeInTheDocument();
        expect(screen.queryByRole("option", { name: /LOTE-ASEO/ })).not.toBeInTheDocument();
    });

    it("vuelve a bloquear el detalle cuando se elimina la fecha", () => {
        render(
            <OrdenSalidaForm
                centros={[centroBaron]}
                todosCentros={[centroBaron, centroPuerto]}
                bodegas={[bodegaFarmacia]}
                bodegasDestino={[farmaciaPuerto]}
                stocks={lotes}
                centroId="centro-1"
                bodegaId="b1"
            />
        );

        fireEvent.change(screen.getByLabelText(/tipo salida/i), { target: { value: "A Otros Centros" } });
        fireEvent.change(screen.getByLabelText(/bodega destino \(centro receptor\)/i), { target: { value: "b5" } });
        expect(screen.getByRole("combobox", { name: /producto \/ lote disponible/i })).toBeInTheDocument();

        fireEvent.change(screen.getByLabelText(/^Fecha$/i), { target: { value: "" } });

        expect(screen.queryByRole("combobox", { name: /producto \/ lote disponible/i })).not.toBeInTheDocument();
        expect(screen.getByText(/Complete fecha, tipo de salida/i)).toBeInTheDocument();
    });

    it("mantiene bloqueado el detalle cuando el centro receptor no tiene bodegas activas", () => {
        render(
            <OrdenSalidaForm
                centros={[centroBaron]}
                todosCentros={[centroBaron, centroPuerto, centroSinBodegas]}
                bodegas={[bodegaFarmacia]}
                bodegasDestino={[farmaciaPuerto]}
                stocks={lotes}
                centroId="centro-1"
                bodegaId="b1"
            />
        );

        fireEvent.change(screen.getByLabelText(/tipo salida/i), { target: { value: "A Otros Centros" } });
        fireEvent.change(screen.getByLabelText(/centro de salud destino/i), { target: { value: "centro-4" } });

        const destino = screen.getByLabelText(/bodega destino \(centro receptor\)/i);
        expect(within(destino).getByRole("option", { name: "No hay bodegas disponibles para el centro seleccionado" })).toBeInTheDocument();
        expect(screen.queryByRole("combobox", { name: /producto \/ lote disponible/i })).not.toBeInTheDocument();
        expect(screen.getByText(/Complete fecha, tipo de salida/i)).toBeInTheDocument();
    });

    it("mantiene bloqueado el detalle cuando no existe un centro receptor", () => {
        render(
            <OrdenSalidaForm
                centros={[centroBaron]}
                todosCentros={[centroBaron]}
                bodegas={[bodegaFarmacia]}
                bodegasDestino={[]}
                stocks={lotes}
                centroId="centro-1"
                bodegaId="b1"
            />
        );

        fireEvent.change(screen.getByLabelText(/tipo salida/i), { target: { value: "A Otros Centros" } });

        expect(screen.getByLabelText(/centro de salud destino/i)).toHaveValue("");
        expect(screen.queryByRole("combobox", { name: /producto \/ lote disponible/i })).not.toBeInTheDocument();
        expect(screen.getByText(/Complete fecha, tipo de salida/i)).toBeInTheDocument();
    });

    it("informa cuando la bodega receptora no admite el stock de origen", () => {
        const loteClinico = lotes.filter((lote) => lote.lote === "LOTE-CLINICO");
        render(
            <OrdenSalidaForm
                centros={[centroBaron]}
                todosCentros={[centroBaron, centroPuerto]}
                bodegas={[bodegaFarmacia]}
                bodegasDestino={[aseoPuerto]}
                stocks={loteClinico}
                centroId="centro-1"
                bodegaId="b1"
            />
        );

        fireEvent.change(screen.getByLabelText(/tipo salida/i), { target: { value: "A Otros Centros" } });
        fireEvent.change(screen.getByLabelText(/bodega destino \(centro receptor\)/i), { target: { value: "b6" } });

        expect(screen.getByText("No hay stock compatible con la bodega de destino seleccionada.")).toBeInTheDocument();
    });

    it("vuelve a bloquear y limpia el detalle al cambiar el centro receptor", () => {
        render(
            <OrdenSalidaForm
                centros={[centroBaron]}
                todosCentros={[centroBaron, centroPuerto, centroPlaceres]}
                bodegas={[bodegaFarmacia]}
                bodegasDestino={[farmaciaPuerto, farmaciaPlaceres]}
                stocks={lotes}
                centroId="centro-1"
                bodegaId="b1"
            />
        );

        fireEvent.change(screen.getByLabelText(/tipo salida/i), { target: { value: "A Otros Centros" } });
        fireEvent.change(screen.getByLabelText(/bodega destino \(centro receptor\)/i), { target: { value: "b5" } });
        seleccionarLote(0, "LOTE-CLINICO");
        expect(document.querySelector<HTMLInputElement>("input[name='productoId']")).toHaveValue("20");

        fireEvent.change(screen.getByLabelText(/centro de salud destino/i), { target: { value: "centro-3" } });

        expect(screen.getByLabelText(/bodega destino \(centro receptor\)/i)).toHaveValue("");
        expect(screen.getByText(/Complete fecha, tipo de salida/i)).toBeInTheDocument();
        expect(document.querySelector("input[name='productoId']")).not.toBeInTheDocument();
    });

    it("reinicia el detalle al cambiar la bodega receptora", () => {
        render(
            <OrdenSalidaForm
                centros={[centroBaron]}
                todosCentros={[centroBaron, centroPuerto]}
                bodegas={[bodegaFarmacia]}
                bodegasDestino={[farmaciaPuerto, aseoPuerto]}
                stocks={lotes}
                centroId="centro-1"
                bodegaId="b1"
            />
        );

        fireEvent.change(screen.getByLabelText(/tipo salida/i), { target: { value: "A Otros Centros" } });
        const destino = screen.getByLabelText(/bodega destino \(centro receptor\)/i);
        fireEvent.change(destino, { target: { value: "b5" } });
        seleccionarLote(0, "LOTE-CLINICO");
        expect(document.querySelector<HTMLInputElement>("input[name='productoId']")).toHaveValue("20");

        fireEvent.change(destino, { target: { value: "b6" } });

        expect(document.querySelector<HTMLInputElement>("input[name='productoId']")).toHaveValue("");
        fireEvent.click(screen.getByRole("combobox", { name: /producto \/ lote disponible/i }));
        expect(screen.getByRole("option", { name: /LOTE-ASEO/ })).toBeInTheDocument();
        expect(screen.queryByRole("option", { name: /LOTE-CLINICO/ })).not.toBeInTheDocument();
    });

    it("no restaura la bodega receptora al salir y volver al flujo intercentros", () => {
        render(
            <OrdenSalidaForm
                centros={[centroBaron]}
                todosCentros={[centroBaron, centroPuerto]}
                bodegas={[bodegaFarmacia]}
                bodegasDestino={[farmaciaPuerto]}
                stocks={lotes}
                centroId="centro-1"
                bodegaId="b1"
            />
        );

        const tipoSalida = screen.getByLabelText(/tipo salida/i);
        fireEvent.change(tipoSalida, { target: { value: "A Otros Centros" } });
        fireEvent.change(screen.getByLabelText(/bodega destino \(centro receptor\)/i), { target: { value: "b5" } });
        expect(screen.getByRole("combobox", { name: /producto \/ lote disponible/i })).toBeInTheDocument();

        fireEvent.change(tipoSalida, { target: { value: "Consumo Interno" } });
        fireEvent.change(tipoSalida, { target: { value: "A Otros Centros" } });

        expect(screen.getByLabelText(/bodega destino \(centro receptor\)/i)).toHaveValue("");
        expect(screen.getByText(/Complete fecha, tipo de salida/i)).toBeInTheDocument();
        expect(screen.queryByRole("combobox", { name: /producto \/ lote disponible/i })).not.toBeInTheDocument();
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
