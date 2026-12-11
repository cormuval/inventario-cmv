import { describe, expect, it } from "vitest";

// migracion
import {
    contarOrdenesPorUsuario,
    crearResolverUsuario,
    transformarUsuarios,
    type ContextoUsuarios
} from "../../prisma/scripts/migracion-appsheet/reglas-usuarios";
import { CENTRO_PRUEBA_ID, ROL_ADMIN_ASEO_ID, type UsuarioOrigen } from "../../prisma/scripts/migracion-appsheet/tipos";

function usuario(parcial: Partial<UsuarioOrigen>): UsuarioOrigen {
    return {
        ID_User: "u1",
        Nombre: "Ana",
        Ap_Paterno: "Pérez",
        Ap_Materno: null,
        Rol: "R03",
        ID_Bodega: "b1",
        Telefono: 912345678,
        Email: "ana@cmvalparaiso.cl",
        ID_Centro: "c1",
        Estado: 1,
        ...parcial
    };
}

function contexto(parcial: Partial<ContextoUsuarios> = {}): ContextoUsuarios {
    return {
        centros: new Set(["c1", "c2"]),
        bodegas: [
            { id: "b1", centroId: "c1", tipo: "CLINICA" },
            { id: "b2", centroId: "c2", tipo: "CLINICA" }
        ],
        ordenesPorUsuario: new Map(),
        ...parcial
    };
}

