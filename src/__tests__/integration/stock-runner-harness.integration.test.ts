import { access, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { Prisma, PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";

const esHarnessRunner = process.env.STOCK_RUNNER_HARNESS === "1";

async function esperarCondicion(
    condicion: () => Promise<boolean>,
    descripcion: string,
    timeoutMs = 120_000
): Promise<void> {
    const inicio = Date.now();

    while (Date.now() - inicio < timeoutMs) {
        if (await condicion()) {
            return;
        }

        await new Promise((resolve) => setTimeout(resolve, 100));
    }

    throw new Error(`Timeout esperando ${descripcion}.`);
}

describe.runIf(esHarnessRunner)("worker mínimo del runner de integración", () => {
    it("mantiene el ciclo activo o provoca el fallo controlado solicitado", async () => {
        const databaseUrl = process.env.DATABASE_URL;
        const syncDir = process.env.STOCK_RUNNER_SYNC_DIR;
        const runnerId = process.env.STOCK_RUNNER_ID;
        const mode = process.env.STOCK_RUNNER_HARNESS_MODE;

        expect(databaseUrl).toBeTruthy();
        expect(syncDir).toBeTruthy();
        expect(runnerId).toBeTruthy();
        expect(["success", "survivor", "fail", "timeout"]).toContain(mode);

        const client = new PrismaClient({ datasourceUrl: databaseUrl });
        try {
            const versiones = await client.$queryRaw<Array<{ version: string }>>(
                Prisma.sql`SELECT VERSION() AS version`
            );
            expect(versiones[0]?.version).toMatch(/^8\.4\./);
        } finally {
            await client.$disconnect();
        }

        const readyPath = join(syncDir!, `${runnerId}.ready`);
        await writeFile(readyPath, "ready", "utf8");

        if (mode === "success") {
            await esperarCondicion(
                async () => (await readdir(syncDir!)).filter((entry) => entry.endsWith(".ready")).length >= 2,
                "ambos runners concurrentes"
            );
            return;
        }

        if (mode === "survivor") {
            const releasePath = join(syncDir!, "release-survivor");
            await esperarCondicion(async () => {
                try {
                    await access(releasePath);
                    return true;
                } catch {
                    return false;
                }
            }, "la liberación del runner sobreviviente");
            return;
        }

        if (mode === "timeout") {
            await esperarCondicion(async () => false, "la terminación externa del runner");
            return;
        }

        await esperarCondicion(async () => {
            try {
                await access(join(syncDir!, "survivor.ready"));
                return true;
            } catch {
                return false;
            }
        }, "el runner sobreviviente");
        throw new Error("Fallo controlado del harness de aislamiento.");
    }, 180_000);
});
