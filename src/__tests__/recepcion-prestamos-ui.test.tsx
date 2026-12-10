import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RecepcionPrestamoView } from "@/modules/orden-entrada/components/recepcion-prestamo-view";
import * as actions from "@/modules/orden-entrada/actions/recepcion-prestamos.action";

vi.mock("@/modules/orden-entrada/actions/recepcion-prestamos.action", () => ({
    buscarPrestamoPorCodigoAction: vi.fn(),
    confirmarRecepcionPrestamoAction: vi.fn()
}));

vi.mock("sonner", () => ({
    toast: {
        success: vi.fn(),
        error: vi.fn()
    }
}));

const mockBodegas = [
    { id: "b-pa-1", nombre: "Farmacia Playa Ancha", centroId: "c-pa", tipo: "CLINICA" as const },
    { id: "b-pa-2", nombre: "Vacunatorio Playa Ancha", centroId: "c-pa", tipo: "CLINICA" as const },
    { id: "b-pa-3", nombre: "Aseo Playa Ancha", centroId: "c-pa", tipo: "ASEO" as const }
];

const mockPrestamoDetalle = {
    id: "ord-1",
    codigo: "K94J2Q8",
    centroOrigenNombre: "CESFAM Barón",
    bodegaOrigenNombre: "Farmacia Barón",
    centroDestinoId: "c-pa",
    fechaEmision: "2026-10-25T10:00:00.000Z",
    esDemorado: false,
    detalles: [
        {
            id: "d1",
            productoId: 101,
            productoDescripcion: "Amoxicilina 500mg",
            linea: "Farmacia",
            cantidad: 50,
            lote: "LOT-AMX-2026",
            fechaCaducidad: "2027-04-10T00:00:00.000Z"
        }
    ]
};

