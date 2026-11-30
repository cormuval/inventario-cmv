import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { afterEach, describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);
const projectPrefix = "STOCK_INTEGRATION_PROJECT ";
const runtimePrefix = "STOCK_INTEGRATION_RUNTIME ";
const proyectosCreados = new Set<string>();
const timeoutVitestMs = 300_000;
const deadlineProjectMs = 5_000;
const deadlineRuntimeMs = 50_000;
const deadlineRunnerMs = 45_000;
const deadlineArchivoMs = 10_000;
const graciaSigtermMs = 1_000;
const deadlineSigkillMs = 5_000;
const deadlineTaskkillMs = 10_000;
const deadlineCleanupMs = 15_000;
const timeoutSymbol = Symbol("timeout");

interface RunnerResult {
    code: number | null;
    signal: NodeJS.Signals | null;
    output: string;
}

interface RuntimeInfo {
    projectName: string;
    port: number;
}

interface ProjectInfo {
    projectName: string;
}

interface RunnerHandle {
    child: ChildProcess;
    completion: Promise<RunnerResult>;
    project: Promise<ProjectInfo | null>;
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
    let projectSettled = false;
    let runtimeSettled = false;
    let resolveProject!: (project: ProjectInfo | null) => void;
    let resolveRuntime!: (runtime: RuntimeInfo | null) => void;
    const project = new Promise<ProjectInfo | null>((resolve) => {
        resolveProject = resolve;
    });
    const runtime = new Promise<RuntimeInfo | null>((resolve) => {
        resolveRuntime = resolve;
    });
    const handle: RunnerHandle = {
        child,
        completion: Promise.resolve({ code: null, signal: null, output: "" }),
        project,
        runtime,
        closed: false
    };

    let metadataBuffer = "";
    const capturarMetadatos = (chunk: Buffer): void => {
        metadataBuffer += chunk.toString();
        const ultimoSalto = Math.max(
            metadataBuffer.lastIndexOf("\n"),
            metadataBuffer.lastIndexOf("\r")
        );
        if (ultimoSalto === -1) {
            return;
        }

        const lineasCompletas = metadataBuffer.slice(0, ultimoSalto + 1);
        metadataBuffer = metadataBuffer.slice(ultimoSalto + 1);
        const projectInfo = leerProyecto(lineasCompletas);
        if (!projectSettled && projectInfo) {
            projectSettled = true;
            resolveProject(projectInfo);
        }
        const runtimeInfo = leerRuntime(lineasCompletas);
        if (!runtimeSettled && runtimeInfo) {
            runtimeSettled = true;
            resolveRuntime(runtimeInfo);
        }
    };

