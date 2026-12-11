import { describe, expect, it } from "vitest";

// migracion
import { fechaHoraSantiago } from "../../prisma/scripts/migracion-appsheet/normalizar";
import { transformarStock, type ContextoStock } from "../../prisma/scripts/migracion-appsheet/reglas-stock";
import { calcularDescuadreStock } from "../../prisma/scripts/migracion-appsheet/reporte";
import { transformarTodo } from "../../prisma/scripts/migracion-appsheet/transformar";
import {
    CADUCIDAD_SIN_FECHA,
    TABLAS,
    type DatosOrigen,
    type MigracionTransformada,
    type StockOrigen
} from "../../prisma/scripts/migracion-appsheet/tipos";

const AHORA = new Date(Date.UTC(2026, 9, 29, 12));

function stock(parcial: Partial<StockOrigen>): StockOrigen {
    return {
        ID_Stock: "s1",
        ID_Product: 10,
        ID_Bodega: "b1",
        Cantidad_Disponible: 5,
        Fecha_Ultima_Actualizacion: "2026-10-01",
        StockMinimo: 2,
        Lote: "L1",
        Fecha_Caducidad: "2027-01-31",
        ...parcial
    };
}

function contextoStock(parcial?: Partial<ContextoStock>): ContextoStock {
    return {
        bodegas: [
            { id: "b1", centroId: "c1", tipo: "CLINICA" },
            { id: "bAseo", centroId: "c1", tipo: "ASEO" }
        ],
        bodegasPrueba: new Set(["bp"]),
        productos: new Map([
            [10, "ENFERMERÍA"],
            [20, "ASEO"]
        ]),
        ahora: AHORA,
        ...parcial
    };
}