describe("RecepcionPrestamoView UI", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("renderiza el buscador por código de 7 caracteres", () => {
        render(<RecepcionPrestamoView bodegasDisponibles={mockBodegas} />);

        expect(screen.getByPlaceholderText("Ej: K94J2Q8")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: /localizar envío/i })).toBeInTheDocument();
    });

    it("muestra los detalles de los productos y formulario de confirmación tras localizar el envío", async () => {
        vi.mocked(actions.buscarPrestamoPorCodigoAction).mockResolvedValue({
            ok: true,
            message: "Localizado",
            prestamo: mockPrestamoDetalle
        });

        const user = userEvent.setup();
        render(<RecepcionPrestamoView bodegasDisponibles={mockBodegas} />);

        const input = screen.getByPlaceholderText("Ej: K94J2Q8");
        await user.type(input, "K94J2Q8");

        const botonBuscar = screen.getByRole("button", { name: /localizar envío/i });
        await user.click(botonBuscar);

        expect(actions.buscarPrestamoPorCodigoAction).toHaveBeenCalledWith("K94J2Q8");
        expect(await screen.findByText(/CESFAM Barón/i)).toBeInTheDocument();
        expect(screen.getByText("K94J2Q8")).toHaveClass("text-foreground");
        expect(screen.getByText("Transferencia en Tránsito")).toHaveClass("text-primary");
        expect(screen.getByText("Amoxicilina 500mg")).toBeInTheDocument();
        expect(screen.getByText("LOT-AMX-2026")).toBeInTheDocument();
        expect(screen.getByText("50")).toBeInTheDocument();
        expect(screen.getByLabelText(/bodega de destino/i)).toHaveClass("bg-background");
        expect(screen.getByPlaceholderText("Ej: Cajas intactas, conforme.")).toHaveClass("bg-background");
        expect(screen.getByRole("button", { name: /confirmar recepción e ingresar a bodega/i })).toBeInTheDocument();
    });

    it("despliega alerta de tránsito demorado si esDemorado es true", async () => {
        vi.mocked(actions.buscarPrestamoPorCodigoAction).mockResolvedValue({
            ok: true,
            message: "Localizado",
            prestamo: {
                ...mockPrestamoDetalle,
                esDemorado: true
            }
        });

        const user = userEvent.setup();
        render(<RecepcionPrestamoView bodegasDisponibles={mockBodegas} />);

        await user.type(screen.getByPlaceholderText("Ej: K94J2Q8"), "K94J2Q8");
        await user.click(screen.getByRole("button", { name: /localizar envío/i }));

        expect(await screen.findByText(/Tránsito Demorado/i)).toBeInTheDocument();
    });

    it("muestra solo bodegas compatibles con todos los productos del préstamo", async () => {
        vi.mocked(actions.buscarPrestamoPorCodigoAction).mockResolvedValue({
            ok: true,
            message: "Localizado",
            prestamo: mockPrestamoDetalle
        });

        const user = userEvent.setup();
        render(<RecepcionPrestamoView bodegasDisponibles={mockBodegas} />);
        await user.type(screen.getByPlaceholderText("Ej: K94J2Q8"), "K94J2Q8");
        await user.click(screen.getByRole("button", { name: /localizar envío/i }));

        const selector = await screen.findByLabelText(/bodega de destino/i);
        expect(within(selector).getByRole("option", { name: "Farmacia Playa Ancha" })).toBeInTheDocument();
        expect(within(selector).queryByRole("option", { name: "Aseo Playa Ancha" })).not.toBeInTheDocument();
    });

    it("descarta la sugerencia incompatible y exige elegir manualmente una bodega compatible", async () => {
        vi.mocked(actions.buscarPrestamoPorCodigoAction).mockResolvedValue({
            ok: true,
            message: "Localizado",
            prestamo: {
                ...mockPrestamoDetalle,
                bodegaDestinoSugeridaId: "b-pa-3"
            }
        });
        vi.mocked(actions.confirmarRecepcionPrestamoAction).mockResolvedValue({
            ok: true,
            message: "Recepcionado"
        });

        const user = userEvent.setup();
        render(<RecepcionPrestamoView bodegasDisponibles={mockBodegas} />);
        await user.type(screen.getByPlaceholderText("Ej: K94J2Q8"), "K94J2Q8");
        await user.click(screen.getByRole("button", { name: /localizar envío/i }));

        const selector = await screen.findByLabelText(/bodega de destino/i);
        const botonConfirmar = screen.getByRole("button", { name: /confirmar recepción e ingresar a bodega/i });

        expect(selector).toHaveValue("");
        expect(within(selector).getByRole("option", { name: /seleccione una bodega/i })).toBeInTheDocument();
        expect(botonConfirmar).toBeDisabled();
        expect(actions.confirmarRecepcionPrestamoAction).not.toHaveBeenCalled();

        await user.selectOptions(selector, "b-pa-1");
        expect(botonConfirmar).toBeEnabled();
        await user.click(screen.getByRole("button", { name: /confirmar recepción e ingresar a bodega/i }));

        expect(selector).toHaveValue("b-pa-1");
        expect(actions.confirmarRecepcionPrestamoAction).toHaveBeenCalledWith(expect.objectContaining({
            bodegaDestinoId: "b-pa-1"
        }));
    });

    it("limpia un destino previo cuando el filtro queda vacío y nunca lo envía", async () => {
        vi.mocked(actions.buscarPrestamoPorCodigoAction).mockResolvedValue({
            ok: true,
            message: "Localizado",
            prestamo: {
                ...mockPrestamoDetalle,
                bodegaDestinoSugeridaId: "b-pa-3"
            }
        });

        const user = userEvent.setup();
        const { container } = render(<RecepcionPrestamoView bodegasDisponibles={[mockBodegas[2]]} />);
        await user.type(screen.getByPlaceholderText("Ej: K94J2Q8"), "K94J2Q8");
        await user.click(screen.getByRole("button", { name: /localizar envío/i }));

        expect(await screen.findByText(/no hay bodegas compatibles con los productos/i)).toBeInTheDocument();
        await act(async () => {
            fireEvent.submit(container.querySelector("form:last-of-type") as HTMLFormElement);
        });

        expect(actions.confirmarRecepcionPrestamoAction).not.toHaveBeenCalled();
    });

    it("distingue la falta de bodegas asignadas de la falta de bodegas compatibles", async () => {
        vi.mocked(actions.buscarPrestamoPorCodigoAction).mockResolvedValue({
            ok: true,
            message: "Localizado",
            prestamo: mockPrestamoDetalle
        });

        const user = userEvent.setup();
        const { rerender } = render(<RecepcionPrestamoView bodegasDisponibles={[]} />);
        await user.type(screen.getByPlaceholderText("Ej: K94J2Q8"), "K94J2Q8");
        await user.click(screen.getByRole("button", { name: /localizar envío/i }));

        expect(await screen.findByText(/no tienes bodegas asignadas o disponibles en el centro/i)).toBeInTheDocument();

        rerender(<RecepcionPrestamoView bodegasDisponibles={[mockBodegas[2]]} />);

        expect(await screen.findByText(/no hay bodegas compatibles con los productos/i)).toBeInTheDocument();
    });
});
