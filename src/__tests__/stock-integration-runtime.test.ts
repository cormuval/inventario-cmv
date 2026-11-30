import { describe, expect, it } from "vitest";

// scripts
import {
    crearProyectoIntegracion,
    leerPuertoPublicado
} from "../../scripts/stock-integration-runtime";

describe("crearProyectoIntegracion", () => {
    it("crea proyectos distintos para ejecuciones concurrentes", () => {
        const primerProyecto = crearProyectoIntegracion();
        const segundoProyecto = crearProyectoIntegracion();

        expect(primerProyecto).toMatch(/^inventario-stock-integration-[a-z0-9-]+$/);
        expect(segundoProyecto).toMatch(/^inventario-stock-integration-[a-z0-9-]+$/);
        expect(segundoProyecto).not.toBe(primerProyecto);
    });

    it("incorpora el identificador de ejecución entregado", () => {
        expect(crearProyectoIntegracion("run-seguro-01")).toBe(
            "inventario-stock-integration-run-seguro-01"
        );
    });
});

describe("leerPuertoPublicado", () => {
    it.each([
        ["IPv4 loopback", "127.0.0.1:49152\n", 49152],
        ["IPv6 loopback", "[::1]:49153\n", 49153]
    ])("lee una publicación %s", (_caso, salida, puerto) => {
        expect(leerPuertoPublicado(salida)).toBe(puerto);
    });

    it.each([
        ["interfaz pública", "0.0.0.0:49152\n"],
        ["host remoto", "192.168.1.8:49152\n"],
        ["sin puerto", "127.0.0.1\n"],
        ["puerto cero", "127.0.0.1:0\n"],
        ["puerto fuera de rango", "127.0.0.1:65536\n"],
        ["dos publicaciones", "127.0.0.1:49152\n127.0.0.1:49153\n"]
    ])("rechaza una salida con %s", (_caso, salida) => {
        expect(() => leerPuertoPublicado(salida)).toThrow(
            "No se pudo leer un puerto loopback publicado por Docker Compose."
        );
    });
});
