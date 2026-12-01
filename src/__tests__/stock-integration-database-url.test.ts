import { describe, expect, it } from "vitest";

// scripts
import {
    crearDatabaseUrlIntegracion,
    validarDatabaseUrlIntegracion
} from "../../scripts/stock-integration-database-url";

describe("crearDatabaseUrlIntegracion", () => {
    it("construye una URL de integración local para el puerto publicado", () => {
        expect(crearDatabaseUrlIntegracion(49152)).toBe(
            "mysql://inventario_integration:inventario_integration@127.0.0.1:49152/inventario_integration"
        );
    });

    it.each([0, -1, 65536, 49152.5, Number.NaN])(
        "rechaza el puerto publicado inseguro: %s",
        (puerto) => {
            expect(() => crearDatabaseUrlIntegracion(puerto)).toThrow(
                "El puerto publicado de MySQL debe ser un entero entre 1 y 65535."
            );
        }
    );
});

describe("validarDatabaseUrlIntegracion", () => {
    it.each([
        "mysql://inventario_integration:inventario_integration@127.0.0.1:3309/inventario_integration",
        "mysql://inventario_integration:inventario_integration@127.0.0.1:49152/inventario_integration"
    ])("acepta únicamente destinos locales de integración: %s", (databaseUrl) => {
        expect(validarDatabaseUrlIntegracion(databaseUrl)).toBe(databaseUrl);
    });

    it.each([
        ["host remoto", "mysql://inventario_integration:inventario_integration@10.0.0.8:49152/inventario_integration"],
        ["localhost", "mysql://inventario_integration:inventario_integration@localhost:49152/inventario_integration"],
        ["host que solo comienza con localhost", "mysql://inventario_integration:inventario_integration@localhost.example:49152/inventario_integration"],
        ["puerto omitido", "mysql://inventario_integration:inventario_integration@127.0.0.1/inventario_integration"],
        ["otro esquema", "mysql://inventario_integration:inventario_integration@127.0.0.1:49152/inventario"],
        ["path adicional", "mysql://inventario_integration:inventario_integration@127.0.0.1:49152/inventario_integration/extra"],
        ["protocolo ajeno", "postgresql://inventario_integration:inventario_integration@127.0.0.1:49152/inventario_integration"],
        ["usuario distinto", "mysql://otro:inventario_integration@127.0.0.1:49152/inventario_integration"],
        ["socket Unix", "mysql://inventario_integration:inventario_integration@127.0.0.1:49152/inventario_integration?socket=%2Ftmp%2Fmysql.sock"],
        ["fragmento", "mysql://inventario_integration:inventario_integration@127.0.0.1:49152/inventario_integration#integration"]
    ])("rechaza %s antes de ejecutar infraestructura", (_caso, databaseUrl) => {
        expect(() => validarDatabaseUrlIntegracion(databaseUrl)).toThrow(
            "DATABASE_URL_INTEGRATION debe apuntar exactamente a MySQL de integración en 127.0.0.1, sin parámetros ni fragmento."
        );
    });

    it("rechaza una URL malformada con el mismo contrato fail-closed", () => {
        expect(() => validarDatabaseUrlIntegracion("no-es-una-url")).toThrow(
            "DATABASE_URL_INTEGRATION no es una URL válida."
        );
    });
});
