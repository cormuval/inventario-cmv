import { describe, expect, it } from "vitest";

import { mensajeDeError } from "@/modules/auth/utils/mensajes";

describe("mensajes de autenticación", () => {
    it("muestra el mensaje exacto de cierre por inactividad", () => {
        expect(mensajeDeError("sesion_inactividad")).toBe(
            "Tu sesión se cerró por inactividad. Vuelve a iniciar sesión para continuar."
        );
    });

    it("muestra el mensaje exacto de duración máxima", () => {
        expect(mensajeDeError("sesion_duracion_maxima")).toBe(
            "Tu sesión alcanzó su duración máxima. Vuelve a iniciar sesión para continuar."
        );
    });
});
