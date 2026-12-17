import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

// components
import { AppSidebarShell } from "@/shared/components/layout/app-sidebar-shell";
import { aplanarMenu, construirMenu, esRutaActiva } from "@/shared/components/layout/menu";
import { solicitarCierreSesionManual } from "@/modules/auth/utils/sincronizacion";

vi.mock("next/navigation", () => ({
    usePathname: () => "/salidas/registros"
}));

vi.mock("@/modules/auth/actions/auth.action", () => ({
    cerrarSesion: vi.fn()
}));
vi.mock("@/modules/auth/components/control-inactividad-sesion", () => ({
    ControlInactividadSesion: ({ children }: { children?: ReactNode }) => <>{children}</>
}));
vi.mock("@/modules/auth/utils/sincronizacion", () => ({
    solicitarCierreSesionManual: vi.fn().mockResolvedValue(undefined)
}));
vi.mock("next-themes", () => ({
    useTheme: () => ({ theme: "dark", setTheme: vi.fn() })
}));

function hrefs(rolId: string): string[] {
    return aplanarMenu(construirMenu(rolId)).map((item) => item.href);
}

const estadoActividad = {
    sesionId: "sesion-1",
    servidorAhoraMs: Date.now(),
    ultimaActividadMs: Date.now(),
    inactividadExpiraEnMs: Date.now() + 1_800_000,
    absolutaExpiraEnMs: Date.now() + 28_800_000
};

describe("construirMenu", () => {
    it("agrupa entrada y salida con sus subopciones para el Administrador", () => {
        const menu = construirMenu("R01");
        const grupos = menu.filter((item) => item.tipo === "grupo");

        expect(grupos.map((grupo) => grupo.label)).toEqual(["Gestión de entrada", "Gestión de salida"]);
        expect(hrefs("R01")).toEqual([
            "/",
            "/stock",
            "/productos",
            "/entradas/nueva",
            "/entradas/registros",
            "/salidas/nueva",
            "/salidas/registros",
            "/salidas/por-producto",
            "/pedidos",
            "/reporte",
            "/mantenedores",
            "/auditoria"
        ]);
    });

    it("oculta 'Nueva…' a quien no puede registrar y Auditoría a quien no es R01", () => {
        expect(hrefs("R02")).not.toContain("/entradas/nueva");
        expect(hrefs("R02")).not.toContain("/salidas/nueva");
        expect(hrefs("R02")).not.toContain("/auditoria");
        expect(hrefs("R06")).toContain("/entradas/nueva");
        expect(hrefs("R06")).not.toContain("/salidas/nueva");
    });

    it("muestra 'Salidas por producto' a todos los roles", () => {
        expect(hrefs("R02")).toContain("/salidas/por-producto");
        expect(hrefs("R06")).toContain("/salidas/por-producto");
    });
});

describe("esRutaActiva", () => {
    it("marca la ruta exacta y sus subrutas, pero Resumen solo en '/'", () => {
        expect(esRutaActiva("/salidas/registros", "/salidas/registros")).toBe(true);
        expect(esRutaActiva("/stock/algo", "/stock")).toBe(true);
        expect(esRutaActiva("/stocks", "/stock")).toBe(false);
        expect(esRutaActiva("/stock", "/")).toBe(false);
        expect(esRutaActiva("/", "/")).toBe(true);
    });
});

describe("AppSidebarShell", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubGlobal("BroadcastChannel", undefined);
        vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => undefined);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it("muestra los encabezados de grupo y marca la subopción activa", () => {
        render(
            <AppSidebarShell
                profile={{
                    nombreCompleto: "Encargado Centro",
                    email: "encargado@cmvalparaiso.cl",
                    rol: "Encargado Centro",
                    rolId: "R02",
                    centro: "CESFAM Barón",
                    bodegas: [],
                    imagen: null
                }}
                estadoActividad={estadoActividad}
            >
                <div>Contenido</div>
            </AppSidebarShell>
        );

        expect(screen.getByText("Gestión de entrada")).toBeInTheDocument();
        expect(screen.getByText("Gestión de salida")).toBeInTheDocument();
        expect(screen.queryByText("Nueva salida")).not.toBeInTheDocument();
        expect(screen.getAllByRole("link", { name: "Registros de salida" })[0]).toHaveClass("bg-teal-600");
    });

    it("conserva el perfil y el tema, y coordina el cierre manual desde el menú vigente", async () => {
        const user = userEvent.setup();
        render(
            <AppSidebarShell
                profile={{
                    nombreCompleto: "Encargado Centro",
                    email: "encargado@cmvalparaiso.cl",
                    rol: "Encargado Centro",
                    rolId: "R02",
                    centro: "CESFAM Barón",
                    bodegas: [],
                    imagen: null
                }}
                estadoActividad={estadoActividad}
            >
                <div>Contenido</div>
            </AppSidebarShell>
        );

        expect(screen.getByRole("button", { name: "Abrir perfil de Encargado Centro" })).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Cerrar sesion" })).not.toBeInTheDocument();

        await user.click(screen.getByRole("button", { name: "Abrir perfil de Encargado Centro" }));
        expect(screen.getByText("encargado@cmvalparaiso.cl")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Oscuro" })).toHaveAttribute("aria-pressed", "true");
        await user.click(screen.getByRole("button", { name: "Cerrar sesión" }));

        expect(solicitarCierreSesionManual).toHaveBeenCalledOnce();
    });
});
