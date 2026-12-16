import { describe, expect, it } from "vitest";

import { authConfig } from "@/auth.config";
import { CODIGO_CIERRE_SESION, RUTA_INICIO, RUTA_LOGIN } from "@/config/auth";

type AuthorizedCallback = NonNullable<NonNullable<typeof authConfig.callbacks>["authorized"]>;

const autorizado = authConfig.callbacks?.authorized as AuthorizedCallback;

function request(href: string): Parameters<AuthorizedCallback>[0]["request"] {
    return { nextUrl: new URL(href) } as Parameters<AuthorizedCallback>[0]["request"];
}

describe("middleware de sesiones persistentes", () => {
    it("deja cargar el login con una causa de cierre aunque el JWT heredado aún tenga usuario", () => {
        const resultado = autorizado({
            auth: { user: { id: "usuario-1" } },
            request: request(
                `http://localhost${RUTA_LOGIN}?error=${CODIGO_CIERRE_SESION.INACTIVIDAD}`
            )
        });

        expect(resultado).toBe(true);
    });

    it("deja cargar el login para una sesión persistente revocada sin rebote a inicio", () => {
        const resultado = autorizado({
            auth: { user: { id: "usuario-1" } },
            request: request(
                `http://localhost${RUTA_LOGIN}?error=${CODIGO_CIERRE_SESION.INVALIDA}`
            )
        });

        expect(resultado).toBe(true);
    });

    it("mantiene la redirección de una sesión vigente que visita el login sin causa de cierre", () => {
        const resultado = autorizado({
            auth: { user: { id: "usuario-1" } },
            request: request(`http://localhost${RUTA_LOGIN}`)
        });

        expect(resultado).toBeInstanceOf(Response);
        expect((resultado as Response).headers.get("location")).toBe(
            `http://localhost${RUTA_INICIO}`
        );
    });
});