describe("reglas de usuarios", () => {
    it("migra 2 filas válidas sin agregar usuario técnico", () => {
        const r = transformarUsuarios(
            [
                usuario({ ID_User: "u1", Email: "ana@cmvalparaiso.cl" }),
                usuario({ ID_User: "u2", Nombre: "Luis", Email: "luis@cmvalparaiso.cl", Telefono: 0 })
            ],
            contexto()
        );
        expect(r.tabla.aceptados).toHaveLength(2);
        expect(r.tabla.rechazos).toEqual([]);
        expect(r.tabla.aceptados[0]).toEqual({
            id: "u1",
            nombre: "Ana",
            apPaterno: "Pérez",
            apMaterno: null,
            rolId: "R03",
            bodegaId: "b1",
            telefono: "912345678",
            email: "ana@cmvalparaiso.cl",
            centroId: "c1",
            estado: true
        });
        expect(r.tabla.aceptados[1]).toMatchObject({
            id: "u2",
            email: "luis@cmvalparaiso.cl",
            telefono: null
        });
    });

    it("ADMIN ASEO con una sola bodega ASEO en su centro se migra como R03 con esa bodega", () => {
        const r = transformarUsuarios(
            [usuario({ ID_User: "a1", Email: "aseo@cmvalparaiso.cl", Rol: ROL_ADMIN_ASEO_ID, ID_Centro: "c1", ID_Bodega: null })],
            contexto({
                bodegas: [
                    { id: "b1", centroId: "c1", tipo: "CLINICA" },
                    { id: "B9", centroId: "c1", tipo: "ASEO" },
                    { id: "B10", centroId: "c2", tipo: "ASEO" }
                ]
            })
        );
        expect(r.tabla.rechazos).toEqual([]);
        expect(r.tabla.aceptados).toHaveLength(1);
        expect(r.tabla.aceptados[0]).toMatchObject({ id: "a1", rolId: "R03", bodegaId: "B9" });
    });

    it("ADMIN ASEO con 0 o 2 bodegas ASEO en su centro se rechaza con admin_aseo_sin_bodega", () => {
        const r = transformarUsuarios(
            [
                usuario({ ID_User: "a0", Email: "a0@cmvalparaiso.cl", Rol: ROL_ADMIN_ASEO_ID, ID_Centro: "c1" }),
                usuario({ ID_User: "a2", Email: "a2@cmvalparaiso.cl", Rol: ROL_ADMIN_ASEO_ID, ID_Centro: "c2" })
            ],
            contexto({
                bodegas: [
                    { id: "b1", centroId: "c1", tipo: "CLINICA" },
                    { id: "ba1", centroId: "c2", tipo: "ASEO" },
                    { id: "ba2", centroId: "c2", tipo: "ASEO" }
                ]
            })
        );
        expect(r.tabla.aceptados).toEqual([]);
        expect(r.tabla.rechazos.map((x) => [x.clave, x.regla])).toEqual([
            ["a0", "admin_aseo_sin_bodega"],
            ["a2", "admin_aseo_sin_bodega"]
        ]);
    });

    it("VISUALIZADOR (R04) pasa a R02 con advertencia y rol desconocido se rechaza", () => {
        const r = transformarUsuarios(
            [
                usuario({ ID_User: "v", Email: "v@cmvalparaiso.cl", Rol: "R04" }),
                usuario({ ID_User: "q", Email: "q@cmvalparaiso.cl", Rol: "R05" })
            ],
            contexto()
        );
        expect(r.tabla.aceptados.find((u) => u.id === "v")?.rolId).toBe("R02");
        expect(r.tabla.advertencias.map((a) => [a.clave, a.regla])).toContainEqual(["v", "rol_visualizador"]);
        expect(r.tabla.rechazos.map((x) => [x.clave, x.regla])).toEqual([["q", "rol_desconocido"]]);
    });

    it("email externo se rechaza con email_externo", () => {
        const r = transformarUsuarios([usuario({ ID_User: "ext", Email: "x@gmail.com" })], contexto());
        expect(r.tabla.aceptados).toEqual([]);
        expect(r.tabla.rechazos.map((x) => [x.clave, x.regla])).toEqual([["ext", "email_externo"]]);
    });

    it("usuario del centro de prueba o inexistente se rechaza; bodega de otro centro queda null", () => {
        const r = transformarUsuarios(
            [
                usuario({ ID_User: "p", Email: "p@cmvalparaiso.cl", ID_Centro: CENTRO_PRUEBA_ID }),
                usuario({ ID_User: "i", Email: "i@cmvalparaiso.cl", ID_Centro: "cx" }),
                usuario({ ID_User: "b", Email: "b@cmvalparaiso.cl", ID_Bodega: "b2" })
            ],
            contexto()
        );
        expect(r.tabla.rechazos.map((x) => [x.clave, x.regla])).toEqual([
            ["p", "centro_prueba"],
            ["i", "centro_inexistente"]
        ]);
        expect(r.tabla.aceptados.find((u) => u.id === "b")?.bodegaId).toBeNull();
        expect(r.tabla.advertencias.map((a) => [a.clave, a.regla])).toContainEqual(["b", "bodega_no_migrada"]);
    });

    it("mismo email: gana el usuario con más órdenes, el otro se rechaza y cuadra leídos = aceptados + rechazos", () => {
        const r = transformarUsuarios(
            [
                usuario({ ID_User: "u1", Email: "repetido@cmvalparaiso.cl" }),
                usuario({ ID_User: "u2", Email: "Repetido@cmvalparaiso.cl" })
            ],
            contexto({ ordenesPorUsuario: new Map([["u1", 3], ["u2", 0]]) })
        );
        expect(r.tabla.leidos).toBe(2);
        expect(r.tabla.aceptados.map((u) => u.id)).toEqual(["u1"]);
        expect(r.tabla.rechazos.map((x) => [x.clave, x.regla])).toEqual([["u2", "email_duplicado"]]);
        expect(r.tabla.aceptados.length + r.tabla.rechazos.length).toBe(2);
    });

    it("email duplicado: si el candidato con más órdenes es rechazado, gana el siguiente sin reasignar al rechazado", () => {
        const r = transformarUsuarios(
            [
                usuario({ ID_User: "d4", Email: "repetido@cmvalparaiso.cl" }),
                usuario({ ID_User: "1f", Email: "Repetido@cmvalparaiso.cl", Rol: "R05" })
            ],
            contexto({ ordenesPorUsuario: new Map([["d4", 2], ["1f", 9]]) })
        );
        expect(r.tabla.aceptados.map((u) => u.id)).toEqual(["d4"]);
        expect(r.tabla.rechazos.map((x) => [x.clave, x.regla])).toEqual([["1f", "rol_desconocido"]]);
        expect(r.tabla.aceptados.length + r.tabla.rechazos.length).toBe(2);
        expect(r.reasignaciones.has("1f")).toBe(false);
        expect(r.reasignaciones.has("d4")).toBe(false);
    });

    it("crearResolverUsuario devuelve el id para válidos, reasigna duplicados y devuelve null para inexistentes", () => {
        const usuarios = transformarUsuarios(
            [
                usuario({ ID_User: "u1", Email: "ana@cmvalparaiso.cl" }),
                usuario({ ID_User: "u2", Email: "ana@cmvalparaiso.cl" }),
                usuario({ ID_User: "ext", Email: "x@gmail.com" })
            ],
            contexto({ ordenesPorUsuario: new Map([["u1", 3], ["u2", 0]]) })
        );
        const resolver = crearResolverUsuario(usuarios);
        expect(resolver("u1")).toBe("u1");
        expect(resolver("u2")).toBe("u1");
        expect(resolver("ext")).toBeNull();
        expect(resolver("zzz")).toBeNull();
        expect(resolver(null)).toBeNull();
    });

    it("contarOrdenesPorUsuario ignora nulos y texto null", () => {
        expect(contarOrdenesPorUsuario(["a", "a", "b", null, "null", ""])).toEqual(new Map([["a", 2], ["b", 1]]));
    });
});
