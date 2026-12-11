import { describe, expect, it } from "vitest";

// migracion
import {
    transformarDetallesEntrada,
    transformarDetallesSalida,
    transformarEntradas,
    transformarSalidas,
    type ContextoOrdenes
} from "../../prisma/scripts/migracion-appsheet/reglas-ordenes";
import { transformarTodo } from "../../prisma/scripts/migracion-appsheet/transformar";
import { TABLAS, type DatosOrigen, type OrdenEntradaOrigen, type OrdenSalidaOrigen } from "../../prisma/scripts/migracion-appsheet/tipos";

const FECHA = new Date(Date.UTC(2026, 9, 1));
const AHORA = new Date(Date.UTC(2026, 9, 29, 12));

function contexto(): ContextoOrdenes {
    return {
        bodegas: [
            { id: "bA", nombre: "Farmacia", centroId: "c1" },
            { id: "bB", nombre: "Bodega Aseo", centroId: "c1" },
            { id: "bC", nombre: "bodega central ", centroId: "c2" }
        ],
        bodegasPrueba: new Set(["bp"]),
        resolverUsuario: (id) => (id === "u1" ? "u1" : null)
    };
}

function entrada(parcial: Partial<OrdenEntradaOrigen>): OrdenEntradaOrigen {
    return {
        ID_OrdenEntrada: "e1",
        Fecha: FECHA,
        ID_User: "u1",
        Origen: "Droguería",
        GuiaDespacho: null,
        ID_Centro: "c1",
        ID_Bodega: "bA",
        Codigo_Recepcion: null,
        ...parcial
    };
}

function salida(parcial: Partial<OrdenSalidaOrigen>): OrdenSalidaOrigen {
    return {
        ID_OrdenSalida: "s1",
        Fecha: FECHA,
        ID_User: "u1",
        ID_Bodega: "bA",
        Tipo_Salida: "Consumo",
        ID_Centro: "c1",
        Destino: "Enfermería",
        Codigo_Salida: null,
        Enviar_Correo: "1",
        Correo_Destino: " jefa@cmvalparaiso.cl ",
        ...parcial
    };
}

