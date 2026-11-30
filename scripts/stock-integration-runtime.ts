import { randomUUID } from "node:crypto";

const PREFIJO_PROYECTO_INTEGRACION = "inventario-stock-integration";
const SALIDA_PUERTO_LOOPBACK = /^(?:127\.0\.0\.1|\[::1\]):([1-9][0-9]{0,4})\r?\n?$/;
const ERROR_PUERTO_PUBLICADO = "No se pudo leer un puerto loopback publicado por Docker Compose.";

export function crearProyectoIntegracion(runId: string = randomUUID()): string {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(runId)) {
        throw new Error("El identificador de ejecución debe usar letras minúsculas, números o guiones.");
    }

    return `${PREFIJO_PROYECTO_INTEGRACION}-${runId}`;
}

export function leerPuertoPublicado(output: string): number {
    const coincidencia = output.match(SALIDA_PUERTO_LOOPBACK);
    const puerto = coincidencia === null ? Number.NaN : Number(coincidencia[1]);

    if (!Number.isInteger(puerto) || puerto < 1 || puerto > 65535) {
        throw new Error(ERROR_PUERTO_PUBLICADO);
    }

    return puerto;
}