    child.stdout.on("data", (chunk: Buffer) => {
        output += chunk.toString();
        capturarMetadatos(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
        output += chunk.toString();
    });

    handle.completion = new Promise((resolve, reject) => {
        child.once("error", (error) => {
            if (!projectSettled) {
                projectSettled = true;
                resolveProject(null);
            }
            if (!runtimeSettled) {
                runtimeSettled = true;
                resolveRuntime(null);
            }
            reject(error);
        });
        child.once("close", (code, signal) => {
            handle.closed = true;
            if (!projectSettled) {
                projectSettled = true;
                resolveProject(null);
            }
            if (!runtimeSettled) {
                runtimeSettled = true;
                resolveRuntime(null);
            }
            resolve({ code, signal, output });
        });
    });

    return handle;
}

async function obtenerProyecto(handle: RunnerHandle, timeoutMs: number): Promise<ProjectInfo> {
    const observado = await observarPromesa(handle.project, timeoutMs);

    if (observado === timeoutSymbol) {
        await terminarArbolRunner(handle);
        throw new Error(`Timeout esperando la propiedad del proyecto después de ${timeoutMs} ms.`);
    }
    if (observado === null) {
        throw new Error("El runner terminó sin publicar la propiedad del proyecto.");
    }

    return observado;
}

async function registrarProyecto(handle: RunnerHandle): Promise<ProjectInfo> {
    const project = await obtenerProyecto(handle, deadlineProjectMs);
    proyectosCreados.add(project.projectName);
    return project;
}

async function obtenerRuntime(
    handle: RunnerHandle,
    timeoutMs = deadlineRuntimeMs
): Promise<RuntimeInfo> {
    const observado = await observarPromesa(handle.runtime, timeoutMs);

    if (observado === timeoutSymbol) {
        await terminarArbolRunner(handle);
        throw new Error(`Timeout esperando el runtime del runner después de ${timeoutMs} ms.`);
    }

    expect(observado).not.toBeNull();
    if (observado === null) {
        throw new Error("El runner terminó sin publicar su runtime.");
    }

    return observado;
}

function leerRuntime(output: string): RuntimeInfo | null {
    const lineas = output.split(/\r?\n/);
    lineas.pop();

    for (const line of lineas) {
        if (!line.startsWith(runtimePrefix)) {
            continue;
        }

        try {
            const runtime = JSON.parse(line.slice(runtimePrefix.length)) as Partial<RuntimeInfo>;
            if (
                typeof runtime.projectName === "string"
                && Number.isInteger(runtime.port)
                && (runtime.port ?? 0) > 0
            ) {
                return runtime as RuntimeInfo;
            }
        } catch {
            continue;
        }
    }

    return null;
}

function leerProyecto(output: string): ProjectInfo | null {
    const lineas = output.split(/\r?\n/);
    lineas.pop();

    for (const line of lineas) {
        if (!line.startsWith(projectPrefix)) {
            continue;
        }

        try {
            const project = JSON.parse(line.slice(projectPrefix.length)) as Partial<ProjectInfo>;
            if (typeof project.projectName === "string" && project.projectName.length > 0) {
                return project as ProjectInfo;
            }
        } catch {
            continue;
        }
    }

    return null;
}

function crearHandleProcesoPrueba(child: ChildProcess): RunnerHandle {
    const handle: RunnerHandle = {
        child,
        completion: Promise.resolve({ code: null, signal: null, output: "" }),
        project: Promise.resolve(null),
        runtime: Promise.resolve(null),
        closed: false
    };

    handle.completion = new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("close", (code, signal) => {
            handle.closed = true;
            resolve({ code, signal, output: "" });
        });
    });

    return handle;
}

