import * as React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const navigationMocks = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), back: vi.fn() }));
const toastMocks = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock("next/navigation", () => ({
    useRouter: () => navigationMocks,
    useSearchParams: () => new URLSearchParams(window.location.search)
}));

vi.mock("sonner", () => ({ toast: toastMocks }));

vi.mock("@/modules/mantenedores/actions/mantenedores.action", () => ({
    crearCentro: vi.fn(),
    editarCentro: vi.fn(),
    toggleEstadoCentro: vi.fn(),
    crearBodega: vi.fn(),
    editarBodega: vi.fn(),
    toggleEstadoBodega: vi.fn(),
    crearUnidad: vi.fn(),
    editarUnidad: vi.fn(),
    toggleEstadoUnidad: vi.fn(),
    crearUsuario: vi.fn(),
    editarUsuario: vi.fn(),
    toggleEstadoUsuario: vi.fn()
}));

import { BodegasTabla } from "@/modules/mantenedores/components/bodegas/bodegas-tabla";
import { CentrosTabla } from "@/modules/mantenedores/components/centros/centros-tabla";
import { MantenedoresTabs } from "@/modules/mantenedores/components/mantenedores-tabs";
import { UnidadesTabla } from "@/modules/mantenedores/components/unidades/unidades-tabla";

