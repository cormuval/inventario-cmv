import { describe, expect, it } from "vitest";

// scripts
import { validarDatabaseUrlIntegracion } from "../../scripts/stock-integration-database-url";

describe("validarDatabaseUrlIntegracion", () => {
    it.each([
        "mysql://integration:integration@127.0.0.1:3309/inventario_integration",
        "mysql://integration:integration@localhost:3309/inventario_integration",
        "mysql://integration:integration@localhost:3309/inventario_integration?connection_limit=4"
    ])("acepta únicamente destinos locales dedicados: %s", (databaseUrl) => {
        expect(validarDatabaseUrlIntegracion(databaseUrl)).toBe(databaseUrl);
    });

    it.each([
        ["host remoto", "mysql://integration:integration@10.0.0.8:3309/inventario_integration"],
        ["host que solo comienza con localhost", "mysql://integration:integration@localhost.example:3309/inventario_integration"],
        ["puerto local de desarrollo", "mysql://integration:integration@127.0.0.1:3308/inventario_integration"],
        ["puerto omitido", "mysql://integration:integration@127.0.0.1/inventario_integration"],
        ["otro esquema", "mysql://integration:integration@127.0.0.1:3309/inventario"],
        ["path adicional", "mysql://integration:integration@127.0.0.1:3309/inventario_integration/extra"],
        ["protocolo ajeno", "postgresql://integration:integration@127.0.0.1:3309/inventario_integration"]
    ])("rechaza %s antes de ejecutar infraestructura", (_caso, databaseUrl) => {
        expect(() => validarDatabaseUrlIntegracion(databaseUrl)).toThrow(
            "DATABASE_URL_INTEGRATION debe apuntar exactamente a MySQL local 127.0.0.1/localhost:3309/inventario_integration."
        );
    });

    it("rechaza una URL malformada con el mismo contrato fail-closed", () => {
        expect(() => validarDatabaseUrlIntegracion("no-es-una-url")).toThrow(
            "DATABASE_URL_INTEGRATION no es una URL válida."
        );
    });
});
