import { describe, expect, it } from "vitest";

// migracion
import { leerOpciones, nombreBase, validarOpciones } from "../../prisma/scripts/migracion-appsheet/opciones";

const leer = (args: string[]) => leerOpciones(args, "m");

describe("opciones", () => {
    it("leerOpciones interpreta banderas y valores por defecto", () => {
        expect(leerOpciones([], "m")).toEqual({
            ejecutar: false,
            vaciar: null,
            forzar: false,
            base: null,
            limite: null,
            salida: "migracion-appsheet-m",
            origenEnv: ".env.migracion"
        });
        expect(
            leerOpciones(
                [
                    "--ejecutar",
                    "--base=inventario_cmv_ensayo",
                    "--vaciar=inventario_cmv_ensayo",
                    "--forzar",
                    "--limite=3",
                    "--salida=/tmp/r",
                    "--origen-env=/srv/.env.migracion"
                ],
                "m"
            )
        ).toEqual({
            ejecutar: true,
            vaciar: "inventario_cmv_ensayo",
            forzar: true,
            base: "inventario_cmv_ensayo",
            limite: 3,
            salida: "/tmp/r",
            origenEnv: "/srv/.env.migracion"
        });
    });

    it("leerOpciones parsea --limite como entero positivo y rechaza valores inválidos", () => {
        expect(leerOpciones(["--limite=3"], "m").limite).toBe(3);
        expect(() => leerOpciones(["--limite=0"], "m")).toThrow(/--limite/);
        expect(() => leerOpciones(["--limite=a"], "m")).toThrow(/--limite/);
        expect(() => leerOpciones(["--limite=-1"], "m")).toThrow(/--limite/);
        expect(() => leerOpciones(["--limite=1.5"], "m")).toThrow(/--limite/);
        expect(() => leerOpciones(["--limite="], "m")).toThrow(/--limite=/);
    });

    it("leerOpciones rechaza argumentos mal formados", () => {
        expect(() => leerOpciones(["--ejecutar", "--vaciar", "inventario_cmv"], "m")).toThrow(/--vaciar/);
        expect(() => leerOpciones(["--vaciar"], "m")).toThrow(/--vaciar/);
        expect(() => leerOpciones(["--vaciar="], "m")).toThrow(/--vaciar=/);
        expect(() => leerOpciones(["--base"], "m")).toThrow(/--base/);
        expect(() => leerOpciones(["--base="], "m")).toThrow(/--base=/);
        expect(() => leerOpciones(["--ejecutar=true"], "m")).toThrow(/--ejecutar=true/);
        expect(() => leerOpciones(["--forzar=true"], "m")).toThrow(/--forzar=true/);
        expect(() => leerOpciones(["--foo"], "m")).toThrow(/--foo/);
    });

    it("nombreBase extrae la base de la URL", () => {
        expect(nombreBase("mysql://u:p@localhost:3306/inventario_cmv?connection_limit=1")).toBe("inventario_cmv");
    });

    it("validarOpciones exige --base=<destino> cuando se indica --ejecutar", () => {
        expect(() => validarOpciones(leer(["--ejecutar"]), "x")).toThrow(/--base=x/);
        expect(() => validarOpciones(leer(["--ejecutar", "--base=x"]), "x")).not.toThrow();
        expect(() => validarOpciones(leer(["--ejecutar", "--base=x"]), "y")).toThrow(/--base=y/);
        expect(() => validarOpciones(leer(["--ejecutar", "--base=y"]), "x")).toThrow(/--base=x/);
        expect(() => validarOpciones(leer(["--base=x"]), "x")).not.toThrow();
        expect(() => validarOpciones(leer(["--base=y"]), "x")).toThrow(/--base=x/);
        expect(() => validarOpciones(leer([]), "x")).not.toThrow();
    });

    it("validarOpciones exige --ejecutar, --base y el nombre exacto de la base para vaciar", () => {
        expect(() => validarOpciones(leer(["--vaciar=x", "--ejecutar", "--base=x"]), "x")).not.toThrow();
        expect(() => validarOpciones(leer(["--vaciar=x", "--ejecutar", "--base=y"]), "x")).toThrow(/--base=x/);
        expect(() => validarOpciones(leer(["--vaciar=y", "--ejecutar", "--base=x"]), "x")).toThrow(/x/);
        expect(() => validarOpciones(leer(["--vaciar=x"]), "x")).toThrow(/--vaciar exige --ejecutar/);
    });

    it("validarOpciones rechaza una base de destino vacía", () => {
        expect(() => validarOpciones(leer(["--ejecutar", "--base=x"]), "")).toThrow(/base de destino/);
    });
});