describe("reglas de stock", () => {
    it("consolida duplicados conservando la fecha más reciente, suma cantidades, fija stockMinimo en 0 y rechaza el antiguo como stock_consolidado", () => {
        const r = transformarStock(
            [
                stock({ ID_Stock: "s1", Cantidad_Disponible: 5, StockMinimo: 7, Fecha_Ultima_Actualizacion: "2026-01-01" }),
                stock({ ID_Stock: "s2", Lote: " l1 ", Cantidad_Disponible: 3, StockMinimo: 4, Fecha_Ultima_Actualizacion: "2026-06-01" })
            ],
            contextoStock()
        );

        expect(r.aceptados).toEqual([
            {
                id: "s2",
                productoId: 10,
                bodegaId: "b1",
                cantidadDisponible: 8,
                fechaUltimaActualizacion: fechaHoraSantiago(new Date(Date.UTC(2026, 5, 1))),
                stockMinimo: 0,
                lote: "l1",
                fechaCaducidad: new Date(Date.UTC(2027, 0, 31))
            }
        ]);
        expect(r.rechazos.map((x) => [x.clave, x.regla])).toEqual([["s1", "stock_consolidado"]]);
        expect(r.advertencias).toEqual([]);
        expect(r.leidos).toBe(r.aceptados.length + r.rechazos.length);
    });

    it("en empate de Fecha_Ultima_Actualizacion gana el mayor ID y consolida lotes que difieren por acento o mayúsculas", () => {
        const r = transformarStock(
            [
                stock({ ID_Stock: "s1", Lote: "Lóte1", Cantidad_Disponible: 5, Fecha_Ultima_Actualizacion: "2026-10-01" }),
                stock({ ID_Stock: "s2", Lote: "lote1", Cantidad_Disponible: 4, Fecha_Ultima_Actualizacion: "2026-10-01" })
            ],
            contextoStock()
        );

        expect(r.aceptados.map((x) => [x.id, x.cantidadDisponible, x.stockMinimo])).toEqual([["s2", 9, 0]]);
        expect(r.rechazos.map((x) => [x.clave, x.regla])).toEqual([["s1", "stock_consolidado"]]);
    });

    it("al consolidar una fila con fecha explícita gana a una con fecha nula y convierte Date con fechaHoraSantiago", () => {
        const fechaInvierno = new Date("2026-07-01T10:30:00Z");
        const r = transformarStock(
            [
                stock({ ID_Stock: "s1", Cantidad_Disponible: 2, Fecha_Ultima_Actualizacion: fechaInvierno }),
                stock({ ID_Stock: "s9", Cantidad_Disponible: 3, Fecha_Ultima_Actualizacion: null })
            ],
            contextoStock()
        );

        expect(r.aceptados).toHaveLength(1);
        expect(r.aceptados[0]).toMatchObject({
            id: "s1",
            cantidadDisponible: 5,
            stockMinimo: 0,
            fechaUltimaActualizacion: new Date("2026-07-01T14:30:00.000Z")
        });
        expect(r.rechazos.map((x) => [x.clave, x.regla])).toEqual([["s9", "stock_consolidado"]]);
    });

    it("rechaza bodega de prueba, bodega y producto inexistentes; cantidad nula pasa a 0 y lote vacío a SIN LOTE", () => {
        const r = transformarStock(
            [
                stock({ ID_Stock: "a", ID_Bodega: "bp" }),
                stock({ ID_Stock: "b", ID_Bodega: "bx" }),
                stock({ ID_Stock: "c", ID_Product: 99 }),
                stock({ ID_Stock: "d", Cantidad_Disponible: null, Lote: "   ", Fecha_Ultima_Actualizacion: null, StockMinimo: 9 })
            ],
            contextoStock()
        );

        expect(r.rechazos.map((x) => [x.clave, x.regla])).toEqual([
            ["a", "centro_prueba"],
            ["b", "bodega_inexistente"],
            ["c", "producto_inexistente"]
        ]);
        expect(r.aceptados[0]).toMatchObject({
            id: "d",
            cantidadDisponible: 0,
            stockMinimo: 0,
            lote: "SIN LOTE",
            fechaUltimaActualizacion: AHORA
        });
        expect(r.advertencias.map((a) => a.regla)).toEqual(["cantidad_nula", "lote_vacio"]);
    });

    it("emite advertencia linea_incompatible según compatibilidad de línea y tipo de bodega (R10)", () => {
        const r = transformarStock(
            [
                stock({ ID_Stock: "s1", ID_Product: 10, ID_Bodega: "bAseo", Lote: "L1" }),
                stock({ ID_Stock: "s2", ID_Product: 20, ID_Bodega: "bAseo", Lote: "L2" }),
                stock({ ID_Stock: "s3", ID_Product: 20, ID_Bodega: "b1", Lote: "L3" }),
                stock({ ID_Stock: "s4", ID_Product: 10, ID_Bodega: "b1", Lote: "L4" })
            ],
            contextoStock()
        );

        expect(r.aceptados.map((s) => s.id)).toEqual(["s1", "s2", "s3", "s4"]);
        expect(r.rechazos).toEqual([]);
        expect(r.advertencias.map((a) => [a.clave, a.regla])).toEqual([
            ["s1", "linea_incompatible"],
            ["s3", "linea_incompatible"]
        ]);
    });

    it("al consolidar conserva las advertencias tanto de filas perdedoras como del ganador", () => {
        const r = transformarStock(
            [
                stock({
                    ID_Stock: "s1",
                    Lote: "SIN LOTE",
                    Cantidad_Disponible: null,
                    Fecha_Ultima_Actualizacion: "2026-01-01"
                }),
                stock({
                    ID_Stock: "s2",
                    Lote: "   ",
                    Cantidad_Disponible: 5,
                    Fecha_Ultima_Actualizacion: "2026-06-01"
                })
            ],
            contextoStock()
        );

        expect(r.aceptados).toHaveLength(1);
        expect(r.aceptados[0]).toMatchObject({ id: "s2", cantidadDisponible: 5, stockMinimo: 0, lote: "SIN LOTE" });
        expect(r.rechazos.map((x) => [x.clave, x.regla])).toEqual([["s1", "stock_consolidado"]]);
        expect(r.advertencias.map((a) => [a.clave, a.regla])).toEqual([
            ["s1", "cantidad_nula"],
            ["s2", "lote_vacio"]
        ]);
    });
});