describe("Mantenedores CRUD - Componentes UI", () => {
    const mockCentros = [
        { id: "c-1", nombre: "CESFAM Barón", estado: true },
        { id: "c-2", nombre: "CESFAM Esperanza", estado: false }
    ];
    const mockBodegas = [
        { id: "b-1", nombre: "Bodega Farmacia Barón", centroId: "c-1", tipo: "CLINICA" as const, estado: true, centro: mockCentros[0] },
        { id: "b-2", nombre: "Bodega Periférica Esperanza", centroId: "c-2", tipo: "ASEO" as const, estado: false, centro: mockCentros[1] }
    ];
    const mockRoles = [
        { id: "R01", descripcion: "Administrador Central" },
        { id: "R07", descripcion: "Operador de Bodega" }
    ];
    const mockUsuarios = [{
        id: "u-1",
        nombre: "Juan",
        apPaterno: "Perez",
        apMaterno: "Gomez",
        email: "juan@cmvalparaiso.cl",
        telefono: "12345678",
        rolId: "R01",
        centroId: "c-1",
        bodegaId: "b-1",
        estado: true,
        rol: mockRoles[0],
        centro: mockCentros[0],
        bodega: mockBodegas[0],
        encargos: []
    }];
    const mockUnidades = [
        { id: "un-1", descripcion: "Box Médico 1", estado: true },
        { id: "un-2", descripcion: "Vacunatorio Inactivo", estado: false }
    ];

    function tabsElement(): React.ReactElement {
        return (
            <MantenedoresTabs
                centros={mockCentros}
                bodegas={mockBodegas}
                roles={mockRoles}
                usuarios={mockUsuarios}
                unidades={mockUnidades}
                currentUserId="u-1"
            />
        );
    }

    function renderTabs(): ReturnType<typeof render> {
        return render(tabsElement());
    }

    beforeEach(() => {
        vi.clearAllMocks();
        window.history.replaceState({}, "", "/mantenedores");
    });

    describe("MantenedoresTabs", () => {
        it("renderiza tres pestañas y retira la pestaña Bodegas", () => {
            renderTabs();

            expect(screen.getByRole("tab", { name: /usuarios/i })).toBeInTheDocument();
            expect(screen.getByRole("tab", { name: /centros de salud/i })).toBeInTheDocument();
            expect(screen.queryByRole("tab", { name: /^bodegas/i })).not.toBeInTheDocument();
            expect(screen.getByRole("tab", { name: /unidades y servicios/i })).toBeInTheDocument();
        });

        it("normaliza la URL antigua del tab Bodegas hacia Centros", async () => {
            window.history.replaceState({}, "", "/mantenedores?tab=bodegas");
            renderTabs();

            await waitFor(() => {
                expect(navigationMocks.replace).toHaveBeenCalledWith(
                    "/mantenedores?tab=centros",
                    { scroll: false }
                );
            });
            expect(screen.getByText("CESFAM Barón")).toBeInTheDocument();
        });

        it("elimina centroId al cambiar a otro tab", () => {
            window.history.replaceState({}, "", "/mantenedores?tab=centros&centroId=c-1");
            renderTabs();

            fireEvent.click(screen.getByRole("tab", { name: /usuarios/i }));

            expect(navigationMocks.replace).toHaveBeenCalledWith(
                "/mantenedores?tab=usuarios",
                { scroll: false }
            );
        });
    });

    describe("CentrosTabla", () => {
        it("filtra centros y muestra la cantidad de bodegas por centro", () => {
            render(<CentrosTabla centros={mockCentros} bodegas={mockBodegas} onAdministrar={vi.fn()} />);

            const filaBaron = screen.getByText("CESFAM Barón").closest("tr");
            expect(filaBaron).not.toBeNull();
            expect(within(filaBaron as HTMLElement).getByText("1")).toBeInTheDocument();

            fireEvent.change(screen.getByPlaceholderText(/buscar centro por nombre/i), {
                target: { value: "Esperanza" }
            });
            expect(screen.queryByText("CESFAM Barón")).not.toBeInTheDocument();
        });

        it("solicita administrar el centro seleccionado", () => {
            const onAdministrar = vi.fn();
            render(<CentrosTabla centros={mockCentros} bodegas={mockBodegas} onAdministrar={onAdministrar} />);

            fireEvent.click(screen.getByRole("button", { name: "Administrar CESFAM Barón" }));

            expect(onAdministrar).toHaveBeenCalledWith("c-1");
        });

        it("conserva la creación y edición de centros", () => {
            render(<CentrosTabla centros={mockCentros} bodegas={mockBodegas} onAdministrar={vi.fn()} />);

            fireEvent.click(screen.getByRole("button", { name: /nuevo centro/i }));
            expect(screen.getByRole("heading", { name: "Nuevo Centro de Salud" })).toBeInTheDocument();
        });
    });

    describe("Detalle del centro", () => {
        it("abre el detalle agregándolo al historial", () => {
            window.history.replaceState({}, "", "/mantenedores?tab=centros");
            renderTabs();

            fireEvent.click(screen.getByRole("button", { name: "Administrar CESFAM Barón" }));

            expect(navigationMocks.push).toHaveBeenCalledWith(
                "/mantenedores?tab=centros&centroId=c-1",
                { scroll: false }
            );
        });

        it("vuelve con el historial cuando abrió el detalle desde la lista", () => {
            window.history.replaceState({}, "", "/mantenedores?tab=centros");
            const vista = renderTabs();
            fireEvent.click(screen.getByRole("button", { name: "Administrar CESFAM Barón" }));
            window.history.replaceState({}, "", "/mantenedores?tab=centros&centroId=c-1");
            vista.rerender(tabsElement());

            fireEvent.click(screen.getByRole("button", { name: /volver a centros/i }));
            expect(navigationMocks.back).toHaveBeenCalledTimes(1);
            expect(navigationMocks.replace).not.toHaveBeenCalled();
        });

        it("vuelve a la lista sin salir de Mantenedores cuando llegó por enlace directo", () => {
            window.history.replaceState({}, "", "/mantenedores?tab=centros&centroId=c-1&origen=externo");
            renderTabs();

            expect(screen.getByRole("heading", { name: "CESFAM Barón" })).toBeInTheDocument();
            expect(screen.getByText("Bodega Farmacia Barón")).toBeInTheDocument();
            expect(screen.queryByText("Bodega Periférica Esperanza")).not.toBeInTheDocument();

            fireEvent.click(screen.getByRole("button", { name: /volver a centros/i }));
            expect(navigationMocks.replace).toHaveBeenCalledWith(
                "/mantenedores?tab=centros",
                { scroll: false }
            );
            expect(navigationMocks.back).not.toHaveBeenCalled();
        });

        it("vuelve a la lista e informa cuando centroId no existe", async () => {
            window.history.replaceState({}, "", "/mantenedores?tab=centros&centroId=no-existe");
            renderTabs();

            expect(screen.getByText("CESFAM Barón")).toBeInTheDocument();
            await waitFor(() => {
                expect(toastMocks.error).toHaveBeenCalledTimes(1);
                expect(toastMocks.error).toHaveBeenCalledWith(
                    "El centro de salud seleccionado no fue encontrado."
                );
            });
            expect(navigationMocks.replace).toHaveBeenCalledWith(
                "/mantenedores?tab=centros",
                { scroll: false }
            );
        });
    });

    describe("BodegasTabla contextual", () => {
        it("crea una bodega con centro fijo y sin selector de centro", () => {
            render(<BodegasTabla bodegas={[mockBodegas[0]]} centro={mockCentros[0]} />);

            fireEvent.click(screen.getByRole("button", { name: /nueva bodega/i }));

            const dialog = screen.getByRole("dialog");
            expect(within(dialog).getByDisplayValue("c-1")).toHaveAttribute("type", "hidden");
            expect(screen.queryByLabelText(/centro de salud asignado/i)).not.toBeInTheDocument();
            expect(screen.getByLabelText(/tipo de bodega/i)).toHaveValue("CLINICA");
        });

        it("oculta el centro redundante y diferencia estados vacíos", () => {
            const { rerender } = render(
                <BodegasTabla bodegas={[mockBodegas[0]]} centro={mockCentros[0]} />
            );

            expect(screen.queryByRole("columnheader", { name: /centro de salud/i })).not.toBeInTheDocument();
            fireEvent.change(screen.getByPlaceholderText(/buscar bodega/i), { target: { value: "sin coincidencia" } });
            expect(screen.getByText("No se encontraron bodegas con los filtros aplicados.")).toBeInTheDocument();

            rerender(<BodegasTabla bodegas={[]} centro={mockCentros[0]} />);
            expect(screen.getByText("Este centro aún no tiene bodegas.")).toBeInTheDocument();
        });

        it("impide crear o activar bodegas en un centro inactivo pero permite editarlas", () => {
            render(<BodegasTabla bodegas={[mockBodegas[1]]} centro={mockCentros[1]} />);

            expect(screen.getByText(/el centro está inactivo/i)).toBeInTheDocument();
            expect(screen.getByRole("button", { name: /nueva bodega/i })).toBeDisabled();
            expect(screen.getByRole("button", { name: "Activar Bodega Periférica Esperanza" })).toBeDisabled();

            fireEvent.click(screen.getByRole("button", { name: "Editar Bodega Periférica Esperanza" }));
            expect(screen.getByLabelText(/bodega activa/i)).toBeDisabled();
        });
    });

    describe("UnidadesTabla", () => {
        it("mantiene la edición de unidades", () => {
            render(<UnidadesTabla unidades={mockUnidades} />);
            fireEvent.click(screen.getAllByLabelText(/editar/i)[0]);
            expect(screen.getByRole("heading", { name: "Editar Unidad o Servicio" })).toBeInTheDocument();
        });
    });
});
