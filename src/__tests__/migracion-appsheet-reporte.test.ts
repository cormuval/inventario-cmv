import { describe, expect, it } from "vitest";

// migracion
import { aCsv, archivosReporte, construirResumen, validarCarga, type DestinoCargado } from "../../prisma/scripts/migracion-appsheet/reporte";
import { transformarTodo } from "../../prisma/scripts/migracion-appsheet/transformar";
import { TABLAS, type DatosOrigen, type MigracionTransformada, type Tabla } from "../../prisma/scripts/migracion-appsheet/tipos";

function origenMinimo(): DatosOrigen {
    return {
        centros: [{ ID_Centro: "c1", Nombre: "Cesfam", Estado: 1 }],
        bodegas: [{ ID_Bodega: "b1", Bodega: "Farmacia", ID_Centro: "c1", Estado: 1 }],
        unidades: [],
        productos: [{ ID_Product: 10, Linea: "Aseo", Descripcion: "Cloro" }],
        usuarios: [],
        entradas: [],
        entradaDetalles: [],
        salidas: [],
        salidaDetalles: [],
        stock: [
            { ID_Stock: "s1", ID_Product: 10, ID_Bodega: "b1", Cantidad_Disponible: 4, Fecha_Ultima_Actualizacion: "2026-10-01", StockMinimo: 0, Lote: "L1", Fecha_Caducidad: "2027-01-31" },
            { ID_Stock: "s2", ID_Product: 99, ID_Bodega: "b1", Cantidad_Disponible: 1, Fecha_Ultima_Actualizacion: "2026-10-01", StockMinimo: 0, Lote: "L1", Fecha_Caducidad: "2027-01-31" }
        ]
    };
}

const MIGRACION = transformarTodo(origenMinimo(), { usuariosDestino: [], ahora: new Date(Date.UTC(2026, 9, 29)) });

function destinoCompleto(): DestinoCargado {
    const ids = Object.fromEntries(
        TABLAS.map((tabla) => [tabla, (MIGRACION[tabla].aceptados as { id: string | number }[]).map((fila) => String(fila.id))])
    ) as Record<Tabla, string[]>;
    return { ids, stock: MIGRACION.Stock.aceptados.map((fila) => ({ id: fila.id, cantidadDisponible: fila.cantidadDisponible })) };
}

describe("reporte", () => {
    it("construirResumen cuenta por tabla en el orden de TABLAS", () => {
        const resumen = construirResumen(MIGRACION, { Stock: 1 });
        expect(resumen.map((r) => r.tabla)).toEqual([...TABLAS]);
        expect(resumen.find((r) => r.tabla === "Stock")).toEqual({
            tabla: "Stock",
            leidos: 2,
            migrados: 1,
            rechazados: 1,
            advertencias: 0,
            insertados: 1,
            cuadra: true
        });
        expect(resumen.find((r) => r.tabla === "Centro")?.insertados).toBe(0);
        expect(construirResumen(MIGRACION, null)[0].insertados).toBeNull();
    });

    it("construirResumen marca cuadra en true si leidos === migrados + rechazados y false en caso contrario", () => {
        const migracion: MigracionTransformada = {
            ...MIGRACION,
            Centro: {
                leidos: 3,
                aceptados: [
                    { id: "c1", nombre: "Cesfam 1", estado: true },
                    { id: "c2", nombre: "Cesfam 2", estado: true }
                ],
                rechazos: [{ tabla: "Centro", clave: "c3", regla: "centro_prueba", detalle: "Prueba" }],
                advertencias: []
            },
            Unidad: {
                leidos: 3,
                aceptados: [{ id: "u1", descripcion: "Caja" }],
                rechazos: [{ tabla: "Unidad", clave: "u2", regla: "id_vacio", detalle: "Vacío" }],
                advertencias: []
            }
        };

        const resumen = construirResumen(migracion, null);
        expect(resumen.find((r) => r.tabla === "Centro")).toEqual({
            tabla: "Centro",
            leidos: 3,
            migrados: 2,
            rechazados: 1,
            advertencias: 0,
            insertados: null,
            cuadra: true
        });
        expect(resumen.find((r) => r.tabla === "Unidad")).toEqual({
            tabla: "Unidad",
            leidos: 3,
            migrados: 1,
            rechazados: 1,
            advertencias: 0,
            insertados: null,
            cuadra: false
        });
    });

    it("aCsv escapa comillas", () => {
        expect(aCsv([{ tabla: "Stock", clave: "s2", regla: "producto_inexistente", detalle: 'Producto "99"' }])).toBe(
            'clave,regla,detalle\n"s2","producto_inexistente","Producto ""99"""\n'
        );
    });

    it("archivosReporte incluye resumen, rechazos no vacíos, descuadre-stock.csv y validación, y no incluye reasignaciones.json", () => {
        const archivos = archivosReporte(MIGRACION, construirResumen(MIGRACION, null), []);
        expect(Object.keys(archivos).sort()).toEqual(["descuadre-stock.csv", "rechazos-Stock.csv", "resumen.json", "validacion.json"]);
        expect(Object.keys(archivos)).not.toContain("reasignaciones.json");
        expect(archivos["descuadre-stock.csv"]).toBe(
            'productoId,bodegaId,lote,caducidad,calculado,saldo,diferencia\n"10","b1","L1","2027-01-31","0","4","4"\n'
        );

        const sinValidacion = archivosReporte(MIGRACION, [], null);
        expect(Object.keys(sinValidacion)).not.toContain("validacion.json");
        expect(Object.keys(sinValidacion)).not.toContain("reasignaciones.json");
        expect(Object.keys(sinValidacion)).toContain("descuadre-stock.csv");
    });

    it("archivosReporte incluye advertencias no vacías y emite descuadre-stock.csv solo con cabecera cuando no hay descuadres", () => {
        const sinDescuadre: MigracionTransformada = {
            ...MIGRACION,
            Stock: {
                ...MIGRACION.Stock,
                aceptados: [],
                advertencias: [{ tabla: "Stock", clave: "s1", regla: "cantidad_nula", detalle: "Cantidad nula" }]
            }
        };
        const archivos = archivosReporte(sinDescuadre, construirResumen(sinDescuadre, null), null);
        expect(Object.keys(archivos).sort()).toEqual([
            "advertencias-Stock.csv",
            "descuadre-stock.csv",
            "rechazos-Stock.csv",
            "resumen.json"
        ]);
        expect(archivos["descuadre-stock.csv"]).toBe("productoId,bodegaId,lote,caducidad,calculado,saldo,diferencia\n");
    });

    it("validarCarga no informa diferencias si el destino coincide", () => {
        expect(validarCarga(MIGRACION, destinoCompleto())).toEqual([]);
    });

    it("validarCarga informa filas faltantes y cantidades distintas", () => {
        const destino = destinoCompleto();
        destino.ids.Centro = [];
        destino.stock = [{ id: "s1", cantidadDisponible: 3 }];
        expect(validarCarga(MIGRACION, destino)).toEqual([
            { tabla: "Centro", clave: "c1", detalle: "Fila aceptada que no está en el destino" },
            { tabla: "Stock", clave: "s1", detalle: "Cantidad esperada 4, obtenida 3" }
        ]);
    });
});