describe("calcularDescuadreStock", () => {
    function migracionBase(saldo: number): MigracionTransformada {
        const fechaOrden = new Date(Date.UTC(2026, 9, 1));
        const caducidad = new Date(Date.UTC(2027, 2, 31));
        return {
            Centro: { leidos: 0, aceptados: [], rechazos: [], advertencias: [] },
            Bodega: { leidos: 0, aceptados: [], rechazos: [], advertencias: [] },
            Unidad: { leidos: 0, aceptados: [], rechazos: [], advertencias: [] },
            Producto: { leidos: 0, aceptados: [], rechazos: [], advertencias: [] },
            Usuario: { leidos: 0, aceptados: [], rechazos: [], advertencias: [] },
            OrdenEntrada: {
                leidos: 1,
                aceptados: [
                    {
                        id: "e1",
                        fecha: fechaOrden,
                        usuarioId: "u1",
                        origen: "Droguería",
                        guiaDespacho: null,
                        centroId: "c1",
                        bodegaId: "b1",
                        codigoRecepcion: null
                    }
                ],
                rechazos: [],
                advertencias: []
            },
            OrdenEntradaDetalle: {
                leidos: 1,
                aceptados: [
                    {
                        id: "de1",
                        productoId: 1,
                        categoria: "ENFERMERÍA",
                        fechaCaducidad: caducidad,
                        cantidad: 10,
                        lote: "L1",
                        ordenEntradaId: "e1"
                    }
                ],
                rechazos: [],
                advertencias: []
            },
            OrdenSalida: {
                leidos: 1,
                aceptados: [
                    {
                        id: "os1",
                        fecha: fechaOrden,
                        usuarioId: "u1",
                        bodegaId: "b1",
                        bodegaDestinoId: null,
                        tipoSalida: "Consumo Interno",
                        centroId: "c1",
                        centroDestinoId: null,
                        destino: "Box",
                        codigoSalida: null,
                        enviarCorreo: false,
                        correoDestino: null,
                        fechaEnvioCorreo: null,
                        estadoPrestamo: null,
                        codigoRecepcion: null
                    }
                ],
                rechazos: [],
                advertencias: []
            },
            OrdenSalidaDetalle: {
                leidos: 1,
                aceptados: [
                    {
                        id: "ds1",
                        productoId: 1,
                        cantidad: 4,
                        ordenSalidaId: "os1",
                        lote: "L1",
                        fechaCaducidad: caducidad
                    }
                ],
                rechazos: [],
                advertencias: []
            },
            Stock: {
                leidos: 1,
                aceptados: [
                    {
                        id: "st1",
                        productoId: 1,
                        bodegaId: "b1",
                        cantidadDisponible: saldo,
                        fechaUltimaActualizacion: fechaOrden,
                        stockMinimo: 0,
                        lote: "L1",
                        fechaCaducidad: caducidad
                    }
                ],
                rechazos: [],
                advertencias: []
            },
            reasignaciones: {}
        };
    }

    it("informa descuadre cuando saldo difiere de entradas menos salidas y devuelve vacío cuando cuadra", () => {
        expect(calcularDescuadreStock(migracionBase(5))).toEqual([
            {
                productoId: 1,
                bodegaId: "b1",
                lote: "L1",
                caducidad: "2027-03-31",
                calculado: 6,
                saldo: 5,
                diferencia: -1
            }
        ]);
        expect(calcularDescuadreStock(migracionBase(6))).toEqual([]);
    });

    it("suma traspasos A otra bodega y A Otros Centros al calculado de la bodegaDestinoId", () => {
        const fechaOrden = new Date(Date.UTC(2026, 9, 1));
        const caducidad = new Date(Date.UTC(2027, 2, 31));
        const migracion = migracionBase(6);

        // b1 recibe 10, envía 4 a b2 ("A otra bodega") y 2 a b3 ("A Otros Centros") -> b1 calculado = 4, b2 calculado = 4, b3 calculado = 2
        migracion.OrdenSalida.aceptados = [
            {
                id: "os1",
                fecha: fechaOrden,
                usuarioId: "u1",
                bodegaId: "b1",
                bodegaDestinoId: "b2",
                tipoSalida: "A otra bodega",
                centroId: "c1",
                centroDestinoId: "c1",
                destino: "Bodega 2",
                codigoSalida: null,
                enviarCorreo: false,
                correoDestino: null,
                fechaEnvioCorreo: null,
                estadoPrestamo: null,
                codigoRecepcion: null
            },
            {
                id: "os2",
                fecha: fechaOrden,
                usuarioId: "u1",
                bodegaId: "b1",
                bodegaDestinoId: "b3",
                tipoSalida: "A Otros Centros",
                centroId: "c1",
                centroDestinoId: "c2",
                destino: "Bodega 3",
                codigoSalida: null,
                enviarCorreo: false,
                correoDestino: null,
                fechaEnvioCorreo: null,
                estadoPrestamo: "RECEPCIONADO",
                codigoRecepcion: null
            }
        ];
        migracion.OrdenSalidaDetalle.aceptados = [
            { id: "ds1", productoId: 1, cantidad: 4, ordenSalidaId: "os1", lote: "L1", fechaCaducidad: caducidad },
            { id: "ds2", productoId: 1, cantidad: 2, ordenSalidaId: "os2", lote: "L1", fechaCaducidad: caducidad }
        ];
        migracion.Stock.aceptados = [
            { id: "st1", productoId: 1, bodegaId: "b1", cantidadDisponible: 4, fechaUltimaActualizacion: fechaOrden, stockMinimo: 0, lote: "L1", fechaCaducidad: caducidad },
            { id: "st2", productoId: 1, bodegaId: "b2", cantidadDisponible: 4, fechaUltimaActualizacion: fechaOrden, stockMinimo: 0, lote: "L1", fechaCaducidad: caducidad },
            { id: "st3", productoId: 1, bodegaId: "b3", cantidadDisponible: 1, fechaUltimaActualizacion: fechaOrden, stockMinimo: 0, lote: "L1", fechaCaducidad: caducidad }
        ];

        expect(calcularDescuadreStock(migracion)).toEqual([
            {
                productoId: 1,
                bodegaId: "b3",
                lote: "L1",
                caducidad: "2027-03-31",
                calculado: 2,
                saldo: 1,
                diferencia: -1
            }
        ]);
    });

    it("detecta lotes sin stock o sin movimientos, ignora saldo 0 sin movimientos y compara lotes sin distinguir acentos ni mayúsculas", () => {
        const fechaOrden = new Date(Date.UTC(2026, 9, 1));
        const caducidad = new Date(Date.UTC(2027, 2, 31));
        const migracion = migracionBase(0);

        // L1 tiene entrada 10 y salida 4 -> calculado 6; stock tiene "l1" con saldo 6 -> cuadra
        migracion.OrdenEntradaDetalle.aceptados = [
            { id: "de1", productoId: 1, categoria: "ENFERMERÍA", fechaCaducidad: caducidad, cantidad: 10, lote: "Lóte1", ordenEntradaId: "e1" },
            { id: "de2", productoId: 2, categoria: "ENFERMERÍA", fechaCaducidad: caducidad, cantidad: 3, lote: "SIN-STOCK", ordenEntradaId: "e1" }
        ];
        migracion.OrdenSalidaDetalle.aceptados = [
            { id: "ds1", productoId: 1, cantidad: 4, ordenSalidaId: "os1", lote: "lote1", fechaCaducidad: caducidad }
        ];
        migracion.Stock.aceptados = [
            { id: "st1", productoId: 1, bodegaId: "b1", cantidadDisponible: 6, fechaUltimaActualizacion: fechaOrden, stockMinimo: 0, lote: "lote1", fechaCaducidad: caducidad },
            { id: "st2", productoId: 3, bodegaId: "b1", cantidadDisponible: 7, fechaUltimaActualizacion: fechaOrden, stockMinimo: 0, lote: "SOLO-STOCK", fechaCaducidad: caducidad },
            { id: "st3", productoId: 4, bodegaId: "b1", cantidadDisponible: 0, fechaUltimaActualizacion: fechaOrden, stockMinimo: 0, lote: "CERO", fechaCaducidad: caducidad }
        ];

        expect(calcularDescuadreStock(migracion)).toEqual([
            {
                productoId: 2,
                bodegaId: "b1",
                lote: "SIN-STOCK",
                caducidad: "2027-03-31",
                calculado: 3,
                saldo: 0,
                diferencia: -3
            },
            {
                productoId: 3,
                bodegaId: "b1",
                lote: "SOLO-STOCK",
                caducidad: "2027-03-31",
                calculado: 0,
                saldo: 7,
                diferencia: 7
            }
        ]);
    });
});

