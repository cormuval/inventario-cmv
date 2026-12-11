import { describe, expect, it } from "vitest";

// migracion
import { transformarTodo } from "../../prisma/scripts/migracion-appsheet/transformar";
import { TABLAS, type DatosOrigen } from "../../prisma/scripts/migracion-appsheet/tipos";

const AHORA = new Date(Date.UTC(2026, 9, 29, 12));

function origenConOrdenes(): DatosOrigen {
    const indices = [1, 2, 3, 4, 5];
    return {
        centros: [{ ID_Centro: "c1", Nombre: "Cesfam Placeres", Estado: 1 }],
        bodegas: [{ ID_Bodega: "b1", Bodega: "Farmacia", ID_Centro: "c1", Estado: 1 }],
        unidades: [{ ID_Unidad: "un1", Descripcion: "Caja" }],
        productos: [
            { ID_Product: 10, Linea: "CLINICO", Descripcion: "Gasa" },
            { ID_Product: 20, Linea: "CLINICO", Descripcion: "Guante" }
        ],
        usuarios: [
            {
                ID_User: "u1",
                Nombre: "Ana",
                Ap_Paterno: "Pérez",
                Ap_Materno: null,
                Rol: "R03",
                ID_Bodega: "b1",
                Telefono: null,
                Email: "ana@cmvalparaiso.cl",
                ID_Centro: "c1",
                Estado: 1
            }
        ],
        entradas: indices.map((n) => ({
            ID_OrdenEntrada: `e${n}`,
            Fecha: `2026-10-0${n}`,
            ID_User: "u1",
            Origen: "Droguería",
            GuiaDespacho: null,
            ID_Centro: "c1",
            ID_Bodega: "b1",
            Codigo_Recepcion: null
        })),
        entradaDetalles: indices.flatMap((n) => [
            {
                ID_Entrada: `de${n}a`,
                ID_Product: 10,
                Categoria: "CLINICO",
                Fecha_Caducidad: "2027-06-30",
                Cantidad: 5,
                Lote: `LE${n}A`,
                ID_OrdenEntrada: `e${n}`
            },
            {
                ID_Entrada: `de${n}b`,
                ID_Product: 20,
                Categoria: "CLINICO",
                Fecha_Caducidad: "2027-06-30",
                Cantidad: 3,
                Lote: `LE${n}B`,
                ID_OrdenEntrada: `e${n}`
            }
        ]),
        salidas: indices.map((n) => ({
            ID_OrdenSalida: `s${n}`,
            Fecha: `2026-10-0${n}`,
            ID_User: "u1",
            ID_Bodega: "b1",
            Tipo_Salida: "Consumo",
            ID_Centro: "c1",
            Destino: "Enfermería",
            Codigo_Salida: null,
            Enviar_Correo: null,
            Correo_Destino: null
        })),
        salidaDetalles: indices.flatMap((n) => [
            {
                ID_Detalle: `ds${n}a`,
                ID_Product: 10,
                Cantidad: 2,
                ID_OrdenSalida: `s${n}`,
                Lote: `LS${n}A`,
                Fecha_Caducidad: "2027-06-30"
            },
            {
                ID_Detalle: `ds${n}b`,
                ID_Product: 20,
                Cantidad: 1,
                ID_OrdenSalida: `s${n}`,
                Lote: `LS${n}B`,
                Fecha_Caducidad: "2027-06-30"
            }
        ]),
        stock: [1, 2, 3, 4].map((n) => ({
            ID_Stock: `st${n}`,
            ID_Product: n % 2 === 0 ? 20 : 10,
            ID_Bodega: "b1",
            Cantidad_Disponible: n * 10,
            Fecha_Ultima_Actualizacion: "2026-10-10",
            StockMinimo: 0,
            Lote: `LST${n}`,
            Fecha_Caducidad: "2027-06-30"
        }))
    };
}