async function esperarArchivo(path: string, timeoutMs = deadlineArchivoMs): Promise<void> {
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

async function observarPromesa<T>(
    promise: Promise<T>,
    timeoutMs: number
): Promise<T | typeof timeoutSymbol> {
    let timer: NodeJS.Timeout | undefined;

    try {
        return await new Promise<T | typeof timeoutSymbol>((resolve, reject) => {
            timer = setTimeout(() => resolve(timeoutSymbol), timeoutMs);
            promise.then(resolve, reject);
        });
    } finally {
        if (timer) {
            clearTimeout(timer);
        }
    }
}

async function observarCierreRunner(
    handle: RunnerHandle,
    timeoutMs: number
): Promise<RunnerResult | typeof timeoutSymbol> {
    return observarPromesa(handle.completion, timeoutMs);
}

async function terminarArbolRunner(handle: RunnerHandle): Promise<RunnerResult> {
    const cierreExistente = await observarCierreRunner(handle, 0);
    if (cierreExistente !== timeoutSymbol) {
        return cierreExistente;
    }

    const pid = handle.child.pid;
    if (pid === undefined) {
        throw new Error("No se pudo terminar el árbol del runner porque no tiene PID.");
    }

    if (process.platform === "win32") {
        try {
            await execFileAsync("taskkill", [
                "/PID",
                String(pid),
                "/T",
                "/F"
            ], {
                encoding: "utf8",
                timeout: deadlineTaskkillMs,
                killSignal: "SIGKILL"
            });
        } catch (error) {
            if (!handle.closed) {
                throw error;
            }
        }

        const cierre = await observarCierreRunner(handle, deadlineTaskkillMs);
        if (cierre !== timeoutSymbol) {
            return cierre;
        }

        throw new Error(
            `Timeout esperando close del árbol del runner después de taskkill (${deadlineTaskkillMs} ms).`
        );
    }

    try {
        process.kill(-pid, "SIGTERM");
    } catch (error) {
        if (!handle.closed) {
            throw error;
        }
    }

    const cierreTrasSigterm = await observarCierreRunner(handle, graciaSigtermMs);
    if (cierreTrasSigterm !== timeoutSymbol) {
        return cierreTrasSigterm;
    }

    try {
        process.kill(-pid, "SIGKILL");
    } catch (error) {
        if (!handle.closed) {
            throw error;
        }
    }

    const cierreTrasSigkill = await observarCierreRunner(handle, deadlineSigkillMs);
    if (cierreTrasSigkill !== timeoutSymbol) {
        return cierreTrasSigkill;
    }

    throw new Error(
        `Timeout esperando close del árbol del runner después de SIGKILL (${deadlineSigkillMs} ms).`
    );
}

async function esperarRunner(handle: RunnerHandle, timeoutMs: number): Promise<RunnerResult> {
    const observado = await observarCierreRunner(handle, timeoutMs);

    if (observado !== timeoutSymbol) {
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

async function listarProyectosConPrefijo(prefix: string): Promise<string[]> {
    const comandos = [
        ["ps", "-a", "--filter", "label=com.docker.compose.project", "--format", "{{.Label \"com.docker.compose.project\"}}"],
        ["network", "ls", "--filter", "label=com.docker.compose.project", "--format", "{{.Label \"com.docker.compose.project\"}}"],
        ["volume", "ls", "--filter", "label=com.docker.compose.project", "--format", "{{.Label \"com.docker.compose.project\"}}"]
    ] as const;
    const proyectos = new Set<string>();

    for (const args of comandos) {
        const { stdout } = await execFileAsync("docker", args, { encoding: "utf8" });
        stdout.split(/\r?\n/)
            .filter((projectName) => projectName.startsWith(prefix))
            .forEach((projectName) => proyectos.add(projectName));
    }

    return [...proyectos];
}

async function esperarRecursosProyecto(projectName: string, timeoutMs: number): Promise<void> {
    const inicio = Date.now();

    while (Date.now() - inicio < timeoutMs) {
        if ((await listarRecursosProyecto(projectName)).length > 0) {
            return;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
    }

    throw new Error(`Timeout esperando recursos del proyecto ${projectName}.`);
}

async function esperarProcesoTerminado(pid: number, timeoutMs: number): Promise<void> {
    const inicio = Date.now();

    while (Date.now() - inicio < timeoutMs) {
        try {
            process.kill(pid, 0);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ESRCH") {
                return;
            }
            throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
    }

    throw new Error(`El proceso descendiente ${pid} siguió activo tras SIGKILL.`);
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
    ], {
        encoding: "utf8",
        timeout: deadlineCleanupMs,
        killSignal: "SIGKILL"
    });
}

afterEach(async () => {
    await Promise.allSettled([...proyectosCreados].map(limpiarProyecto));
    proyectosCreados.clear();
});

describe.skipIf(process.env.STOCK_INTEGRATION_TESTS === "1")(
    "aislamiento del runner MySQL de integración",
    () => {
        it("publica la propiedad antes del puerto y permite cleanup si up queda interrumpido", async () => {
            const syncDir = await mkdtemp(join(tmpdir(), "stock-runner-up-timeout-"));
            const runId = `up-timeout-${randomUUID()}`;
            const projectNamePrefix = `inventario-stock-integration-${runId}-`;
            const handle = iniciarRunner({
                runId,
                runnerId: "up-timeout",
                mode: "timeout",
                syncDir
            });

            try {
                const project = await obtenerProyecto(handle, deadlineProjectMs);
                proyectosCreados.add(project.projectName);
                expect(project.projectName).toMatch(new RegExp(`^${projectNamePrefix}[0-9a-f-]{36}$`));
                await esperarRecursosProyecto(project.projectName, 30_000);
                expect(await observarPromesa(handle.runtime, 0)).toBe(timeoutSymbol);

                await expect(esperarRunner(handle, 100)).rejects.toThrow(
                    "Timeout esperando el cierre del runner después de 100 ms."
                );
                await limpiarProyecto(project.projectName);
                expect(await listarRecursosProyecto(project.projectName)).toEqual([]);
            } finally {
                if (!handle.closed) {
                    await terminarArbolRunner(handle);
                }
                const fallbackProjects = await listarProyectosConPrefijo(projectNamePrefix);
                await Promise.allSettled(fallbackProjects.map(limpiarProyecto));
                await rm(syncDir, { recursive: true, force: true });
            }
        }, timeoutVitestMs);

        it("ejecuta dos ciclos simultáneos con proyectos y puertos distintos y sin residuos", async () => {
            const syncDir = await mkdtemp(join(tmpdir(), "stock-runner-success-"));
            const runId = `success-repetido-${randomUUID()}`;

            try {
                const handles = [
                    iniciarRunner({ runId, runnerId: "success-a", mode: "success", syncDir }),
                    iniciarRunner({ runId, runnerId: "success-b", mode: "success", syncDir })
                ];
                const projects = await Promise.all(handles.map(registrarProyecto));
                const runtimes = await Promise.all(handles.map(async (handle) => {
                    const runtime = await obtenerRuntime(handle, deadlineRuntimeMs);
                    return runtime;
                }));
                const results = await Promise.all(
                    handles.map((handle) => esperarRunner(handle, deadlineRunnerMs))
                );

                expect(results.map((result) => result.code), results.map((result) => result.output).join("\n"))
                    .toEqual([0, 0]);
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
                expect(runtimes.map(({ projectName }) => projectName)).toEqual(
                    projects.map(({ projectName }) => projectName)
                );
                expect(await Promise.all(
                    runtimes.map(({ projectName }) => listarRecursosProyecto(projectName))
                )).toEqual([[], []]);
            } finally {
                await rm(syncDir, { recursive: true, force: true });
            }
        }, timeoutVitestMs);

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
                const survivorProject = await registrarProyecto(survivorHandle);
                const survivorRuntime = await obtenerRuntime(survivorHandle, deadlineRuntimeMs);
                expect(survivorRuntime.projectName).toBe(survivorProject.projectName);
                await esperarArchivo(join(syncDir, "survivor.ready"));
                const failingHandle = iniciarRunner({
                    runId: failingRunId,
                    runnerId: "failing",
                    mode: "fail",
                    syncDir
                });
                const failingProject = await registrarProyecto(failingHandle);
                const failingRuntime = await obtenerRuntime(failingHandle, deadlineRuntimeMs);
                expect(failingRuntime.projectName).toBe(failingProject.projectName);
                const failingResult = await esperarRunner(failingHandle, deadlineRunnerMs);

                expect(failingResult.code).not.toBe(0);
                expect(failingRuntime.projectName).not.toBe(survivorRuntime.projectName);
                expect(await listarRecursosProyecto(failingRuntime.projectName)).toEqual([]);
                expect(await listarContenedoresActivosProyecto(survivorRuntime.projectName)).not.toEqual([]);

                await writeFile(join(syncDir, "release-survivor"), "release", "utf8");
                const survivorResult = await esperarRunner(survivorHandle, deadlineRunnerMs);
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
        }, timeoutVitestMs);

        it("un timeout termina el árbol del runner y espera close antes del cleanup", async () => {
            const syncDir = await mkdtemp(join(tmpdir(), "stock-runner-timeout-"));
            const handle = iniciarRunner({
                runId: `timeout-${randomUUID()}`,
                runnerId: "timeout",
                mode: "timeout",
                syncDir
            });

            try {
                const project = await registrarProyecto(handle);
                const runtime = await obtenerRuntime(handle, deadlineRuntimeMs);
                expect(runtime.projectName).toBe(project.projectName);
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
        }, timeoutVitestMs);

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
                const project = await registrarProyecto(handle);
                const runtime = await obtenerRuntime(handle, deadlineRuntimeMs);
                expect(runtime.projectName).toBe(project.projectName);
                const result = await esperarRunner(handle, deadlineRunnerMs);

                expect(result.code).not.toBe(0);
                expect(result.output).toContain("schema-engine-inexistente");
                expect(await listarRecursosProyecto(runtime.projectName)).toEqual([]);
            } finally {
                if (!handle.closed) {
                    await terminarArbolRunner(handle);
                }
                await rm(syncDir, { recursive: true, force: true });
            }
        }, timeoutVitestMs);
    }
);