describe("transformarTodo", () => {
    function origen(): DatosOrigen {
        return {
            centros: [
                { ID_Centro: "c1", Nombre: "Cesfam Placeres", Estado: 1 },
                { ID_Centro: "3d3f9a13", Nombre: "Centro Prueba", Estado: 1 }
            ],
            bodegas: [
                { ID_Bodega: "b1", Bodega: "Farmacia", ID_Centro: "c1", Estado: 1 },
                { ID_Bodega: "bp", Bodega: "Prueba", ID_Centro: "3d3f9a13", Estado: 1 }
            ],
            unidades: [{ ID_Unidad: "u", Descripcion: "Caja" }],
            productos: [{ ID_Product: 10, Linea: "ENFERMERÍA", Descripcion: "Gasa" }],
            usuarios: [
                {
                    ID_User: "u1",
                    Nombre: "Ana",
                    Ap_Paterno: null,
                    Ap_Materno: null,
                    Rol: "R03",
                    ID_Bodega: "b1",
                    Telefono: null,
                    Email: "ana@cmvalparaiso.cl",
                    ID_Centro: "c1",
                    Estado: 1
                }
            ],
            entradas: [
                { ID_OrdenEntrada: "e1", Fecha: "2026-10-01", ID_User: "u1", Origen: "Droguería", GuiaDespacho: null, ID_Centro: "c1", ID_Bodega: "b1", Codigo_Recepcion: null },
                { ID_OrdenEntrada: "e2", Fecha: "2026-10-01", ID_User: "u1", Origen: "Droguería", GuiaDespacho: null, ID_Centro: "3d3f9a13", ID_Bodega: "bp", Codigo_Recepcion: null }
            ],
            entradaDetalles: [
                { ID_Entrada: "d1", ID_Product: 10, Categoria: "Insumo", Fecha_Caducidad: "2027-01-31", Cantidad: 5, Lote: "L1", ID_OrdenEntrada: "e1" },
                { ID_Entrada: "d2", ID_Product: 10, Categoria: "Insumo", Fecha_Caducidad: "2027-01-31", Cantidad: 5, Lote: "L1", ID_OrdenEntrada: "e2" }
            ],
            salidas: [
                {
                    ID_OrdenSalida: "s1",
                    Fecha: "2026-10-02",
                    ID_User: "fantasma",
                    ID_Bodega: "b1",
                    Tipo_Salida: "Consumo",
                    ID_Centro: "c1",
                    Destino: "Enfermería",
                    Codigo_Salida: null,
                    Enviar_Correo: null,
                    Correo_Destino: null
                }
            ],
            salidaDetalles: [{ ID_Detalle: "x1", ID_Product: 10, Cantidad: 1, ID_OrdenSalida: "s1", Lote: "L1", Fecha_Caducidad: "2027-01-31" }],
            stock: [stock({})]
        };
    }

    it("encadena las reglas: excluye Centro Prueba en cascada y rechaza usuario inexistente", () => {
        const r = transformarTodo(origen(), { usuariosDestino: [], ahora: AHORA });
        expect(r.Centro.aceptados.map((c) => c.id)).toEqual(["c1"]);
        expect(r.Bodega.rechazos.map((x) => x.regla)).toEqual(["centro_prueba"]);
        expect(r.OrdenEntrada.rechazos.map((x) => [x.clave, x.regla])).toEqual([["e2", "centro_prueba"]]);
        expect(r.OrdenEntradaDetalle.rechazos.map((x) => [x.clave, x.regla])).toEqual([["d2", "orden_no_migrada"]]);
        expect(r.OrdenSalida.aceptados).toEqual([]);
        expect(r.OrdenSalida.rechazos.map((x) => [x.clave, x.regla])).toEqual([["s1", "usuario_inexistente"]]);
        expect(r.OrdenSalidaDetalle.rechazos.map((x) => [x.clave, x.regla])).toEqual([["x1", "orden_no_migrada"]]);
        expect(r.Stock.aceptados).toHaveLength(1);
        expect(r.Usuario.aceptados.map((u) => u.id)).toEqual(["u1"]);
        for (const tabla of TABLAS) {
            expect(r[tabla].leidos, `cuadratura en ${tabla}`).toBe(r[tabla].aceptados.length + r[tabla].rechazos.length);
        }
    });

    it("es determinista", () => {
        const a = transformarTodo(origen(), { usuariosDestino: [], ahora: AHORA });
        const b = transformarTodo(origen(), { usuariosDestino: [], ahora: AHORA });
        expect(a).toEqual(b);
    });

    it("no reasigna usuarios por email del destino", () => {
        const r = transformarTodo(origen(), { usuariosDestino: [{ id: "admin-seed", email: "ana@cmvalparaiso.cl" }], ahora: AHORA });
        expect(r.reasignaciones).toEqual({});
        expect(r.OrdenEntrada.aceptados[0].usuarioId).toBe("u1");
    });

    it("asigna la misma caducidad a un detalle de salida y una fila de stock con caducidad nula y sin coincidencia en el índice", () => {
        const datos: DatosOrigen = {
            centros: [{ ID_Centro: "c1", Nombre: "Cesfam Placeres", Estado: 1 }],
            bodegas: [{ ID_Bodega: "b1", Bodega: "Farmacia", ID_Centro: "c1", Estado: 1 }],
            unidades: [],
            productos: [{ ID_Product: 10, Linea: "ENFERMERÍA", Descripcion: "Gasa" }],
            usuarios: [
                {
                    ID_User: "u1",
                    Nombre: "Ana",
                    Ap_Paterno: null,
                    Ap_Materno: null,
                    Rol: "R03",
                    ID_Bodega: "b1",
                    Telefono: null,
                    Email: "ana@cmvalparaiso.cl",
                    ID_Centro: "c1",
                    Estado: 1
                }
            ],
            entradas: [],
            entradaDetalles: [],
            salidas: [
                {
                    ID_OrdenSalida: "s1",
                    Fecha: "2026-10-02",
                    ID_User: "u1",
                    ID_Bodega: "b1",
                    Tipo_Salida: "Consumo",
                    ID_Centro: "c1",
                    Destino: "Enfermería",
                    Codigo_Salida: null,
                    Enviar_Correo: null,
                    Correo_Destino: null
                }
            ],
            salidaDetalles: [{ ID_Detalle: "ds1", ID_Product: 10, Cantidad: 2, ID_OrdenSalida: "s1", Lote: "L-SIN-CAD", Fecha_Caducidad: null }],
            stock: [stock({ ID_Stock: "st1", ID_Product: 10, ID_Bodega: "b1", Lote: "L-SIN-CAD", Fecha_Caducidad: null, Cantidad_Disponible: 5 })]
        };

        const r = transformarTodo(datos, { usuariosDestino: [], ahora: AHORA });

        expect(r.OrdenSalidaDetalle.aceptados).toHaveLength(1);
        expect(r.Stock.aceptados).toHaveLength(1);
        expect(r.OrdenSalidaDetalle.aceptados[0].fechaCaducidad).toEqual(CADUCIDAD_SIN_FECHA);
        expect(r.Stock.aceptados[0].fechaCaducidad).toEqual(r.OrdenSalidaDetalle.aceptados[0].fechaCaducidad);
    });
});
