import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// components
import { OrdenSalidaForm } from "@/modules/orden-salida/components/orden-salida-form";

// types
import type { ActionState } from "@/shared/types/action-state";

// utils
import { toDateInputValue } from "@/shared/utils/format";

const estadoAccion = vi.hoisted(() => ({
    actual: { ok: false, message: "" } as ActionState
}));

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
    });

    it("restablece la fecha actual después de registros consecutivos", async () => {
        const centro = { id: "c1", nombre: "CESFAM Barón", estado: true };
        const bodega = { id: "b1", nombre: "Farmacia", centroId: "c1", tipo: "CLINICA" as const, estado: true };
        const { rerender } = render(
            <OrdenSalidaForm centros={[centro]} bodegas={[bodega]} stocks={[]} centroId="c1" bodegaId="b1" />
        );

        fireEvent.change(screen.getByLabelText(/^Fecha$/i), { target: { value: "2026-11-30" } });
        expect(screen.getByLabelText(/^Fecha$/i)).toHaveValue("2026-11-30");

        await act(async () => {
            estadoAccion.actual = { ok: true, message: "Orden de salida registrada.", id: "sal-1" };
            rerender(<OrdenSalidaForm centros={[centro]} bodegas={[bodega]} stocks={[]} centroId="c1" bodegaId="b1" />);
        });

        await waitFor(() => expect(screen.getByLabelText(/^Fecha$/i)).toHaveValue(toDateInputValue()));

        fireEvent.change(screen.getByLabelText(/^Fecha$/i), { target: { value: "2026-11-29" } });
        await act(async () => {
            estadoAccion.actual = { ok: true, message: "Orden de salida registrada.", id: "sal-2" };
            rerender(<OrdenSalidaForm centros={[centro]} bodegas={[bodega]} stocks={[]} centroId="c1" bodegaId="b1" />);
        });

        await waitFor(() => expect(screen.getByLabelText(/^Fecha$/i)).toHaveValue(toDateInputValue()));
    });
});
