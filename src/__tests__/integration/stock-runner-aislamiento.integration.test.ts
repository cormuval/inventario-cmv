import { spawn } from "node:child_process";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { afterEach, describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);
const runtimePrefix = "STOCK_INTEGRATION_RUNTIME ";
const proyectosCreados = new Set<string>();

interface RunnerResult {
    code: number | null;
    output: string;
}

interface RuntimeInfo {
    projectName: string;
    port: number;
}

function iniciarRunner(input: {
    runId: string;
    runnerId: string;
    mode: "success" | "survivor" | "fail";
    syncDir: string;
}): Promise<RunnerResult> {
    const command = "npx";
    const args = ["tsx", "scripts/run-stock-integration-tests.ts"];
    const executable = process.platform === "win32"
        ? (process.env.ComSpec ?? "cmd.exe")
        : command;
    const executableArgs = process.platform === "win32"
        ? ["/d", "/s", "/c", [command, ...args].join(" ")]
        : args;
    const child = spawn(executable, executableArgs, {
        cwd: process.cwd(),
        env: {
            ...process.env,
            STOCK_INTEGRATION_RUN_ID: input.runId,
            STOCK_INTEGRATION_TEST_FILE:
                "src/__tests__/integration/stock-runner-harness.integration.test.ts",
            STOCK_RUNNER_HARNESS: "1",
            STOCK_RUNNER_HARNESS_MODE: input.mode,
            STOCK_RUNNER_ID: input.runnerId,
            STOCK_RUNNER_SYNC_DIR: input.syncDir
        },
        shell: false,
        stdio: ["ignore", "pipe", "pipe"]
    });
    let output = "";

    child.stdout.on("data", (chunk: Buffer) => {
        output += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
        output += chunk.toString();
    });

    return new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("exit", (code) => resolve({ code, output }));
    });
}

function leerRuntime(output: string): RuntimeInfo | null {
    const line = output
        .split(/\r?\n/)
        .find((candidate) => candidate.startsWith(runtimePrefix));

    if (!line) {
        return null;
    }

    return JSON.parse(line.slice(runtimePrefix.length)) as RuntimeInfo;
}

async function esperarArchivo(path: string, timeoutMs = 120_000): Promise<void> {
    const inicio = Date.now();

    while (Date.now() - inicio < timeoutMs) {
        try {
            await access(path);
            return;
        } catch {
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
    }

    throw new Error(`Timeout esperando el archivo ${path}.`);
}

async function listarRecursosProyecto(projectName: string): Promise<string[]> {
    const filtros = [
        ["ps", "-a", "--filter", `label=com.docker.compose.project=${projectName}`, "--quiet"],
        ["network", "ls", "--filter", `label=com.docker.compose.project=${projectName}`, "--quiet"],
        ["volume", "ls", "--filter", `label=com.docker.compose.project=${projectName}`, "--quiet"]
    ] as const;
    const salidas = await Promise.all(filtros.map(async (args) => {
        const { stdout } = await execFileAsync("docker", args, { encoding: "utf8" });
        return stdout.trim();
    }));

    return salidas.filter(Boolean);
}

async function listarContenedoresActivosProyecto(projectName: string): Promise<string[]> {
    const { stdout } = await execFileAsync("docker", [
        "ps",
        "--filter",
        `label=com.docker.compose.project=${projectName}`,
        "--quiet"
    ], { encoding: "utf8" });

    return stdout.trim().split(/\r?\n/).filter(Boolean);
}

async function limpiarProyecto(projectName: string): Promise<void> {
    await execFileAsync("docker", [
        "compose",
        "-p",
        projectName,
        "-f",
        "docker-compose.integration.yml",
        "down",
        "-v",
        "--remove-orphans"
    ], { encoding: "utf8" });
}

afterEach(async () => {
    await Promise.allSettled([...proyectosCreados].map(limpiarProyecto));
    proyectosCreados.clear();
});

describe.skipIf(process.env.STOCK_INTEGRATION_TESTS === "1")(
    "aislamiento del runner MySQL de integración",
    () => {
        it("ejecuta dos ciclos simultáneos con proyectos y puertos distintos y sin residuos", async () => {
            const syncDir = await mkdtemp(join(tmpdir(), "stock-runner-success-"));
            const runIds = [`success-a-${randomUUID()}`, `success-b-${randomUUID()}`];
            const expectedProjects = runIds.map((runId) => `inventario-stock-integration-${runId}`);
            expectedProjects.forEach((project) => proyectosCreados.add(project));

            try {
                const results = await Promise.all([
                    iniciarRunner({ runId: runIds[0], runnerId: "success-a", mode: "success", syncDir }),
                    iniciarRunner({ runId: runIds[1], runnerId: "success-b", mode: "success", syncDir })
                ]);

                expect(results.map((result) => result.code), results.map((result) => result.output).join("\n"))
                    .toEqual([0, 0]);
                const runtimes = results.map((result) => leerRuntime(result.output));
                expect(runtimes).toEqual([
                    { projectName: expectedProjects[0], port: expect.any(Number) },
                    { projectName: expectedProjects[1], port: expect.any(Number) }
                ]);
                expect(runtimes[0]?.port).not.toBe(runtimes[1]?.port);
                expect(await Promise.all(expectedProjects.map(listarRecursosProyecto))).toEqual([[], []]);
            } finally {
                await rm(syncDir, { recursive: true, force: true });
            }
        }, 300_000);

        it("un fallo limpia solo su proyecto y deja activo el ciclo concurrente", async () => {
            const syncDir = await mkdtemp(join(tmpdir(), "stock-runner-failure-"));
            const survivorRunId = `survivor-${randomUUID()}`;
            const failingRunId = `failing-${randomUUID()}`;
            const survivorProject = `inventario-stock-integration-${survivorRunId}`;
            const failingProject = `inventario-stock-integration-${failingRunId}`;
            proyectosCreados.add(survivorProject);
            proyectosCreados.add(failingProject);
            let survivorPromise: Promise<RunnerResult> | undefined;

            try {
                survivorPromise = iniciarRunner({
                    runId: survivorRunId,
                    runnerId: "survivor",
                    mode: "survivor",
                    syncDir
                });
                await esperarArchivo(join(syncDir, "survivor.ready"));
                const failingResult = await iniciarRunner({
                    runId: failingRunId,
                    runnerId: "failing",
                    mode: "fail",
                    syncDir
                });

                expect(failingResult.code).not.toBe(0);
                expect(leerRuntime(failingResult.output)).toEqual({
                    projectName: failingProject,
                    port: expect.any(Number)
                });
                expect(await listarRecursosProyecto(failingProject)).toEqual([]);
                expect(await listarContenedoresActivosProyecto(survivorProject)).not.toEqual([]);

                await writeFile(join(syncDir, "release-survivor"), "release", "utf8");
                const survivorResult = await survivorPromise;
                expect(survivorResult.code, survivorResult.output).toBe(0);
                expect(leerRuntime(survivorResult.output)).toEqual({
                    projectName: survivorProject,
                    port: expect.any(Number)
                });
                expect(await listarRecursosProyecto(survivorProject)).toEqual([]);
            } finally {
                await writeFile(join(syncDir, "release-survivor"), "release", "utf8");
                if (survivorPromise) {
                    await Promise.race([
                        survivorPromise,
                        new Promise((resolve) => setTimeout(resolve, 30_000))
                    ]);
                }
                await rm(syncDir, { recursive: true, force: true });
            }
        }, 300_000);
    }
);
