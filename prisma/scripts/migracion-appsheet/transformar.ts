// Orquesta las reglas en el orden de dependencias (spec, sección 6.1).

// migracion
import { claveLote, construirIndiceCaducidad, resolverCaducidad, type AdvertenciaCaducidad, type IndiceCaducidad } from "./caducidad";
import { claveFecha, entero, fecha, rechazo, recortar, texto } from "./normalizar";
import { transformarBodegas, transformarCentros, transformarProductos, transformarUnidades } from "./reglas-maestros";
import {
    rechazarOrdenesSinDetalle,
    transformarDetallesEntrada,
    transformarDetallesSalida,
    transformarEntradas,
    transformarSalidas
} from "./reglas-ordenes";
import { transformarStock } from "./reglas-stock";
import { contarOrdenesPorUsuario, crearResolverUsuario, transformarUsuarios } from "./reglas-usuarios";
import {
    CENTRO_PRUEBA_ID,
    LOTE_SIN_LOTE,
    type ContextoMigracion,
    type DatosOrigen,
    type MigracionTransformada,
    type Rechazo,
    type Tabla,
    type TablaTransformada,
    type Valor
} from "./tipos";

function idsTexto(valores: Valor[]): Set<string> {
    return new Set(valores.map((valor) => texto(valor)).filter((id): id is string => id !== null));
}

function mapaBodegaPorOrden<T>(filas: T[], obtenerId: (fila: T) => Valor, obtenerBodega: (fila: T) => Valor): Map<string, string> {
    const mapa = new Map<string, string>();
    for (const fila of filas) {
        const id = texto(obtenerId(fila));
        const bodegaId = texto(obtenerBodega(fila));
        if (id !== null && bodegaId !== null && !mapa.has(id)) {
            mapa.set(id, bodegaId);
        }
    }
    return mapa;
}

function detalleAdvertenciaCaducidad(regla: AdvertenciaCaducidad, original: Date | null, resuelta: Date): string {
    const fechaOriginal = original === null ? "nula" : claveFecha(original);
    if (regla === "caducidad_recuperada") {
        return `Caducidad ${fechaOriginal} recuperada como ${claveFecha(resuelta)}`;
    }
    if (regla === "caducidad_sin_fecha") {
        return `Caducidad ${fechaOriginal} sin coincidencia: se usa ${claveFecha(resuelta)}`;
    }
    return `Caducidad fuera de rango (${claveFecha(resuelta)}): se conserva`;
}

interface FilasConCaducidad<T> {
    filas: T[];
    advertencias: Map<string, Rechazo>;
}

function aplicarCaducidad<T extends { ID_Product: Valor; Lote: Valor; Fecha_Caducidad: Valor }>(
    tabla: Tabla,
    filas: T[],
    obtenerId: (fila: T) => Valor,
    obtenerBodega: (fila: T) => string | null,
    indice: IndiceCaducidad
): FilasConCaducidad<T> {
    const advertencias = new Map<string, Rechazo>();
    const vistos = new Set<string>();
    const resultado = filas.map((fila) => {
        const id = texto(obtenerId(fila));
        const productoId = entero(fila.ID_Product);
        const bodegaId = obtenerBodega(fila);
        const loteLimpio = texto(fila.Lote);
        const lote = loteLimpio === null ? LOTE_SIN_LOTE : recortar(loteLimpio);
        const original = fecha(fila.Fecha_Caducidad);
        const clave = productoId !== null && bodegaId !== null ? claveLote(productoId, bodegaId, lote) : "";
        const resuelta = resolverCaducidad(original, clave, indice);

        if (id !== null && !vistos.has(id)) {
            vistos.add(id);
            if (resuelta.advertencia !== null) {
                advertencias.set(
                    id,
                    rechazo(tabla, id, resuelta.advertencia, detalleAdvertenciaCaducidad(resuelta.advertencia, original, resuelta.fecha))
                );
            }
        }

        return { ...fila, Fecha_Caducidad: resuelta.fecha };
    });

    return { filas: resultado, advertencias };
}

