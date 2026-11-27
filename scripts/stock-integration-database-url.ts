export const DATABASE_URL_INTEGRACION_POR_DEFECTO =
    "mysql://inventario_integration:inventario_integration@127.0.0.1:3309/inventario_integration";

export function validarDatabaseUrlIntegracion(databaseUrl: string): string {
    let parsed: URL;

    try {
        parsed = new URL(databaseUrl);
    } catch {
        throw new Error("DATABASE_URL_INTEGRATION no es una URL válida.");
    }

    const esHostLocal = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
    const esDestinoDedicado = parsed.protocol === "mysql:"
        && esHostLocal
        && parsed.port === "3309"
        && parsed.pathname === "/inventario_integration"
        && parsed.search === ""
        && parsed.hash === "";

    if (!esDestinoDedicado) {
        throw new Error(
            "DATABASE_URL_INTEGRATION debe apuntar exactamente a MySQL local 127.0.0.1/localhost:3309/inventario_integration."
        );
    }

    return databaseUrl;
}
