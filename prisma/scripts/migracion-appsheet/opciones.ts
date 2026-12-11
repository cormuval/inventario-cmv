// Argumentos de línea de comandos de npm run migracion:appsheet.

export interface Opciones {
    ejecutar: boolean;
    vaciar: string | null;
    forzar: boolean;
    base: string | null;
    limite: number | null;
    salida: string;
    origenEnv: string;
}

const CON_VALOR = ["vaciar", "base", "limite", "salida", "origen-env"] as const;

function parsearLimite(valor: string | undefined): number | null {
    if (valor === undefined) return null;
    if (!/^\d+$/.test(valor)) {
        throw new Error(`--limite requiere un entero positivo: "${valor}"`);
    }
    const numero = Number(valor);
    if (!Number.isSafeInteger(numero) || numero <= 0) {
        throw new Error(`--limite requiere un entero positivo: "${valor}"`);
    }
    return numero;
}

// Cualquier argumento mal formado aborta: un error de tipeo no debe cargar sin vaciar ni vaciar sin avisar.
export function leerOpciones(args: string[], marca: string): Opciones {
    let ejecutar = false;
    let forzar = false;
    const valores = new Map<string, string>();
    for (const arg of args) {
        if (arg === "--ejecutar") {
            ejecutar = true;
            continue;
        }
        if (arg === "--forzar") {
            forzar = true;
            continue;
        }
        const nombre = CON_VALOR.find((n) => arg.startsWith(`--${n}=`));
        const valor = nombre === undefined ? "" : arg.slice(nombre.length + 3);
        if (nombre === undefined || valor === "") {
            throw new Error(
                `Argumento no válido: "${arg}". Se admite --ejecutar, --base=<base>, --vaciar=<base>, --forzar, --limite=<n>, --salida=<ruta> y --origen-env=<ruta>`
            );
        }
        valores.set(nombre, valor);
    }
    return {
        ejecutar,
        vaciar: valores.get("vaciar") ?? null,
        forzar,
        base: valores.get("base") ?? null,
        limite: parsearLimite(valores.get("limite")),
        salida: valores.get("salida") ?? `migracion-appsheet-${marca}`,
        origenEnv: valores.get("origen-env") ?? ".env.migracion"
    };
}

export function nombreBase(url: string): string {
    return new URL(url).pathname.replace(/^\//, "");
}

// --ejecutar exige confirmar la base con --base=<destino>; --vaciar exige --ejecutar y repetir el nombre de la base.
export function validarOpciones(opciones: Opciones, baseDestino: string): void {
    if (baseDestino === "") {
        throw new Error("No se pudo determinar la base de destino a partir de la URL");
    }
    if (opciones.ejecutar && opciones.base !== baseDestino) {
        throw new Error(`--ejecutar exige confirmar la base de destino con --base=${baseDestino}`);
    }
    if (opciones.base !== null && opciones.base !== baseDestino) {
        throw new Error(`--base (${opciones.base}) no coincide con la base de destino (--base=${baseDestino})`);
    }
    if (opciones.vaciar !== null && (!opciones.ejecutar || opciones.vaciar !== baseDestino)) {
        throw new Error(`--vaciar exige --ejecutar y repetir el nombre de la base de destino (${baseDestino})`);
    }
}