function adjuntarAdvertenciasCaducidad<T>(tabla: TablaTransformada<T>, advertenciasPorId: Map<string, Rechazo>): void {
    if (advertenciasPorId.size === 0) return;
    const rechazados = new Set(tabla.rechazos.filter((item) => item.regla !== "clave_duplicada").map((item) => item.clave));
    for (const [id, advertencia] of advertenciasPorId) {
        if (!rechazados.has(id)) {
            tabla.advertencias.push(advertencia);
        }
    }
}

function aplicarLimiteOrdenes<TOrden extends { id: string }, TDetalle extends { id: string }>(
    tablaOrden: Tabla,
    tablaDetalle: Tabla,
    ordenes: TablaTransformada<TOrden>,
    detalles: TablaTransformada<TDetalle>,
    obtenerOrdenId: (detalle: TDetalle) => string,
    limite: number | null
): { ordenes: TablaTransformada<TOrden>; detalles: TablaTransformada<TDetalle> } {
    if (limite === null || ordenes.aceptados.length <= limite) {
        return { ordenes, detalles };
    }

    const ordenesAceptadas = ordenes.aceptados.slice(0, limite);
    const ordenesOmitidas = ordenes.aceptados.slice(limite);
    const idsPermitidos = new Set(ordenesAceptadas.map((orden) => orden.id));
    const idsOrdenesOmitidas = new Set(ordenesOmitidas.map((orden) => orden.id));

    const detallesAceptados: TDetalle[] = [];
    const rechazosDetalles = [...detalles.rechazos];
    const idsDetallesOmitidos = new Set<string>();
    for (const detalle of detalles.aceptados) {
        if (idsPermitidos.has(obtenerOrdenId(detalle))) {
            detallesAceptados.push(detalle);
        } else {
            idsDetallesOmitidos.add(detalle.id);
            rechazosDetalles.push(rechazo(tablaDetalle, detalle.id, "limite", `Detalle omitido por --limite=${limite}`));
        }
    }

    const rechazosOrdenes = [
        ...ordenes.rechazos,
        ...ordenesOmitidas.map((orden) => rechazo(tablaOrden, orden.id, "limite", `Orden omitida por --limite=${limite}`))
    ];

    return {
        ordenes: {
            leidos: ordenes.leidos,
            aceptados: ordenesAceptadas,
            rechazos: rechazosOrdenes,
            advertencias: ordenes.advertencias.filter((advertencia) => !idsOrdenesOmitidas.has(advertencia.clave))
        },
        detalles: {
            leidos: detalles.leidos,
            aceptados: detallesAceptados,
            rechazos: rechazosDetalles,
            advertencias: detalles.advertencias.filter((advertencia) => !idsDetallesOmitidos.has(advertencia.clave))
        }
    };
}

