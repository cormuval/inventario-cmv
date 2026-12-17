import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// components
import { UserProfileMenu } from "@/shared/components/layout/user-profile-menu";

// utils
import { solicitarCierreSesionManual } from "@/modules/auth/utils/sincronizacion";

// utils
import { obtenerIniciales } from "@/shared/utils/iniciales";

const setTheme = vi.fn();
let theme: string | undefined = "system";

vi.mock("next-themes", () => ({
    useTheme: () => ({ theme, setTheme })
}));

vi.mock("@/modules/auth/utils/sincronizacion", () => ({
    solicitarCierreSesionManual: vi.fn()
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

const ImagenOriginal = window.Image;

class ImagenControlada extends EventTarget {
    static ultima: ImagenControlada | null = null;
    complete = false;
    naturalWidth = 0;
    crossOrigin: string | null = null;
    referrerPolicy = "";
    src = "";

    constructor() {
        super();
        ImagenControlada.ultima = this;
    }
}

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
    beforeEach(() => {
        vi.clearAllMocks();
        theme = "system";
        vi.mocked(solicitarCierreSesionManual).mockResolvedValue(undefined);
    });

    afterEach(() => {
        Object.defineProperty(window, "Image", { configurable: true, writable: true, value: ImagenOriginal });
        ImagenControlada.ultima = null;
    });

    it("muestra el nombre solo desde escritorio y expone todos los datos en el menú", async () => {
        const user = userEvent.setup();
        render(<UserProfileMenu profile={profile} sesionId="sesion-1" />);

        const trigger = screen.getByRole("button", { name: "Abrir perfil de Daniela Soto" });
        expect(trigger).toHaveTextContent("DS");
        expect(screen.getByText("Daniela Soto")).toHaveClass("hidden", "sm:inline");

        await user.click(trigger);

        expect(screen.getByText("daniela.soto@cmvalparaiso.cl")).toBeInTheDocument();
        expect(screen.getByText("Encargada de bodega")).toBeInTheDocument();
        expect(screen.getByText("CESFAM Barón")).toBeInTheDocument();
        expect(screen.getByText("Farmacia (CESFAM Barón)")).toBeInTheDocument();
        expect(screen.getByText("PNAC (CESFAM Barón)")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Claro" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Oscuro" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Sistema" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Cerrar sesión" })).toHaveClass(
            "hover:text-red-800",
            "dark:text-red-300"
        );
    });

    it("muestra el estado vacío cuando no hay bodegas asignadas", async () => {
        const user = userEvent.setup();
        render(<UserProfileMenu profile={{ ...profile, bodegas: [], imagen: null }} sesionId="sesion-1" />);

        await user.click(screen.getByRole("button", { name: "Abrir perfil de Daniela Soto" }));

        expect(screen.getByText("Sin bodegas asociadas")).toBeInTheDocument();
    });

    it("muestra la foto cuando Google la carga correctamente", async () => {
        Object.defineProperty(window, "Image", { configurable: true, writable: true, value: ImagenControlada });
        render(<UserProfileMenu profile={profile} sesionId="sesion-1" />);

        await waitFor(() => expect(ImagenControlada.ultima).not.toBeNull());
        await act(async () => {
            const imagen = ImagenControlada.ultima as ImagenControlada;
            imagen.complete = true;
            imagen.naturalWidth = 96;
            imagen.dispatchEvent(new Event("load"));
        });

        expect(screen.getByRole("img", { name: "Daniela Soto" })).toHaveAttribute("src", profile.imagen);
        expect(screen.queryByText("DS")).not.toBeInTheDocument();
    });

    it("conserva las iniciales cuando falla la foto de Google", async () => {
        Object.defineProperty(window, "Image", { configurable: true, writable: true, value: ImagenControlada });
        render(<UserProfileMenu profile={profile} sesionId="sesion-1" />);

        await waitFor(() => expect(ImagenControlada.ultima).not.toBeNull());
        await act(async () => {
            ImagenControlada.ultima?.dispatchEvent(new Event("error"));
        });

        expect(screen.queryByRole("img", { name: "Daniela Soto" })).not.toBeInTheDocument();
        expect(screen.getByText("DS")).toBeInTheDocument();
    });

    it("mantiene todo el menú desplazable y registra una lista larga de bodegas para navegación por teclado", async () => {
        const user = userEvent.setup();
        const bodegas = Array.from({ length: 12 }, (_, indice) => `Bodega asignada ${indice + 1}`);
        render(<UserProfileMenu profile={{ ...profile, bodegas }} sesionId="sesion-1" />);

        await user.click(screen.getByRole("button", { name: "Abrir perfil de Daniela Soto" }));

        expect(screen.getByRole("dialog", { name: "Perfil de Daniela Soto" })).toHaveClass(
            "max-h-[var(--radix-popover-content-available-height)]",
            "overflow-y-auto"
        );
        const listaBodegas = screen.getByRole("list", { name: "Bodegas asignadas" });
        expect(listaBodegas).toHaveAttribute("tabindex", "0");
        expect(listaBodegas).toHaveFocus();
        expect(screen.getAllByRole("listitem")).toHaveLength(12);
        expect(screen.getByText(bodegas.at(-1) as string)).toBeInTheDocument();
    });

    it.each([
        ["Claro", "light"],
        ["Oscuro", "dark"],
        ["Sistema", "system"]
    ])("cambia a tema %s desde el menú real del perfil", async (label, value) => {
        const user = userEvent.setup();
        render(<UserProfileMenu profile={profile} sesionId="sesion-1" />);

        await user.click(screen.getByRole("button", { name: "Abrir perfil de Daniela Soto" }));
        await user.click(screen.getByRole("button", { name: label }));

        expect(setTheme).toHaveBeenCalledWith(value);
    });

    it("hidrata el perfil con la preferencia inicial definida y marca ese tema como activo", async () => {
        theme = "light";
        const user = userEvent.setup();
        render(<UserProfileMenu profile={profile} sesionId="sesion-1" />);

        await user.click(screen.getByRole("button", { name: "Abrir perfil de Daniela Soto" }));

        const claro = screen.getByRole("button", { name: "Claro" });
        expect(claro).toHaveAttribute("aria-pressed", "true");
        expect(claro).toHaveClass("bg-accent", "ring-1", "ring-primary");
        expect(screen.getByRole("button", { name: "Oscuro" })).toHaveAttribute("aria-pressed", "false");
        expect(screen.getByRole("button", { name: "Sistema" })).toHaveAttribute("aria-pressed", "false");
        expect(screen.getByText("Tema seleccionado")).toBeInTheDocument();
    });

    it("no marca un tema antes de que la preferencia esté disponible durante la hidratación", async () => {
        theme = undefined;
        const user = userEvent.setup();
        render(<UserProfileMenu profile={profile} sesionId="sesion-1" />);

        await user.click(screen.getByRole("button", { name: "Abrir perfil de Daniela Soto" }));

        expect(screen.getByRole("button", { name: "Claro" })).toHaveAttribute("aria-pressed", "false");
        expect(screen.getByRole("button", { name: "Oscuro" })).toHaveAttribute("aria-pressed", "false");
        expect(screen.getByRole("button", { name: "Sistema" })).toHaveAttribute("aria-pressed", "false");
        expect(screen.queryByText("Tema seleccionado")).not.toBeInTheDocument();
    });

    it("ejecuta el cierre de sesión al seleccionar la opción del menú", async () => {
        const user = userEvent.setup();
        render(<UserProfileMenu profile={profile} sesionId="sesion-1" />);

        await user.click(screen.getByRole("button", { name: "Abrir perfil de Daniela Soto" }));
        const opcionCerrarSesion = screen.getByRole("button", { name: "Cerrar sesión" });
        expect(opcionCerrarSesion.closest("form")).toBeNull();
        await user.click(opcionCerrarSesion);

        expect(solicitarCierreSesionManual).toHaveBeenCalledOnce();
    });
});
