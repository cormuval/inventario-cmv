import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { cerrarSesionMock } = vi.hoisted(() => ({ cerrarSesionMock: vi.fn() }));

vi.mock("@/modules/auth/actions/auth.action", () => ({ cerrarSesion: cerrarSesionMock }));

import {
    publicarCierreSesionManual,
    solicitarCierreSesionManual
} from "@/modules/auth/utils/sincronizacion";

class CanalFallaAlPublicar {
    static instancias: CanalFallaAlPublicar[] = [];
    postMessage = vi.fn(() => {
        throw new Error("canal cerrado");
    });
    close = vi.fn();

    constructor(_nombre: string) {
        CanalFallaAlPublicar.instancias.push(this);
    }
}

describe("fallback de sincronización de sesión", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        CanalFallaAlPublicar.instancias = [];
        vi.stubGlobal("BroadcastChannel", CanalFallaAlPublicar);
        cerrarSesionMock.mockResolvedValue(undefined);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("cierra el canal efímero aunque postMessage falle y usa storage", () => {
        const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => undefined);
        const removeItem = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => undefined);

        publicarCierreSesionManual("sesion-A");

        expect(CanalFallaAlPublicar.instancias[0]?.close).toHaveBeenCalledTimes(1);
        expect(setItem).toHaveBeenCalledWith(
            "inventario-aps-inactividad-v1",
            JSON.stringify({ version: 1, sesionId: "sesion-A", tipo: "cierre_manual" })
        );
        expect(removeItem).toHaveBeenCalledWith("inventario-aps-inactividad-v1");
    });

    it("ejecuta logout local seguro si se usa antes de montar el controlador", async () => {
        vi.stubGlobal("BroadcastChannel", undefined);

        await solicitarCierreSesionManual("sesion-A");

        expect(cerrarSesionMock).toHaveBeenCalledTimes(1);
    });
});
