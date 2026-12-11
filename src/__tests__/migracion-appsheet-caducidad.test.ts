import { describe, expect, it } from "vitest";

// migracion
import {
    claveLote,
    construirIndiceCaducidad,
    resolverCaducidad,
    type IndiceCaducidad
} from "../../prisma/scripts/migracion-appsheet/caducidad";
import { transformarTodo } from "../../prisma/scripts/migracion-appsheet/transformar";
import {
    CADUCIDAD_SIN_FECHA,
    type DatosOrigen,
    type OrdenEntradaDetalleOrigen,
    type StockOrigen
} from "../../prisma/scripts/migracion-appsheet/tipos";

const AHORA = new Date(Date.UTC(2026, 9, 29, 12));

function stockOrigen(parcial: Partial<StockOrigen>): StockOrigen {
    return {
        ID_Stock: "st1",
        ID_Product: 1,
        ID_Bodega: "b1",
        Cantidad_Disponible: 5,
        Fecha_Ultima_Actualizacion: "2026-10-01",
        StockMinimo: 0,
        Lote: "L1",
        Fecha_Caducidad: "2027-03-31",
        ...parcial
    };
}

function detalleEntradaOrigen(parcial: Partial<OrdenEntradaDetalleOrigen>): OrdenEntradaDetalleOrigen {
    return {
        ID_Entrada: "de1",
        ID_Product: 1,
        Categoria: "CLINICO",
        Fecha_Caducidad: "2027-03-31",
        Cantidad: 5,
        Lote: "L1",
        ID_OrdenEntrada: "e1",
        ...parcial
    };
}

