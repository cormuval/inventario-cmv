import { spawn } from "node:child_process";

// scripts
import {
    crearDatabaseUrlIntegracion
} from "./stock-integration-database-url";
import {
    crearProyectoIntegracion,
    leerPuertoPublicado
} from "./stock-integration-runtime";

const composeFile = "docker-compose.integration.yml";
const mysqlService = "mysql-integration";

function run(
    command: string,
    args: readonly string[],
    env: NodeJS.ProcessEnv,
    captureOutput = false
): Promise<string> {
    return new Promise((resolve, reject) => {
        const executable = process.platform === "win32"
            ? (process.env.ComSpec ?? "cmd.exe")
            : command;
        const executableArgs = process.platform === "win32"
            ? ["/d", "/s", "/c", [command, ...args].join(" ")]
            : [...args];
        const child = spawn(executable, executableArgs, {
            env,
            shell: false,
            stdio: captureOutput ? ["inherit", "pipe", "inherit"] : "inherit"
        });
        let output = "";

        if (captureOutput) {
            child.stdout?.on("data", (chunk: Buffer) => {
                output += chunk.toString();
            });
        }

        child.once("error", reject);
        child.once("exit", (code, signal) => {
            if (code === 0) {
                resolve(output);
                return;
            }

            reject(new Error(
                signal
                    ? `${command} ${args.join(" ")} terminó por la señal ${signal}.`
                    : `${command} ${args.join(" ")} terminó con código ${code ?? "desconocido"}.`
            ));
        });
    });
}

function crearArgumentosCompose(projectName: string, args: readonly string[]): string[] {
    return ["compose", "-p", projectName, "-f", composeFile, ...args];
}

function leerTestFile(): string | undefined {
    const testFile = process.env.STOCK_INTEGRATION_TEST_FILE;

    if (testFile !== undefined && !/^[a-zA-Z0-9_./-]+$/.test(testFile)) {
        throw new Error("STOCK_INTEGRATION_TEST_FILE contiene caracteres no permitidos.");
    }

    return testFile;
}

async function main(): Promise<void> {
    const projectName = crearProyectoIntegracion(
        process.env.STOCK_INTEGRATION_RUN_ID
    );
    const baseEnv = { ...process.env };
    let primaryError: unknown;

    try {
        await run("docker", crearArgumentosCompose(projectName, [
            "up",
            "-d",
            "--wait",
            "--wait-timeout",
            "120"
        ]), baseEnv);
        const portOutput = await run("docker", crearArgumentosCompose(projectName, [
            "port",
            mysqlService,
            "3306"
        ]), baseEnv, true);
        const port = leerPuertoPublicado(portOutput);
        const databaseUrl = crearDatabaseUrlIntegracion(port);
        const integrationEnv = {
            ...baseEnv,
            DATABASE_URL: databaseUrl,
            STOCK_INTEGRATION_TESTS: "1"
        };
        console.log(`STOCK_INTEGRATION_RUNTIME ${JSON.stringify({ projectName, port })}`);

        await run("npx", ["prisma", "migrate", "deploy"], integrationEnv);
        const testFile = leerTestFile();
        const vitestArgs = [
            "vitest",
            "run",
            ...(testFile ? [testFile] : []),
            "--config",
            "vitest.integration.config.ts"
        ];
        await run("npx", vitestArgs, integrationEnv);
    } catch (error) {
        primaryError = error;
    } finally {
        try {
            await run("docker", crearArgumentosCompose(projectName, [
                "down",
                "-v",
                "--remove-orphans"
            ]), baseEnv);
        } catch (cleanupError) {
            if (primaryError === undefined) {
                primaryError = cleanupError;
            } else {
                console.error("También falló la limpieza del servicio de integración:", cleanupError);
            }
        }
    }

    if (primaryError !== undefined) {
        throw primaryError;
    }
}

main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
});