describe("helpers de ciclo de vida del runner", () => {
    it("reserva al menos 45 segundos de margen dentro del timeout de Vitest", () => {
        const peorCasoMs = (deadlineProjectMs * 2)
            + (deadlineRuntimeMs * 2)
            + deadlineArchivoMs
            + (deadlineRunnerMs * 2)
            + Math.max(deadlineTaskkillMs * 2, graciaSigtermMs + deadlineSigkillMs)
            + deadlineCleanupMs;

        expect(timeoutVitestMs - peorCasoMs).toBeGreaterThanOrEqual(45_000);
    });

    it("aplica un deadline al runtime ausente y cierra el árbol antes de fallar", async () => {
        const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1_000)"], {
            detached: process.platform !== "win32",
            stdio: "ignore"
        });
        const handle = crearHandleProcesoPrueba(child);
        handle.runtime = new Promise(() => {});

        try {
            const observado = await observarPromesa(
                obtenerRuntime(handle, 200).then(
                    () => ({ kind: "resolved" as const }),
                    (error: unknown) => ({ kind: "rejected" as const, error })
                ),
                3_000
            );

            expect(observado).toMatchObject({
                kind: "rejected",
                error: expect.objectContaining({
                    message: "Timeout esperando el runtime del runner después de 200 ms."
                })
            });
            expect(handle.closed).toBe(true);
        } finally {
            if (!handle.closed) {
                await terminarArbolRunner(handle);
            }
        }
    }, 15_000);

    it("bufferiza un prefijo y JSON fragmentados hasta recibir una línea completa", () => {
        let output = "";

        output += "STOCK_INTE";
        expect(leerRuntime(output)).toBeNull();

        output += "GRATION_RUNTIME {\"projectName\":\"proyecto-fragmentado\"";
        expect(leerRuntime(output)).toBeNull();

        output += ",\"port\":49152}\n";
        expect(leerRuntime(output)).toEqual({
            projectName: "proyecto-fragmentado",
            port: 49152
        });
    });

    it("tolera una línea runtime inválida y continúa hasta una válida", () => {
        const output = [
            `${runtimePrefix}{json-invalido}`,
            `${runtimePrefix}{\"projectName\":\"proyecto-valido\",\"port\":49153}`,
            ""
        ].join("\n");

        expect(() => leerRuntime(output)).not.toThrow();
        expect(leerRuntime(output)).toEqual({
            projectName: "proyecto-valido",
            port: 49153
        });
    });

    it.skipIf(process.platform === "win32")(
        "escala de SIGTERM a SIGKILL y cierra un grupo que ignora la señal inicial",
        async () => {
            const descendantScript = [
                "process.on('SIGTERM', () => {});",
                "process.stdout.write('descendant-ready\\n');",
                "setInterval(() => {}, 1_000);"
            ].join("");
            const parentScript = [
                "const { spawn } = require('node:child_process');",
                "process.on('SIGTERM', () => {});",
                `const descendant = spawn(process.execPath, ['-e', ${JSON.stringify(descendantScript)}], { stdio: ['ignore', 'pipe', 'ignore'] });`,
                "let ready = '';",
                "descendant.stdout.on('data', (chunk) => {",
                "ready += chunk.toString();",
                "if (ready.includes('descendant-ready\\n')) {",
                "process.stdout.write(`tree-ready ${JSON.stringify({ descendantPid: descendant.pid })}\\n`);",
                "}",
                "});",
                "setInterval(() => {}, 1_000);"
            ].join("");
            const child = spawn(process.execPath, ["-e", parentScript], {
                detached: true,
                stdio: ["ignore", "pipe", "ignore"]
            });
            const handle = crearHandleProcesoPrueba(child);
            let readyBuffer = "";
            const treeReady = new Promise<number>((resolve) => {
                child.stdout?.on("data", (chunk: Buffer) => {
                    readyBuffer += chunk.toString();
                    const line = readyBuffer.split(/\r?\n/)
                        .find((candidate) => candidate.startsWith("tree-ready "));
                    if (line) {
                        const payload = JSON.parse(line.slice("tree-ready ".length)) as {
                            descendantPid: number;
                        };
                        resolve(payload.descendantPid);
                    }
                });
            });

            try {
                const descendantPid = await observarPromesa(treeReady, 5_000);
                expect(descendantPid).not.toBe(timeoutSymbol);
                if (descendantPid === timeoutSymbol) {
                    throw new Error("No se recibió el handshake del árbol Unix.");
                }
                const result = await terminarArbolRunner(handle);

                expect(result.signal).toBe("SIGKILL");
                expect(handle.closed).toBe(true);
                await esperarProcesoTerminado(descendantPid, deadlineSigkillMs);
            } finally {
                if (!handle.closed && child.pid !== undefined) {
                    process.kill(-child.pid, "SIGKILL");
                    await observarCierreRunner(handle, deadlineSigkillMs);
                }
            }
        },
        15_000
    );
});
