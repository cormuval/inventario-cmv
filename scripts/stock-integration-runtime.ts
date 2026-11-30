import { randomUUID } from "node:crypto";

const PREFIJO_PROYECTO_INTEGRACION = "inventario-stock-integration";
const TEST_FILE_HARNESS = "src/__tests__/integration/stock-runner-harness.integration.test.ts";
const SALIDA_PUERTO_LOOPBACK = /^(?:127\.0\.0\.1|\[::1\]):([1-9][0-9]{0,4})\r?\n?$/;
const ERROR_PUERTO_PUBLICADO = "No se pudo leer un puerto loopback publicado por Docker Compose.";

type EntornoRunnerIntegracion = Readonly<Record<string, string | undefined>>;

export function crearProyectoIntegracion(runId: string = randomUUID()): string {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(runId)) {
        throw new Error("El identificador de ejecución debe usar letras minúsculas, números o guiones.");
    }

    return `${PREFIJO_PROYECTO_INTEGRACION}-${runId}`;
}

export function crearProyectoRunnerIntegracion(env: EntornoRunnerIntegracion): string {
    const runId = env.STOCK_INTEGRATION_RUN_ID;
    const esHarness = env.STOCK_RUNNER_HARNESS === "1";

    if (runId !== undefined && !esHarness) {
        throw new Error(
            "STOCK_INTEGRATION_RUN_ID solo está permitido en el harness de aislamiento."
        );
    }

    return crearProyectoIntegracion(
        runId === undefined ? randomUUID() : `${runId}-${randomUUID()}`
    );
}

export function seleccionarTestFileIntegracion(env: EntornoRunnerIntegracion): string | undefined {
    const testFile = env.STOCK_INTEGRATION_TEST_FILE;
    const esHarness = env.STOCK_RUNNER_HARNESS === "1";

    if (testFile === undefined && !esHarness) {
        return undefined;
    }
    if (!esHarness || testFile !== TEST_FILE_HARNESS) {
        throw new Error(
            "STOCK_INTEGRATION_TEST_FILE solo permite el worker exacto del harness de aislamiento."
        );
    }

    return TEST_FILE_HARNESS;
}

export function leerPuertoPublicado(output: string): number {
    const coincidencia = output.match(SALIDA_PUERTO_LOOPBACK);
    const puerto = coincidencia === null ? Number.NaN : Number(coincidencia[1]);

    if (!Number.isInteger(puerto) || puerto < 1 || puerto > 65535) {
        throw new Error(ERROR_PUERTO_PUBLICADO);
    }

    return puerto;
}