export function transformarTodo(origen: DatosOrigen, contexto: ContextoMigracion): MigracionTransformada {
    const Centro = transformarCentros(origen.centros);
    const centros = new Set(Centro.aceptados.map((centro) => centro.id));

    const Bodega = transformarBodegas(origen.bodegas, centros);
    const bodegasPrueba = idsTexto(origen.bodegas.filter((bodega) => texto(bodega.ID_Centro) === CENTRO_PRUEBA_ID).map((bodega) => bodega.ID_Bodega));

    const Unidad = transformarUnidades(origen.unidades);
    const Producto = transformarProductos(origen.productos);
    const lineasProducto = new Map(Producto.aceptados.map((producto) => [producto.id, producto.linea]));
    const productos = new Set(lineasProducto.keys());

    const usuarios = transformarUsuarios(origen.usuarios, {
        centros,
        bodegas: Bodega.aceptados,
        ordenesPorUsuario: contarOrdenesPorUsuario([...origen.entradas.map((e) => e.ID_User), ...origen.salidas.map((s) => s.ID_User)])
    });
    const contextoOrdenes = { bodegas: Bodega.aceptados, bodegasPrueba, resolverUsuario: crearResolverUsuario(usuarios) };

    const OrdenEntradaCruda = transformarEntradas(origen.entradas, contextoOrdenes);
    const OrdenSalidaCruda = transformarSalidas(origen.salidas, contextoOrdenes);

    // R5: índice de caducidad desde filas de origen para recuperar fechas nulas o < 2000 antes de transformar detalles y stock.
    const bodegaDeEntrada = mapaBodegaPorOrden(origen.entradas, (orden) => orden.ID_OrdenEntrada, (orden) => orden.ID_Bodega);
    const bodegaDeSalida = mapaBodegaPorOrden(origen.salidas, (orden) => orden.ID_OrdenSalida, (orden) => orden.ID_Bodega);
    const indiceCaducidad = construirIndiceCaducidad(origen.stock, origen.entradaDetalles, bodegaDeEntrada);

    const entradaDetallesConCaducidad = aplicarCaducidad(
        "OrdenEntradaDetalle",
        origen.entradaDetalles,
        (fila) => fila.ID_Entrada,
        (fila) => {
            const ordenId = texto(fila.ID_OrdenEntrada);
            return ordenId === null ? null : (bodegaDeEntrada.get(ordenId) ?? null);
        },
        indiceCaducidad
    );
    const salidaDetallesConCaducidad = aplicarCaducidad(
        "OrdenSalidaDetalle",
        origen.salidaDetalles,
        (fila) => fila.ID_Detalle,
        (fila) => {
            const ordenId = texto(fila.ID_OrdenSalida);
            return ordenId === null ? null : (bodegaDeSalida.get(ordenId) ?? null);
        },
        indiceCaducidad
    );
    const stockConCaducidad = aplicarCaducidad(
        "Stock",
        origen.stock,
        (fila) => fila.ID_Stock,
        (fila) => texto(fila.ID_Bodega),
        indiceCaducidad
    );

    const OrdenEntradaDetalle = transformarDetallesEntrada(entradaDetallesConCaducidad.filas, {
        ordenesAceptadas: new Set(OrdenEntradaCruda.aceptados.map((orden) => orden.id)),
        ordenesOrigen: idsTexto(origen.entradas.map((orden) => orden.ID_OrdenEntrada)),
        productos: lineasProducto
    });
    adjuntarAdvertenciasCaducidad(OrdenEntradaDetalle, entradaDetallesConCaducidad.advertencias);

    const OrdenSalidaDetalle = transformarDetallesSalida(salidaDetallesConCaducidad.filas, {
        ordenesAceptadas: new Set(OrdenSalidaCruda.aceptados.map((orden) => orden.id)),
        ordenesOrigen: idsTexto(origen.salidas.map((orden) => orden.ID_OrdenSalida)),
        productos
    });
    adjuntarAdvertenciasCaducidad(OrdenSalidaDetalle, salidaDetallesConCaducidad.advertencias);

    const OrdenEntradaConDetalle = rechazarOrdenesSinDetalle(
        "OrdenEntrada",
        OrdenEntradaCruda,
        new Set(OrdenEntradaDetalle.aceptados.map((detalle) => detalle.ordenEntradaId))
    );
    const OrdenSalidaConDetalle = rechazarOrdenesSinDetalle(
        "OrdenSalida",
        OrdenSalidaCruda,
        new Set(OrdenSalidaDetalle.aceptados.map((detalle) => detalle.ordenSalidaId))
    );

    const entradasLimitadas = aplicarLimiteOrdenes(
        "OrdenEntrada",
        "OrdenEntradaDetalle",
        OrdenEntradaConDetalle,
        OrdenEntradaDetalle,
        (detalle) => detalle.ordenEntradaId,
        contexto.limite
    );
    const salidasLimitadas = aplicarLimiteOrdenes(
        "OrdenSalida",
        "OrdenSalidaDetalle",
        OrdenSalidaConDetalle,
        OrdenSalidaDetalle,
        (detalle) => detalle.ordenSalidaId,
        contexto.limite
    );

    const Stock = transformarStock(stockConCaducidad.filas, {
        bodegas: Bodega.aceptados,
        bodegasPrueba,
        productos: lineasProducto,
        ahora: contexto.ahora
    });
    adjuntarAdvertenciasCaducidad(Stock, stockConCaducidad.advertencias);

    return {
        Centro,
        Bodega,
        Unidad,
        Producto,
        Usuario: usuarios.tabla,
        OrdenEntrada: entradasLimitadas.ordenes,
        OrdenEntradaDetalle: entradasLimitadas.detalles,
        OrdenSalida: salidasLimitadas.ordenes,
        OrdenSalidaDetalle: salidasLimitadas.detalles,
        Stock
    };
}