describe("reglas de órdenes", () => {
    it("entradas: acepta válidas, limpia Codigo_Recepcion y rechaza bodega de prueba, inexistente, usuario inexistente y centro distinto", () => {
        const r = transformarEntradas(
            [
                entrada({ Codigo_Recepcion: "NO APLICA" }),
                entrada({ ID_OrdenEntrada: "e2", ID_Bodega: "bp" }),
                entrada({ ID_OrdenEntrada: "e3", ID_Bodega: "bx" }),
                entrada({ ID_OrdenEntrada: "e4", ID_Centro: "c2" }),
                entrada({ ID_OrdenEntrada: "e5", ID_User: "fantasma" }),
                entrada({ ID_OrdenEntrada: "e6", Codigo_Recepcion: "a1b2c3d4" })
            ],
            contexto()
        );
        expect(r.aceptados).toEqual([
            { id: "e1", fecha: FECHA, usuarioId: "u1", origen: "Droguería", guiaDespacho: null, centroId: "c1", bodegaId: "bA", codigoRecepcion: null },
            { id: "e6", fecha: FECHA, usuarioId: "u1", origen: "Droguería", guiaDespacho: null, centroId: "c1", bodegaId: "bA", codigoRecepcion: "a1b2c3d4" }
        ]);
        expect(r.rechazos.map((x) => [x.clave, x.regla])).toEqual([
            ["e2", "centro_prueba"],
            ["e3", "bodega_inexistente"],
            ["e4", "centro_no_coincide"],
            ["e5", "usuario_inexistente"]
        ]);
    });

    it("salidas Consumo: normaliza a Consumo Interno, limpia códigos, copia Enviar_Correo y deja fechaEnvioCorreo, estadoPrestamo y codigoRecepcion en null", () => {
        const r = transformarSalidas(
            [
                salida({ Codigo_Salida: "CÓDIGO_PREDETERMINADO", Enviar_Correo: "1" }),
                salida({ ID_OrdenSalida: "s2", Enviar_Correo: null, Correo_Destino: "", Codigo_Salida: "SAL-01" })
            ],
            contexto()
        );
        expect(r.aceptados[0]).toEqual({
            id: "s1",
            fecha: FECHA,
            usuarioId: "u1",
            bodegaId: "bA",
            bodegaDestinoId: null,
            tipoSalida: "Consumo Interno",
            centroId: "c1",
            centroDestinoId: null,
            destino: "Enfermería",
            codigoSalida: null,
            enviarCorreo: true,
            correoDestino: "jefa@cmvalparaiso.cl",
            fechaEnvioCorreo: null,
            estadoPrestamo: null,
            codigoRecepcion: null
        });
        expect(r.aceptados[1]).toMatchObject({
            tipoSalida: "Consumo Interno",
            codigoSalida: "SAL-01",
            enviarCorreo: false,
            correoDestino: null,
            fechaEnvioCorreo: null,
            estadoPrestamo: null,
            codigoRecepcion: null
        });
    });

    it("salidas A Otros Centros: resuelve centroDestinoId y bodegaDestinoId sin sufijo en destino y marca RECEPCIONADO", () => {
        const r = transformarSalidas(
            [
                salida({ Tipo_Salida: "A Otros Centros", ID_Bodega: "bA", ID_Centro: "c2", Destino: "Bodega Central" }),
                salida({ ID_OrdenSalida: "s2", Tipo_Salida: "A Otros Centros", ID_Bodega: "bA", ID_Centro: "c2", Destino: "No Existe" }),
                salida({ ID_OrdenSalida: "s3", ID_Centro: "c2" }),
                salida({ ID_OrdenSalida: "s4", Tipo_Salida: "A Otros Centros", ID_Bodega: "bA", ID_Centro: "3d3f9a13", Destino: "Bodega Central" }),
                salida({ ID_OrdenSalida: "s5", Tipo_Salida: "A Otros Centros", ID_Bodega: "bA", ID_Centro: "c2", Destino: "Bodega Central", ID_User: "fantasma" })
            ],
            contexto()
        );
        expect(r.aceptados).toHaveLength(1);
        expect(r.aceptados[0]).toMatchObject({
            centroId: "c1",
            centroDestinoId: "c2",
            bodegaDestinoId: "bC",
            destino: "Bodega Central",
            estadoPrestamo: "RECEPCIONADO",
            tipoSalida: "A Otros Centros",
            codigoRecepcion: null
        });
        expect(r.advertencias).toEqual([]);
        expect(r.rechazos.map((x) => [x.clave, x.regla])).toEqual([
            ["s2", "bodega_destino_inexistente"],
            ["s3", "centro_no_coincide"],
            ["s4", "centro_prueba"],
            ["s5", "usuario_inexistente"]
        ]);
    });

    it("salidas A Otra Bodega: normaliza tipo, usa el mismo centro como centroDestinoId, busca bodegaDestinoId y deja estadoPrestamo en null", () => {
        const r = transformarSalidas(
            [
                salida({ ID_OrdenSalida: "s1", Tipo_Salida: "A Otra Bodega", ID_Bodega: "bA", ID_Centro: "c1", Destino: "bodega aseo" }),
                salida({ ID_OrdenSalida: "s2", Tipo_Salida: "A Otra Bodega", ID_Bodega: "bA", ID_Centro: "c1", Destino: "Bodega Fantasma" })
            ],
            contexto()
        );
        expect(r.aceptados).toHaveLength(1);
        expect(r.aceptados[0]).toMatchObject({
            tipoSalida: "A otra bodega",
            centroId: "c1",
            centroDestinoId: "c1",
            bodegaDestinoId: "bB",
            destino: "bodega aseo",
            estadoPrestamo: null,
            codigoRecepcion: null
        });
        expect(r.rechazos.map((x) => [x.clave, x.regla])).toEqual([["s2", "bodega_destino_inexistente"]]);
    });

    it("detalles de entrada: asigna categoria desde línea del producto, rechaza huérfanos, producto inexistente y cantidad inválida", () => {
        const base = { ID_Product: 10, Categoria: "CLINICO", Fecha_Caducidad: "2027-01-31", Cantidad: 5, Lote: "L1", ID_OrdenEntrada: "e1" };
        const r = transformarDetallesEntrada(
            [
                { ID_Entrada: "d1", ...base },
                { ID_Entrada: "d2", ...base, ID_OrdenEntrada: "e2" },
                { ID_Entrada: "d3", ...base, ID_OrdenEntrada: "ex" },
                { ID_Entrada: "d4", ...base, ID_Product: 99 },
                { ID_Entrada: "d5", ...base, Cantidad: 0 },
                { ID_Entrada: "d6", ...base, Categoria: null, Lote: null, Fecha_Caducidad: null }
            ],
            { ordenesAceptadas: new Set(["e1"]), ordenesOrigen: new Set(["e1", "e2"]), productos: new Map([[10, "ASEO"]]) }
        );
        expect(r.aceptados.map((d) => d.id)).toEqual(["d1", "d6"]);
        expect(r.aceptados[0]).toEqual({
            id: "d1",
            productoId: 10,
            categoria: "ASEO",
            fechaCaducidad: new Date(Date.UTC(2027, 0, 31)),
            cantidad: 5,
            lote: "L1",
            ordenEntradaId: "e1"
        });
        expect(r.aceptados[1]).toMatchObject({ categoria: "ASEO", lote: "SIN LOTE", fechaCaducidad: new Date(Date.UTC(2099, 11, 31)) });
        expect(r.rechazos.map((x) => [x.clave, x.regla])).toEqual([
            ["d2", "orden_no_migrada"],
            ["d3", "orden_inexistente"],
            ["d4", "producto_inexistente"],
            ["d5", "cantidad_invalida"]
        ]);
        expect(r.advertencias.map((a) => a.regla)).toEqual(["lote_vacio", "caducidad_nula"]);
    });

    it("detalles de salida: rechaza orden inexistente y acepta válidos", () => {
        const r = transformarDetallesSalida(
            [
                { ID_Detalle: "x1", ID_Product: 10, Cantidad: 2, ID_OrdenSalida: "s1", Lote: "L1", Fecha_Caducidad: "2027-01-31" },
                { ID_Detalle: "x2", ID_Product: 10, Cantidad: 2, ID_OrdenSalida: "sx", Lote: "L1", Fecha_Caducidad: "2027-01-31" }
            ],
            { ordenesAceptadas: new Set(["s1"]), ordenesOrigen: new Set(["s1"]), productos: new Set([10]) }
        );
        expect(r.aceptados).toEqual([
            { id: "x1", productoId: 10, cantidad: 2, ordenSalidaId: "s1", lote: "L1", fechaCaducidad: new Date(Date.UTC(2027, 0, 31)) }
        ]);
        expect(r.rechazos.map((x) => x.regla)).toEqual(["orden_inexistente"]);
    });

    it("transformarTodo rechaza cabeceras sin detalles aceptados y cuadra leidos === aceptados + rechazos por tabla", () => {
        const datos: DatosOrigen = {
            centros: [
                { ID_Centro: "c1", Nombre: "Cesfam Placeres", Estado: 1 },
                { ID_Centro: "c2", Nombre: "Cesfam Padre Damian", Estado: 1 }
            ],
            bodegas: [
                { ID_Bodega: "bA", Bodega: "Farmacia", ID_Centro: "c1", Estado: 1 },
                { ID_Bodega: "bC", Bodega: "bodega central ", ID_Centro: "c2", Estado: 1 }
            ],
            unidades: [{ ID_Unidad: "u", Descripcion: "Caja" }],
            productos: [{ ID_Product: 10, Linea: "ASEO", Descripcion: "Cloro" }],
            usuarios: [
                {
                    ID_User: "u1",
                    Nombre: "Ana",
                    Ap_Paterno: null,
                    Ap_Materno: null,
                    Rol: "R03",
                    ID_Bodega: "bA",
                    Telefono: null,
                    Email: "ana@cmvalparaiso.cl",
                    ID_Centro: "c1",
                    Estado: 1
                }
            ],
            entradas: [
                entrada({ ID_OrdenEntrada: "e1", Codigo_Recepcion: "NO APLICA" }),
                entrada({ ID_OrdenEntrada: "e2" }),
                entrada({ ID_OrdenEntrada: "e3" })
            ],
            entradaDetalles: [
                { ID_Entrada: "d1", ID_Product: 10, Categoria: "CLINICO", Fecha_Caducidad: "2027-01-31", Cantidad: 5, Lote: "L1", ID_OrdenEntrada: "e1" },
                { ID_Entrada: "d3", ID_Product: 99, Categoria: "CLINICO", Fecha_Caducidad: "2027-01-31", Cantidad: 5, Lote: "L1", ID_OrdenEntrada: "e3" }
            ],
            salidas: [
                salida({ ID_OrdenSalida: "s1", Tipo_Salida: "A Otros Centros", ID_Centro: "c2", Destino: "Bodega Central" }),
                salida({ ID_OrdenSalida: "s2", Tipo_Salida: "Consumo", ID_Centro: "c1", Destino: "Enfermería" }),
                salida({ ID_OrdenSalida: "s3", Tipo_Salida: "Consumo", ID_Centro: "c1", Destino: "Enfermería" })
            ],
            salidaDetalles: [
                { ID_Detalle: "x1", ID_Product: 10, Cantidad: 2, ID_OrdenSalida: "s1", Lote: "L1", Fecha_Caducidad: "2027-01-31" },
                { ID_Detalle: "x3", ID_Product: 10, Cantidad: 0, ID_OrdenSalida: "s3", Lote: "L1", Fecha_Caducidad: "2027-01-31" }
            ],
            stock: []
        };

        const r = transformarTodo(datos, { usuariosDestino: [], ahora: AHORA });

        expect(r.OrdenEntrada.aceptados.map((e) => e.id)).toEqual(["e1"]);
        expect(r.OrdenEntrada.aceptados[0].codigoRecepcion).toBeNull();
        expect(r.OrdenEntrada.rechazos.map((x) => [x.clave, x.regla])).toEqual([
            ["e2", "sin_detalle"],
            ["e3", "sin_detalle"]
        ]);
        expect(r.OrdenEntradaDetalle.aceptados[0].categoria).toBe("ASEO");

        expect(r.OrdenSalida.aceptados.map((s) => s.id)).toEqual(["s1"]);
        expect(r.OrdenSalida.aceptados[0]).toMatchObject({
            centroId: "c1",
            centroDestinoId: "c2",
            bodegaDestinoId: "bC",
            estadoPrestamo: "RECEPCIONADO",
            codigoRecepcion: null
        });
        expect(r.OrdenSalida.rechazos.map((x) => [x.clave, x.regla])).toEqual([
            ["s2", "sin_detalle"],
            ["s3", "sin_detalle"]
        ]);

        for (const tabla of TABLAS) {
            expect(r[tabla].leidos, `cuadratura en ${tabla}`).toBe(r[tabla].aceptados.length + r[tabla].rechazos.length);
        }
    });
});
