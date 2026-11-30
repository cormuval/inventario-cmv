import { execFile, spawn, type ChildProcess } from "node:child_process";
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
    signal: NodeJS.Signals | null;
    output: string;
}

interface RuntimeInfo {
    projectName: string;
    port: number;
}

interface RunnerHandle {
    child: ChildProcess;
    completion: Promise<RunnerResult>;
    runtime: Promise<RuntimeInfo | null>;
    closed: boolean;
}

function iniciarRunner(input: {
    runId: string;
    runnerId: string;
    mode: "success" | "survivor" | "fail" | "timeout";
    syncDir: string;
    env?: Record<string, string | undefined>;
}): RunnerHandle {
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
            STOCK_RUNNER_SYNC_DIR: input.syncDir,
            ...input.env
        },
        detached: process.platform !== "win32",
        shell: false,
        stdio: ["ignore", "pipe", "pipe"]
    });
    let output = "";
    let runtimeSettled = false;
    let resolveRuntime!: (runtime: RuntimeInfo | null) => void;
    const runtime = new Promise<RuntimeInfo | null>((resolve) => {
        resolveRuntime = resolve;
    });
    const handle: RunnerHandle = {
        child,
        completion: Promise.resolve({ code: null, signal: null, output: "" }),
        runtime,
        closed: false
    };

    const capturarRuntime = (): void => {
        if (runtimeSettled) {
            return;
        }

        const runtimeInfo = leerRuntime(output);
        if (runtimeInfo) {
            runtimeSettled = true;
            resolveRuntime(runtimeInfo);
        }
    };

    child.stdout.on("data", (chunk: Buffer) => {
        output += chunk.toString();
        capturarRuntime();
    });
    child.stderr.on("data", (chunk: Buffer) => {
        output += chunk.toString();
        capturarRuntime();
    });

    handle.completion = new Promise((resolve, reject) => {
        child.once("error", (error) => {
            if (!runtimeSettled) {
                runtimeSettled = true;
                resolveRuntime(null);
            }
            reject(error);
        });
        child.once("close", (code, signal) => {
            handle.closed = true;
            if (!runtimeSettled) {
                runtimeSettled = true;
                resolveRuntime(null);
            }
            resolve({ code, signal, output });
        });
    });

    return handle;
}