describe("caducidad (R5)", () => {
    it("claveLote normaliza lote con claveComparable y recorta espacios", () => {
        expect(claveLote(1, "b1", "L1")).toBe(claveLote(1, "b1", "l1 "));
        expect(claveLote(1, "b1", "Lóte A")).toBe(claveLote(1, "b1", "  lote a "));
        expect(claveLote(1, "b1", "L1")).not.toBe(claveLote(2, "b1", "L1"));
        expect(claveLote(1, "b1", "L1")).not.toBe(claveLote(1, "b2", "L1"));
    });

    it("recupera caducidad anterior a 2000 desde el índice coincidiendo lote con espacios y minúsculas", () => {
        const esperada = new Date(Date.UTC(2027, 2, 31));
        const indice: IndiceCaducidad = new Map([[claveLote(1, "b1", "L1"), esperada]]);
        const resultado = resolverCaducidad(new Date(Date.UTC(1969, 11, 29)), claveLote(1, "b1", "l1 "), indice);

        expect(resultado).toEqual({ fecha: esperada, advertencia: "caducidad_recuperada" });
    });

    it("recupera caducidad nula cuando existe coincidencia en el índice", () => {
        const esperada = new Date(Date.UTC(2027, 2, 31));
        const indice: IndiceCaducidad = new Map([[claveLote(1, "b1", "L1"), esperada]]);
        const resultado = resolverCaducidad(null, claveLote(1, "b1", "L1"), indice);

        expect(resultado).toEqual({ fecha: esperada, advertencia: "caducidad_recuperada" });
    });

    it("valor null sin coincidencia usa 2099-12-31 y advertencia caducidad_sin_fecha", () => {
        const indice: IndiceCaducidad = new Map();
        const resultado = resolverCaducidad(null, claveLote(1, "b1", "L1"), indice);

        expect(resultado).toEqual({ fecha: CADUCIDAD_SIN_FECHA, advertencia: "caducidad_sin_fecha" });
        expect(resultado.fecha.toISOString().startsWith("2099-12-31")).toBe(true);
    });

    it("valor anterior a 2000 sin coincidencia usa 2099-12-31 y advertencia caducidad_sin_fecha", () => {
        const indice: IndiceCaducidad = new Map();
        const resultado = resolverCaducidad(new Date(Date.UTC(1999, 4, 1)), claveLote(1, "b1", "L1"), indice);

        expect(resultado).toEqual({ fecha: CADUCIDAD_SIN_FECHA, advertencia: "caducidad_sin_fecha" });
    });

    it("valor lejano (> 2040) se conserva sin lanzar error con advertencia caducidad_lejana", () => {
        const lejana = new Date(Date.UTC(8356, 0, 1));
        const indice: IndiceCaducidad = new Map([[claveLote(1, "b1", "L1"), new Date(Date.UTC(2027, 2, 31))]]);
        const resultado = resolverCaducidad(lejana, claveLote(1, "b1", "L1"), indice);

        expect(resultado).toEqual({ fecha: lejana, advertencia: "caducidad_lejana" });
    });

    it("valor dentro de 2000-2040 se mantiene sin advertencia", () => {
        const valida = new Date(Date.UTC(2026, 4, 1));
        const indice: IndiceCaducidad = new Map();

        expect(resolverCaducidad(valida, claveLote(1, "b1", "L1"), indice)).toEqual({ fecha: valida, advertencia: null });
        expect(resolverCaducidad(new Date(Date.UTC(2000, 0, 1)), claveLote(1, "b1", "L1"), indice)).toEqual({
            fecha: new Date(Date.UTC(2000, 0, 1)),
            advertencia: null
        });
        expect(resolverCaducidad(new Date(Date.UTC(2040, 11, 31)), claveLote(1, "b1", "L1"), indice)).toEqual({
            fecha: new Date(Date.UTC(2040, 11, 31)),
            advertencia: null
        });
    });

    it("construirIndiceCaducidad da prioridad a Stock, filtra rango 2000-2040 y elige la más frecuente", () => {
        const bodegaDeOrden = new Map([["e1", "b1"]]);
        const indice = construirIndiceCaducidad(
            [
                // Stock gana a Entradas aunque Entradas tenga más repeticiones
                stockOrigen({ ID_Stock: "st1", Lote: "L1", Fecha_Caducidad: "2027-03-31" }),
                // En Stock, entre varias válidas gana la más frecuente
                stockOrigen({ ID_Stock: "st2", Lote: "L2", Fecha_Caducidad: "2027-01-15" }),
                stockOrigen({ ID_Stock: "st3", Lote: "L2", Fecha_Caducidad: "2027-06-30" }),
                stockOrigen({ ID_Stock: "st4", Lote: "L2", Fecha_Caducidad: "2027-06-30" }),
                // Fechas fuera de [2000, 2040] en Stock se ignoran y permiten caer a Entradas
                stockOrigen({ ID_Stock: "st5", Lote: "L3", Fecha_Caducidad: "1999-12-31" }),
                stockOrigen({ ID_Stock: "st6", Lote: "L3", Fecha_Caducidad: "2041-01-01" }),
                // Bordes exactos 2000 y 2040 sí se indexan
                stockOrigen({ ID_Stock: "st7", Lote: "L4", Fecha_Caducidad: "2000-01-01" }),
                stockOrigen({ ID_Stock: "st8", Lote: "L5", Fecha_Caducidad: "2040-12-31" })
            ],
            [
                detalleEntradaOrigen({ ID_Entrada: "de1", Lote: "L1", Fecha_Caducidad: "2026-01-01" }),
                detalleEntradaOrigen({ ID_Entrada: "de2", Lote: "L1", Fecha_Caducidad: "2026-01-01" }),
                detalleEntradaOrigen({ ID_Entrada: "de3", Lote: "L3", Fecha_Caducidad: "2028-02-01" }),
                detalleEntradaOrigen({ ID_Entrada: "de4", Lote: "L3", Fecha_Caducidad: "2028-05-01" }),
                detalleEntradaOrigen({ ID_Entrada: "de5", Lote: "L3", Fecha_Caducidad: "2028-05-01" }),
                // Orden sin bodega mapeada no entra al índice
                detalleEntradaOrigen({ ID_Entrada: "de6", Lote: "L6", Fecha_Caducidad: "2028-07-01", ID_OrdenEntrada: "e_desconocida" })
            ],
            bodegaDeOrden
        );

        expect(indice.get(claveLote(1, "b1", "L1"))).toEqual(new Date(Date.UTC(2027, 2, 31)));
        expect(indice.get(claveLote(1, "b1", "L2"))).toEqual(new Date(Date.UTC(2027, 5, 30)));
        expect(indice.get(claveLote(1, "b1", "L3"))).toEqual(new Date(Date.UTC(2028, 4, 1)));
        expect(indice.get(claveLote(1, "b1", "L4"))).toEqual(new Date(Date.UTC(2000, 0, 1)));
        expect(indice.get(claveLote(1, "b1", "L5"))).toEqual(new Date(Date.UTC(2040, 11, 31)));
        expect(indice.get(claveLote(1, "b1", "L6"))).toBeUndefined();
    });

    it("transformarTodo recupera caducidad en detalles de entrada, salida y stock antes de consolidar stock", () => {
        const datos: DatosOrigen = {
            centros: [{ ID_Centro: "c1", Nombre: "Cesfam Placeres", Estado: 1 }],
            bodegas: [{ ID_Bodega: "b1", Bodega: "Farmacia", ID_Centro: "c1", Estado: 1 }],
            unidades: [{ ID_Unidad: "u1", Descripcion: "Caja" }],
            productos: [
                { ID_Product: 1, Linea: "CLINICO", Descripcion: "Guantes" },
                { ID_Product: 2, Linea: "ASEO", Descripcion: "Cloro" }
            ],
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
                // Orden rechazada por usuario inexistente, pero su detalle origen alimenta el índice de caducidad
                { ID_OrdenEntrada: "e_rech", Fecha: "2026-10-01", ID_User: "fantasma", Origen: "Droguería", GuiaDespacho: null, ID_Centro: "c1", ID_Bodega: "b1", Codigo_Recepcion: null }
            ],
            entradaDetalles: [
                // Recupera desde Stock (L1 -> 2027-03-31)
                { ID_Entrada: "de1", ID_Product: 1, Categoria: "CLINICO", Fecha_Caducidad: "1969-12-29", Cantidad: 5, Lote: "l1 ", ID_OrdenEntrada: "e1" },
                // Sin coincidencia -> 2099-12-31 con caducidad_sin_fecha (no caducidad_nula)
                { ID_Entrada: "de2", ID_Product: 2, Categoria: "ASEO", Fecha_Caducidad: null, Cantidad: 3, Lote: "LX", ID_OrdenEntrada: "e1" },
                // Lejana -> se conserva con caducidad_lejana
                { ID_Entrada: "de3", ID_Product: 2, Categoria: "ASEO", Fecha_Caducidad: "8356-01-01", Cantidad: 2, Lote: "LY", ID_OrdenEntrada: "e1" },
                // Detalle de orden rechazada: alimenta índice para L2, pero no debe emitir advertencia
                { ID_Entrada: "de_rech", ID_Product: 2, Categoria: "ASEO", Fecha_Caducidad: "2028-09-15", Cantidad: 4, Lote: "L2", ID_OrdenEntrada: "e_rech" },
                // Detalle rechazado con fecha nula tampoco debe emitir advertencia
                { ID_Entrada: "de_rech_nula", ID_Product: 2, Categoria: "ASEO", Fecha_Caducidad: null, Cantidad: 1, Lote: "LZ", ID_OrdenEntrada: "e_rech" }
            ],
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
            salidaDetalles: [
                // Recupera desde detalle de entrada de orden rechazada (L2 -> 2028-09-15)
                { ID_Detalle: "ds1", ID_Product: 2, Cantidad: 1, ID_OrdenSalida: "s1", Lote: "l2 ", Fecha_Caducidad: null },
                // Sin coincidencia con año < 2000 -> 2099-12-31
                { ID_Detalle: "ds2", ID_Product: 2, Cantidad: 1, ID_OrdenSalida: "s1", Lote: "LX", Fecha_Caducidad: "1999-05-01" }
            ],
            stock: [
                // st1 (válida) + st2 (nula recuperada) deben consolidarse en una sola fila con cantidad 8
                stockOrigen({ ID_Stock: "st1", ID_Product: 1, ID_Bodega: "b1", Lote: "L1", Fecha_Caducidad: "2027-03-31", Cantidad_Disponible: 5 }),
                stockOrigen({ ID_Stock: "st2", ID_Product: 1, ID_Bodega: "b1", Lote: "l1 ", Fecha_Caducidad: null, Cantidad_Disponible: 3 }),
                // st3 con fecha lejana se conserva
                stockOrigen({ ID_Stock: "st3", ID_Product: 2, ID_Bodega: "b1", Lote: "LY", Fecha_Caducidad: "8356-01-01", Cantidad_Disponible: 1 }),
                // st_rech con bodega inexistente no debe emitir advertencia de caducidad
                stockOrigen({ ID_Stock: "st_rech", ID_Product: 2, ID_Bodega: "bx", Lote: "LX", Fecha_Caducidad: null, Cantidad_Disponible: 1 })
            ]
        };

        const r = transformarTodo(datos, { usuariosDestino: [], ahora: AHORA });

        expect(r.OrdenEntradaDetalle.aceptados.map((d) => [d.id, d.fechaCaducidad])).toEqual([
            ["de1", new Date(Date.UTC(2027, 2, 31))],
            ["de2", CADUCIDAD_SIN_FECHA],
            ["de3", new Date(Date.UTC(8356, 0, 1))]
        ]);
        expect(r.OrdenEntradaDetalle.advertencias.map((a) => [a.clave, a.regla])).toEqual([
            ["de1", "caducidad_recuperada"],
            ["de2", "caducidad_sin_fecha"],
            ["de3", "caducidad_lejana"]
        ]);

        expect(r.OrdenSalidaDetalle.aceptados.map((d) => [d.id, d.fechaCaducidad])).toEqual([
            ["ds1", new Date(Date.UTC(2028, 8, 15))],
            ["ds2", CADUCIDAD_SIN_FECHA]
        ]);
        expect(r.OrdenSalidaDetalle.advertencias.map((a) => [a.clave, a.regla])).toEqual([
            ["ds1", "caducidad_recuperada"],
            ["ds2", "caducidad_sin_fecha"]
        ]);

        // st2 recuperó 2027-03-31 antes de transformarStock y se consolidó con st1 (5 + 3 = 8); en empate de fecha gana st2 (mayor ID)
        expect(r.Stock.aceptados.map((s) => [s.id, s.cantidadDisponible, s.fechaCaducidad])).toEqual([
            ["st2", 8, new Date(Date.UTC(2027, 2, 31))],
            ["st3", 1, new Date(Date.UTC(8356, 0, 1))]
        ]);
        expect(r.Stock.rechazos.map((x) => [x.clave, x.regla])).toEqual([
            ["st_rech", "bodega_inexistente"],
            ["st1", "stock_consolidado"]
        ]);
        expect(r.Stock.advertencias.map((a) => [a.clave, a.regla])).toEqual([
            ["st3", "linea_incompatible"],
            ["st2", "caducidad_recuperada"],
            ["st3", "caducidad_lejana"]
        ]);
    });
});
