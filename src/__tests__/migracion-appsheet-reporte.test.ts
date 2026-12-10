import { describe, expect, it } from "vitest";

// migracion
import { aCsv, archivosReporte, construirResumen, validarCarga, type DestinoCargado } from "../../prisma/scripts/migracion-appsheet/reporte";
import { transformarTodo } from "../../prisma/scripts/migracion-appsheet/transformar";
import { TABLAS, type DatosOrigen, type Tabla } from "../../prisma/scripts/migracion-appsheet/tipos";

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
        expect(resumen.find((r) => r.tabla === "Stock")).toEqual({ tabla: "Stock", leidos: 2, aceptados: 1, rechazados: 1, advertencias: 0, insertados: 1 });
        expect(resumen.find((r) => r.tabla === "Centro")?.insertados).toBe(0);
        expect(construirResumen(MIGRACION, null)[0].insertados).toBeNull();
    });

    it("aCsv escapa comillas", () => {
        expect(aCsv([{ tabla: "Stock", clave: "s2", regla: "producto_inexistente", detalle: 'Producto "99"' }])).toBe(
            'clave,regla,detalle\n"s2","producto_inexistente","Producto ""99"""\n'
        );
    });

    it("archivosReporte incluye resumen, rechazos no vacíos, reasignaciones y validación", () => {
        const archivos = archivosReporte(MIGRACION, construirResumen(MIGRACION, null), []);
        expect(Object.keys(archivos).sort()).toEqual(["reasignaciones.json", "rechazos-Stock.csv", "resumen.json", "validacion.json"]);
        expect(Object.keys(archivosReporte(MIGRACION, [], null))).not.toContain("validacion.json");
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