async function obtenerRuntime(handle: RunnerHandle): Promise<RuntimeInfo> {
    const runtime = await handle.runtime;

    expect(runtime).not.toBeNull();
    if (runtime === null) {
        throw new Error("El runner terminó sin publicar su runtime.");
    }

    return runtime;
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

async function terminarArbolRunner(handle: RunnerHandle): Promise<RunnerResult> {
    if (!handle.closed && handle.child.pid !== undefined) {
        if (process.platform === "win32") {
            try {
                await execFileAsync("taskkill", [
                    "/PID",
                    String(handle.child.pid),
                    "/T",
                    "/F"
                ], { encoding: "utf8" });
            } catch (error) {
                if (!handle.closed) {
                    throw error;
                }
            }
        } else {
            try {
                process.kill(-handle.child.pid, "SIGTERM");
            } catch (error) {
                if (!handle.closed) {
                    throw error;
                }
            }
        }
    }

    return handle.completion;
}

async function esperarRunner(handle: RunnerHandle, timeoutMs: number): Promise<RunnerResult> {
    const timeout = Symbol("timeout");
    let timer: NodeJS.Timeout | undefined;
    const observado = await new Promise<RunnerResult | typeof timeout>((resolve, reject) => {
        timer = setTimeout(() => resolve(timeout), timeoutMs);
        handle.completion.then(resolve, reject);
    });

    if (timer) {
        clearTimeout(timer);
    }
    if (observado !== timeout) {
        return observado;
    }

    await terminarArbolRunner(handle);
    throw new Error(`Timeout esperando el cierre del runner después de ${timeoutMs} ms.`);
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
            const runId = `success-repetido-${randomUUID()}`;

            try {
                const handles = [
                    iniciarRunner({ runId, runnerId: "success-a", mode: "success", syncDir }),
                    iniciarRunner({ runId, runnerId: "success-b", mode: "success", syncDir })
                ];
                const runtimePromises = handles.map(async (handle) => {
                    const runtime = await obtenerRuntime(handle);
                    proyectosCreados.add(runtime.projectName);
                    return runtime;
                });
                const results = await Promise.all(handles.map((handle) => handle.completion));

                expect(results.map((result) => result.code), results.map((result) => result.output).join("\n"))
                    .toEqual([0, 0]);
                const runtimes = await Promise.all(runtimePromises);
                expect(runtimes.map(({ projectName }) => projectName)).toEqual([
                    expect.stringMatching(
                        new RegExp(`^inventario-stock-integration-${runId}-[0-9a-f-]{36}$`)
                    ),
                    expect.stringMatching(
                        new RegExp(`^inventario-stock-integration-${runId}-[0-9a-f-]{36}$`)
                    )
                ]);
                expect(runtimes[0].projectName).not.toBe(runtimes[1].projectName);
                expect(runtimes[0].port).not.toBe(runtimes[1].port);
                expect(await Promise.all(
                    runtimes.map(({ projectName }) => listarRecursosProyecto(projectName))
                )).toEqual([[], []]);
            } finally {
                await rm(syncDir, { recursive: true, force: true });
            }
        }, 300_000);

        it("un fallo limpia solo su proyecto y deja activo el ciclo concurrente", async () => {
            const syncDir = await mkdtemp(join(tmpdir(), "stock-runner-failure-"));
            const survivorRunId = `survivor-${randomUUID()}`;
            const failingRunId = `failing-${randomUUID()}`;
            let survivorHandle: RunnerHandle | undefined;

            try {
                survivorHandle = iniciarRunner({
                    runId: survivorRunId,
                    runnerId: "survivor",
                    mode: "survivor",
                    syncDir
                });
                const survivorRuntime = await obtenerRuntime(survivorHandle);
                proyectosCreados.add(survivorRuntime.projectName);
                await esperarArchivo(join(syncDir, "survivor.ready"));
                const failingHandle = iniciarRunner({
                    runId: failingRunId,
                    runnerId: "failing",
                    mode: "fail",
                    syncDir
                });
                const failingRuntime = await obtenerRuntime(failingHandle);
                proyectosCreados.add(failingRuntime.projectName);
                const failingResult = await failingHandle.completion;

                expect(failingResult.code).not.toBe(0);
                expect(failingRuntime.projectName).not.toBe(survivorRuntime.projectName);
                expect(await listarRecursosProyecto(failingRuntime.projectName)).toEqual([]);
                expect(await listarContenedoresActivosProyecto(survivorRuntime.projectName)).not.toEqual([]);

                await writeFile(join(syncDir, "release-survivor"), "release", "utf8");
                const survivorResult = await survivorHandle.completion;
                expect(survivorResult.code, survivorResult.output).toBe(0);
                expect(await listarRecursosProyecto(survivorRuntime.projectName)).toEqual([]);
            } finally {
                await writeFile(join(syncDir, "release-survivor"), "release", "utf8");
                if (survivorHandle) {
                    try {
                        await esperarRunner(survivorHandle, 30_000);
                    } catch (error) {
                        if (!survivorHandle.closed) {
                            throw error;
                        }
                    }
                }
                await rm(syncDir, { recursive: true, force: true });
            }
        }, 300_000);

        it("un timeout termina el árbol del runner y espera close antes del cleanup", async () => {
            const syncDir = await mkdtemp(join(tmpdir(), "stock-runner-timeout-"));
            const handle = iniciarRunner({
                runId: `timeout-${randomUUID()}`,
                runnerId: "timeout",
                mode: "timeout",
                syncDir
            });

            try {
                const runtime = await obtenerRuntime(handle);
                proyectosCreados.add(runtime.projectName);
                await esperarArchivo(join(syncDir, "timeout.ready"));

                await expect(esperarRunner(handle, 500)).rejects.toThrow(
                    "Timeout esperando el cierre del runner después de 500 ms."
                );
                expect(handle.closed).toBe(true);
                await limpiarProyecto(runtime.projectName);
                expect(await listarRecursosProyecto(runtime.projectName)).toEqual([]);
            } finally {
                if (!handle.closed) {
                    await terminarArbolRunner(handle);
                }
                await rm(syncDir, { recursive: true, force: true });
            }
        }, 300_000);

        it("un fallo directo de migrate deploy limpia el proyecto antes de ejecutar Vitest", async () => {
            const syncDir = await mkdtemp(join(tmpdir(), "stock-runner-migrate-failure-"));
            const handle = iniciarRunner({
                runId: `migrate-failure-${randomUUID()}`,
                runnerId: "migrate-failure",
                mode: "success",
                syncDir,
                env: {
                    PRISMA_SCHEMA_ENGINE_BINARY: join(syncDir, "schema-engine-inexistente")
                }
            });

            try {
                const runtime = await obtenerRuntime(handle);
                proyectosCreados.add(runtime.projectName);
                const result = await handle.completion;

                expect(result.code).not.toBe(0);
                expect(result.output).toContain("schema-engine-inexistente");
                expect(await listarRecursosProyecto(runtime.projectName)).toEqual([]);
            } finally {
                if (!handle.closed) {
                    await terminarArbolRunner(handle);
                }
                await rm(syncDir, { recursive: true, force: true });
            }
        }, 300_000);
    }
);
