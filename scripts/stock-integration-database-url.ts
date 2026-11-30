export const DATABASE_URL_INTEGRACION_POR_DEFECTO =
    "mysql://inventario_integration:inventario_integration@127.0.0.1:3309/inventario_integration";

const ERROR_PUERTO = "El puerto publicado de MySQL debe ser un entero entre 1 y 65535.";
const ERROR_DESTINO =
    "DATABASE_URL_INTEGRATION debe apuntar exactamente a MySQL de integración en 127.0.0.1, sin parámetros ni fragmento.";

export function crearDatabaseUrlIntegracion(port: number): string {
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(ERROR_PUERTO);
    }

    const databaseUrl =
        `mysql://inventario_integration:inventario_integration@127.0.0.1:${port}/inventario_integration`;

    return validarDatabaseUrlIntegracion(databaseUrl);
}

export function validarDatabaseUrlIntegracion(databaseUrl: string): string {
    let parsed: URL;

    try {
        parsed = new URL(databaseUrl);
    } catch {
        throw new Error("DATABASE_URL_INTEGRATION no es una URL válida.");
    }

    const esDestinoDedicado = parsed.protocol === "mysql:"
        && parsed.username === "inventario_integration"
        && parsed.password === "inventario_integration"
        && parsed.hostname === "127.0.0.1"
        && Number.isInteger(Number(parsed.port))
        && Number(parsed.port) >= 1
        && Number(parsed.port) <= 65535
        && parsed.pathname === "/inventario_integration"
        && parsed.search === ""
        && parsed.hash === "";

    if (!esDestinoDedicado) {
        throw new Error(ERROR_DESTINO);
    }

    return databaseUrl;
}