describe("transformarTodo con --limite", () => {
    it("con 5 entradas y 5 salidas, limite: 3 deja 3 cabeceras de cada tipo, solo sus detalles, stock completo y cuadra todas las tablas", () => {
        const r = transformarTodo(origenConOrdenes(), { ahora: AHORA, limite: 3 });

        expect(r.OrdenEntrada.aceptados.map((e) => e.id)).toEqual(["e1", "e2", "e3"]);
        expect(r.OrdenEntradaDetalle.aceptados.map((d) => d.id)).toEqual(["de1a", "de1b", "de2a", "de2b", "de3a", "de3b"]);
        expect(r.OrdenSalida.aceptados.map((s) => s.id)).toEqual(["s1", "s2", "s3"]);
        expect(r.OrdenSalidaDetalle.aceptados.map((d) => d.id)).toEqual(["ds1a", "ds1b", "ds2a", "ds2b", "ds3a", "ds3b"]);

        expect(r.Stock.aceptados.map((s) => s.id)).toEqual(["st1", "st2", "st3", "st4"]);
        expect(r.Centro.aceptados).toHaveLength(1);
        expect(r.Bodega.aceptados).toHaveLength(1);
        expect(r.Unidad.aceptados).toHaveLength(1);
        expect(r.Producto.aceptados).toHaveLength(2);
        expect(r.Usuario.aceptados).toHaveLength(1);

        expect(r.OrdenEntrada.rechazos.map((x) => [x.clave, x.regla])).toEqual([
            ["e4", "limite"],
            ["e5", "limite"]
        ]);
        expect(r.OrdenEntradaDetalle.rechazos.map((x) => [x.clave, x.regla])).toEqual([
            ["de4a", "limite"],
            ["de4b", "limite"],
            ["de5a", "limite"],
            ["de5b", "limite"]
        ]);
        expect(r.OrdenSalida.rechazos.map((x) => [x.clave, x.regla])).toEqual([
            ["s4", "limite"],
            ["s5", "limite"]
        ]);
        expect(r.OrdenSalidaDetalle.rechazos.map((x) => [x.clave, x.regla])).toEqual([
            ["ds4a", "limite"],
            ["ds4b", "limite"],
            ["ds5a", "limite"],
            ["ds5b", "limite"]
        ]);

        for (const tabla of TABLAS) {
            expect(r[tabla].leidos, `cuadratura en ${tabla}`).toBe(r[tabla].aceptados.length + r[tabla].rechazos.length);
        }
    });

    it("con limite: null o mayor al total conserva todas las órdenes y detalles", () => {
        const sinLimite = transformarTodo(origenConOrdenes(), { ahora: AHORA, limite: null });
        const limiteAlto = transformarTodo(origenConOrdenes(), { ahora: AHORA, limite: 10 });

        for (const r of [sinLimite, limiteAlto]) {
            expect(r.OrdenEntrada.aceptados).toHaveLength(5);
            expect(r.OrdenEntradaDetalle.aceptados).toHaveLength(10);
            expect(r.OrdenSalida.aceptados).toHaveLength(5);
            expect(r.OrdenSalidaDetalle.aceptados).toHaveLength(10);
            expect(r.Stock.aceptados).toHaveLength(4);
        }
    });

    it("aplica el límite sobre órdenes aceptadas y omite advertencias de filas fuera del límite", () => {
        const datos = origenConOrdenes();
        datos.entradas.unshift({
            ID_OrdenEntrada: "e0",
            Fecha: "2026-10-01",
            ID_User: "fantasma",
            Origen: "Droguería",
            GuiaDespacho: null,
            ID_Centro: "c1",
            ID_Bodega: "b1",
            Codigo_Recepcion: null
        });
        datos.salidas.unshift({
            ID_OrdenSalida: "s0",
            Fecha: "2026-10-01",
            ID_User: "fantasma",
            ID_Bodega: "b1",
            Tipo_Salida: "Consumo",
            ID_Centro: "c1",
            Destino: "Enfermería",
            Codigo_Salida: null,
            Enviar_Correo: null,
            Correo_Destino: null
        });
        // Detalle de e4 (quedará fuera del límite) con lote vacío -> no debe emitir advertencia
        const detalleE4 = datos.entradaDetalles.find((d) => d.ID_Entrada === "de4a");
        if (detalleE4) detalleE4.Lote = "";

        const r = transformarTodo(datos, { ahora: AHORA, limite: 3 });

        expect(r.OrdenEntrada.aceptados.map((e) => e.id)).toEqual(["e1", "e2", "e3"]);
        expect(r.OrdenSalida.aceptados.map((s) => s.id)).toEqual(["s1", "s2", "s3"]);
        expect(r.OrdenEntradaDetalle.advertencias.some((a) => a.clave === "de4a")).toBe(false);
        for (const tabla of TABLAS) {
            expect(r[tabla].leidos, `cuadratura en ${tabla}`).toBe(r[tabla].aceptados.length + r[tabla].rechazos.length);
        }
    });
});
