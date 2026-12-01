import type { Prisma } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

// lib
import {
    bloquearBodegasPorId,
    bloquearCentroPorId,
    bloquearYValidarAcreditaciones,
    validarCentrosBodegasBloqueadas
} from "@/shared/lib/compatibilidad-stock-transaccional";

interface ConsultaSql {
    strings: readonly string[];
    values: readonly unknown[];
}

function crearTransaccion(...resultados: unknown[]): {
    tx: Prisma.TransactionClient;
    queryRaw: ReturnType<typeof vi.fn>;
} {
    const queryRaw = vi.fn();

    for (const resultado of resultados) {
        queryRaw.mockResolvedValueOnce(resultado);
    }

    return {
        tx: { $queryRaw: queryRaw } as unknown as Prisma.TransactionClient,
        queryRaw
    };
}

function obtenerConsulta(queryRaw: ReturnType<typeof vi.fn>, indice: number): ConsultaSql {
    return queryRaw.mock.calls[indice][0] as ConsultaSql;
}

describe("compatibilidad de stock transaccional", () => {
    it("bloquea el centro por ID y normaliza su estado", async () => {
        const { tx, queryRaw } = crearTransaccion([{ estado: 1 }]);

        await expect(bloquearCentroPorId(tx, "centro-a")).resolves.toEqual({ estado: true });

        const consulta = obtenerConsulta(queryRaw, 0);
        expect(consulta.strings.join("?").trim()).toMatch(/FOR UPDATE$/);
        expect(consulta.strings.join("?")).not.toContain("centro-a");
        expect(consulta.values).toEqual(["centro-a"]);
    });

    it("rechaza cuando el centro que se intenta bloquear no existe", async () => {
        const { tx } = crearTransaccion([]);

        await expect(bloquearCentroPorId(tx, "centro-ausente")).rejects.toThrow(
            "El centro de salud no existe."
        );
    });

    it("bloquea una sola vez las bodegas deduplicadas y ordenadas mediante parámetros", async () => {
        const { tx, queryRaw } = crearTransaccion([
            { id: "bodega-a", centroId: "centro-a", tipo: "CLINICA", estado: true },
            { id: "bodega-b", centroId: "centro-b", tipo: "ASEO", estado: true },
            { id: "bodega-c", centroId: "centro-c", tipo: "CLINICA", estado: true }
        ]);

        const bodegas = await bloquearBodegasPorId(tx, ["bodega-c", "bodega-a", "bodega-b", "bodega-a"]);

        expect(bodegas).toEqual(new Map([
            ["bodega-a", { centroId: "centro-a", tipo: "CLINICA", estado: true }],
            ["bodega-b", { centroId: "centro-b", tipo: "ASEO", estado: true }],
            ["bodega-c", { centroId: "centro-c", tipo: "CLINICA", estado: true }]
        ]));
        expect(queryRaw).toHaveBeenCalledTimes(1);

        const consulta = obtenerConsulta(queryRaw, 0);
        expect(consulta.strings.join("?").trim()).toMatch(/FOR UPDATE$/);
        expect(consulta.strings.join("?")).toContain("ID_Centro");
        expect(consulta.strings.join("?")).not.toContain("bodega-a");
        expect(consulta.strings.join("?")).not.toContain("bodega-b");
        expect(consulta.strings.join("?")).not.toContain("bodega-c");
        expect(consulta.values).toEqual(["bodega-a", "bodega-b", "bodega-c"]);
    });

    it("rechaza cuando una bodega bloqueada ya no existe", async () => {
        const { tx } = crearTransaccion([{ id: "bodega-existente", tipo: "CLINICA", estado: true }]);

        await expect(bloquearBodegasPorId(tx, ["bodega-existente", "bodega-ausente"])).rejects.toThrow(
            "La bodega no existe."
        );
    });

    it("rechaza por defecto cuando una bodega bloqueada está inactiva", async () => {
        const { tx } = crearTransaccion([{ id: "bodega-inactiva", tipo: "CLINICA", estado: false }]);

        await expect(bloquearBodegasPorId(tx, ["bodega-inactiva"])).rejects.toThrow(
            "La bodega está inactiva."
        );
    });

    it("permite bloquear una bodega inactiva solo con la opción explícita", async () => {
        const { tx } = crearTransaccion([{ id: "bodega-inactiva", tipo: "CLINICA", estado: false }]);

        await expect(
            bloquearBodegasPorId(tx, ["bodega-inactiva"], { permitirInactivas: true })
        ).resolves.toEqual(new Map([["bodega-inactiva", { tipo: "CLINICA", estado: false }]]));
    });

    it("relee una sola vez las líneas de todos los productos acreditados y devuelve esa instantánea", async () => {
        const { tx, queryRaw } = crearTransaccion(
            [
                { id: "bodega-clinica", tipo: "CLINICA", estado: true },
                { id: "bodega-aseo", tipo: "ASEO", estado: true }
            ],
            [
                { id: 10, linea: "CLINICO" },
                { id: 20, linea: "ASEO" },
                { id: 30, linea: "FARMACIA" }
            ]
        );

        const productos = await bloquearYValidarAcreditaciones(tx, [
            { bodegaId: "bodega-clinica", productoIds: [30, 10, 30] },
            { bodegaId: "bodega-aseo", productoIds: [20] }
        ]);

        expect(productos).toEqual(new Map([
            [10, { linea: "CLINICO" }],
            [20, { linea: "ASEO" }],
            [30, { linea: "FARMACIA" }]
        ]));
        expect(queryRaw).toHaveBeenCalledTimes(2);
        expect(obtenerConsulta(queryRaw, 1).values).toEqual([10, 20, 30]);
    });

    it("rechaza toda una acreditación mixta si una línea es incompatible", async () => {
        const { tx, queryRaw } = crearTransaccion(
            [{ id: "bodega-clinica", tipo: "CLINICA", estado: true }],
            [
                { id: 10, linea: "CLINICO" },
                { id: 20, linea: "ASEO" }
            ]
        );

        await expect(
            bloquearYValidarAcreditaciones(tx, [{ bodegaId: "bodega-clinica", productoIds: [10, 20, 10] }])
        ).rejects.toThrow("Los productos de aseo solo pueden ingresarse en bodegas de aseo.");
        expect(queryRaw).toHaveBeenCalledTimes(2);
        expect(obtenerConsulta(queryRaw, 1).values).toEqual([10, 20]);
    });

    it("rechaza si una bodega bloqueada fue movida fuera del centro esperado", () => {
        const bodegas = new Map([
            ["bodega-origen", { centroId: "centro-nuevo", tipo: "CLINICA" as const, estado: true }]
        ]);

        expect(() => validarCentrosBodegasBloqueadas(bodegas, {
            "bodega-origen": "centro-original"
        })).toThrow("La bodega seleccionada ya no pertenece al centro esperado.");
    });

    it("acepta varias bodegas bloqueadas cuando cada una conserva su centro esperado", () => {
        const bodegas = new Map([
            ["bodega-origen", { centroId: "centro-a", tipo: "CLINICA" as const, estado: true }],
            ["bodega-destino", { centroId: "centro-b", tipo: "ASEO" as const, estado: true }]
        ]);

        expect(() => validarCentrosBodegasBloqueadas(bodegas, {
            "bodega-origen": "centro-a",
            "bodega-destino": "centro-b"
        })).not.toThrow();
    });
});
