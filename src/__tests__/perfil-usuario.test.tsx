import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

// actions
import { cerrarSesion } from "@/modules/auth/actions/auth.action";

// components
import { UserProfileMenu } from "@/shared/components/layout/user-profile-menu";

// utils
import { obtenerIniciales } from "@/shared/utils/iniciales";

vi.mock("next-themes", () => ({
    useTheme: () => ({ theme: "system", setTheme: vi.fn() })
}));

vi.mock("@/modules/auth/actions/auth.action", () => ({
    cerrarSesion: vi.fn()
}));

const profile = {
    nombreCompleto: "Daniela Soto",
    email: "daniela.soto@cmvalparaiso.cl",
    rol: "Encargada de bodega",
    rolId: "R03",
    centro: "CESFAM Barón",
    bodegas: ["Farmacia (CESFAM Barón)", "PNAC (CESFAM Barón)"],
    imagen: "https://example.com/daniela.jpg"
};

describe("obtenerIniciales", () => {
    it.each([
        ["Daniela Soto", "DS"],
        ["  Daniela   Soto  ", "DS"],
        ["Daniela", "D"],
        ["   ", ""]
    ])("convierte %j en %j", (nombre, esperado) => {
        expect(obtenerIniciales(nombre)).toBe(esperado);
    });
});

describe("UserProfileMenu", () => {
    it("muestra el nombre solo desde escritorio y expone todos los datos en el menú", async () => {
        const user = userEvent.setup();
        render(<UserProfileMenu profile={profile} />);

        const trigger = screen.getByRole("button", { name: "Abrir perfil de Daniela Soto" });
        expect(trigger).toHaveTextContent("DS");
        expect(screen.getByText("Daniela Soto")).toHaveClass("hidden", "sm:inline");

        await user.click(trigger);

        expect(screen.getByText("daniela.soto@cmvalparaiso.cl")).toBeInTheDocument();
        expect(screen.getByText("Encargada de bodega")).toBeInTheDocument();
        expect(screen.getByText("CESFAM Barón")).toBeInTheDocument();
        expect(screen.getByText("Farmacia (CESFAM Barón)")).toBeInTheDocument();
        expect(screen.getByText("PNAC (CESFAM Barón)")).toBeInTheDocument();
        expect(screen.getAllByRole("menuitemradio")).toHaveLength(3);
        expect(screen.getByRole("menuitem", { name: "Cerrar sesión" })).toBeInTheDocument();
    });

    it("muestra el estado vacío cuando no hay bodegas asignadas", async () => {
        const user = userEvent.setup();
        render(<UserProfileMenu profile={{ ...profile, bodegas: [], imagen: null }} />);

        await user.click(screen.getByRole("button", { name: "Abrir perfil de Daniela Soto" }));

        expect(screen.getByText("Sin bodegas asociadas")).toBeInTheDocument();
    });

    it("ejecuta el cierre de sesión al seleccionar la opción del menú", async () => {
        const user = userEvent.setup();
        render(<UserProfileMenu profile={profile} />);

        await user.click(screen.getByRole("button", { name: "Abrir perfil de Daniela Soto" }));
        const opcionCerrarSesion = screen.getByRole("menuitem", { name: "Cerrar sesión" });
        expect(opcionCerrarSesion.closest("form")).toBeNull();
        await user.click(opcionCerrarSesion);

        expect(cerrarSesion).toHaveBeenCalledOnce();
    });
});
