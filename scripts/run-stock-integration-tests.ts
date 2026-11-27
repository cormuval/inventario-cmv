import { spawn } from "node:child_process";

// scripts
import {
    DATABASE_URL_INTEGRACION_POR_DEFECTO,
    validarDatabaseUrlIntegracion
} from "./stock-integration-database-url";

function run(command: string, args: readonly string[], env: NodeJS.ProcessEnv): Promise<void> {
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
            stdio: "inherit"
        });

        child.once("error", reject);
        child.once("exit", (code, signal) => {
            if (code === 0) {
                resolve();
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

async function main(): Promise<void> {
    const databaseUrl = validarDatabaseUrlIntegracion(
        process.env.DATABASE_URL_INTEGRATION ?? DATABASE_URL_INTEGRACION_POR_DEFECTO
    );
    const integrationEnv = {
        ...process.env,
        DATABASE_URL: databaseUrl,
        STOCK_INTEGRATION_TESTS: "1"
    };
    let primaryError: unknown;

    try {
        await run("npm", ["run", "services:integration:up"], integrationEnv);
        await run("npx", ["prisma", "migrate", "deploy"], integrationEnv);
        await run("npx", ["vitest", "run", "--config", "vitest.integration.config.ts"], integrationEnv);
    } catch (error) {
        primaryError = error;
    } finally {
        try {
            await run("npm", ["run", "services:integration:down"], integrationEnv);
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
