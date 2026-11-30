import { describe, expect, it } from "vitest";

// scripts
import {
    crearProyectoIntegracion,
    crearProyectoRunnerIntegracion,
    leerPuertoPublicado,
    seleccionarTestFileIntegracion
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

describe("crearProyectoRunnerIntegracion", () => {
    it("mantiene proyectos únicos aunque dos harness usen el mismo identificador", () => {
        const env = {
            STOCK_RUNNER_HARNESS: "1",
            STOCK_INTEGRATION_RUN_ID: "runner-repetido"
        };
        const primerProyecto = crearProyectoRunnerIntegracion(env);
        const segundoProyecto = crearProyectoRunnerIntegracion(env);

        expect(primerProyecto).toMatch(
            /^inventario-stock-integration-runner-repetido-[0-9a-f-]{36}$/
        );
        expect(segundoProyecto).toMatch(
            /^inventario-stock-integration-runner-repetido-[0-9a-f-]{36}$/
        );
        expect(segundoProyecto).not.toBe(primerProyecto);
    });

    it("rechaza el override fuera del harness", () => {
        expect(() => crearProyectoRunnerIntegracion({
            STOCK_INTEGRATION_RUN_ID: "runner-compartido"
        })).toThrow(
            "STOCK_INTEGRATION_RUN_ID solo está permitido en el harness de aislamiento."
        );
    });
});

describe("seleccionarTestFileIntegracion", () => {
    const harnessFile = "src/__tests__/integration/stock-runner-harness.integration.test.ts";

    it("acepta únicamente el worker exacto dentro del harness", () => {
        expect(seleccionarTestFileIntegracion({
            STOCK_RUNNER_HARNESS: "1",
            STOCK_INTEGRATION_TEST_FILE: harnessFile
        })).toBe(harnessFile);
        expect(seleccionarTestFileIntegracion({})).toBeUndefined();
    });

    it.each([
        ["opción de CLI", "--help", "1"],
        ["traversal", "../stock-runner-harness.integration.test.ts", "1"],
        ["ruta absoluta", "C:/tmp/stock-runner-harness.integration.test.ts", "1"],
        ["orquestador recursivo", "src/__tests__/integration/stock-runner-aislamiento.integration.test.ts", "1"],
        ["harness sin worker", undefined, "1"],
        ["worker fuera del harness", harnessFile, undefined]
    ])("rechaza %s", (_caso, testFile, harness) => {
        expect(() => seleccionarTestFileIntegracion({
            STOCK_RUNNER_HARNESS: harness,
            STOCK_INTEGRATION_TEST_FILE: testFile
        })).toThrow(
            "STOCK_INTEGRATION_TEST_FILE solo permite el worker exacto del harness de aislamiento."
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
