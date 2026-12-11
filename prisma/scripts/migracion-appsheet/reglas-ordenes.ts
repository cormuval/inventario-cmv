// Reglas de órdenes de entrada y salida, y sus detalles (R4, R6, R7, R8, R11, R12).

// migracion
import {
    booleano,
    claveComparable,
    claveUnica,
    entero,
    fecha,
    limpiarCodigo,
    normalizarLoteCaducidad,
    normalizarTipoSalida,
    nuevaTabla,
    rechazo,
    recortar,
    texto
} from "./normalizar";
import type { ResolverUsuario } from "./reglas-usuarios";
import {
    CENTRO_PRUEBA_ID,
    TIPO_SALIDA_OTRA_BODEGA,
    TIPO_SALIDA_OTROS_CENTROS,
    type BodegaDestino,
    type OrdenEntradaDestino,
    type OrdenEntradaDetalleDestino,
    type OrdenEntradaDetalleOrigen,
    type OrdenEntradaOrigen,
    type OrdenSalidaDestino,
    type OrdenSalidaDetalleDestino,
    type OrdenSalidaDetalleOrigen,
    type OrdenSalidaOrigen,
    type Rechazo,
    type Tabla,
    type TablaTransformada,
    type Valor
} from "./tipos";

export type BodegaOrden = Pick<BodegaDestino, "id" | "nombre" | "centroId">;

export interface ContextoOrdenes {
    // solo bodegas migradas
    bodegas: readonly BodegaOrden[];
    bodegasPrueba: Set<string>;
    resolverUsuario: ResolverUsuario;
}

export interface ContextoDetalles {
    ordenesAceptadas: Set<string>;
    ordenesOrigen: Set<string>;
    productos: Set<number>;
}

export interface ContextoDetallesEntrada {
    ordenesAceptadas: Set<string>;
    ordenesOrigen: Set<string>;
    // productoId -> linea, solo productos migrados
    productos: Map<number, string>;
}

interface IndiceBodegasOrden {
    porId: Map<string, BodegaOrden>;
    porCentroYNombre: Map<string, Map<string, string>>;
}

function indexarBodegas(bodegas: readonly BodegaOrden[]): IndiceBodegasOrden {
    const porId = new Map<string, BodegaOrden>();
    const porCentroYNombre = new Map<string, Map<string, string>>();
    for (const bodega of bodegas) {
        porId.set(bodega.id, bodega);
        let porNombre = porCentroYNombre.get(bodega.centroId);
        if (porNombre === undefined) {
            porNombre = new Map<string, string>();
            porCentroYNombre.set(bodega.centroId, porNombre);
        }
        const clave = claveComparable(bodega.nombre.trim());
        if (!porNombre.has(clave)) porNombre.set(clave, bodega.id);
    }
    return { porId, porCentroYNombre };
}

type BodegaValidada = { ok: true; bodegaId: string; centroBodega: string } | { ok: false; rechazo: Rechazo };

function validarBodega(
    tabla: Tabla,
    clave: string,
    valor: Valor,
    indice: IndiceBodegasOrden,
    bodegasPrueba: Set<string>
): BodegaValidada {
    const bodegaId = texto(valor);
    const bodega = bodegaId === null ? undefined : indice.porId.get(bodegaId);
    if (bodegaId !== null && bodega !== undefined) return { ok: true, bodegaId, centroBodega: bodega.centroId };
    if (bodegaId !== null && bodegasPrueba.has(bodegaId)) {
        return { ok: false, rechazo: rechazo(tabla, clave, "centro_prueba", `Bodega ${bodegaId} del centro de prueba`) };
    }
    return { ok: false, rechazo: rechazo(tabla, clave, "bodega_inexistente", `Bodega ${bodegaId ?? "vacía"} no migrada`) };
}

function buscarBodegaDestino(indice: IndiceBodegasOrden, centroId: string | null, destino: string): string | null {
    if (centroId === null) return null;
    return indice.porCentroYNombre.get(centroId)?.get(claveComparable(destino.trim())) ?? null;
}

export function transformarEntradas(filas: OrdenEntradaOrigen[], contexto: ContextoOrdenes): TablaTransformada<OrdenEntradaDestino> {
    const resultado = nuevaTabla<OrdenEntradaDestino>(filas.length);
    const vistos = new Set<string>();
    const indice = indexarBodegas(contexto.bodegas);
    for (const fila of filas) {
        const id = claveUnica("OrdenEntrada", fila.ID_OrdenEntrada, vistos, resultado);
        if (id === null) continue;
        const bodega = validarBodega("OrdenEntrada", id, fila.ID_Bodega, indice, contexto.bodegasPrueba);
        if (!bodega.ok) {
            resultado.rechazos.push(bodega.rechazo);
            continue;
        }
        if (texto(fila.ID_Centro) !== bodega.centroBodega) {
            resultado.rechazos.push(rechazo("OrdenEntrada", id, "centro_no_coincide", `Centro ${texto(fila.ID_Centro) ?? "vacío"} distinto al de la bodega`));
            continue;
        }
        const fechaOrden = fecha(fila.Fecha);
        const origen = texto(fila.Origen);
        if (fechaOrden === null || origen === null) {
            resultado.rechazos.push(rechazo("OrdenEntrada", id, "campo_requerido", "Fecha u origen vacío"));
            continue;
        }
        const usuarioId = contexto.resolverUsuario(fila.ID_User);
        if (usuarioId === null) {
            resultado.rechazos.push(rechazo("OrdenEntrada", id, "usuario_inexistente", `Usuario ${texto(fila.ID_User) ?? "vacío"} no migrado`));
            continue;
        }
        const guiaDespacho = texto(fila.GuiaDespacho);
        const codigoRecepcion = limpiarCodigo(fila.Codigo_Recepcion);
        resultado.aceptados.push({
            id,
            fecha: fechaOrden,
            usuarioId,
            origen: recortar(origen),
            guiaDespacho: guiaDespacho === null ? null : recortar(guiaDespacho),
            centroId: bodega.centroBodega,
            bodegaId: bodega.bodegaId,
            codigoRecepcion: codigoRecepcion === null ? null : recortar(codigoRecepcion)
        });
    }
    return resultado;
}

export function transformarSalidas(filas: OrdenSalidaOrigen[], contexto: ContextoOrdenes): TablaTransformada<OrdenSalidaDestino> {
    const resultado = nuevaTabla<OrdenSalidaDestino>(filas.length);
    const vistos = new Set<string>();
    const indice = indexarBodegas(contexto.bodegas);
    for (const fila of filas) {
        const id = claveUnica("OrdenSalida", fila.ID_OrdenSalida, vistos, resultado);
        if (id === null) continue;
        const bodega = validarBodega("OrdenSalida", id, fila.ID_Bodega, indice, contexto.bodegasPrueba);
        if (!bodega.ok) {
            resultado.rechazos.push(bodega.rechazo);
            continue;
        }
        const fechaOrden = fecha(fila.Fecha);
        const tipoSalidaCrudo = texto(fila.Tipo_Salida);
        const destino = texto(fila.Destino);
        if (fechaOrden === null || tipoSalidaCrudo === null || destino === null) {
            resultado.rechazos.push(rechazo("OrdenSalida", id, "campo_requerido", "Fecha, tipo de salida o destino vacío"));
            continue;
        }
        const tipoSalida = normalizarTipoSalida(tipoSalidaCrudo);
        const centroFila = texto(fila.ID_Centro);
        let centroDestinoId: string | null = null;
        let bodegaDestinoId: string | null = null;
        let estadoPrestamo: "RECEPCIONADO" | null = null;

        if (claveComparable(tipoSalida) === claveComparable(TIPO_SALIDA_OTROS_CENTROS)) {
            // AppSheet guarda en ID_Centro el centro de destino de las salidas "A Otros Centros".
            if (centroFila === CENTRO_PRUEBA_ID) {
                resultado.rechazos.push(rechazo("OrdenSalida", id, "centro_prueba", `Centro destino ${centroFila} de prueba`));
                continue;
            }
            const encontrada = buscarBodegaDestino(indice, centroFila, destino);
            if (centroFila === null || encontrada === null) {
                resultado.rechazos.push(
                    rechazo("OrdenSalida", id, "bodega_destino_inexistente", `Bodega destino "${destino}" no encontrada en centro ${centroFila ?? "vacío"}`)
                );
                continue;
            }
            centroDestinoId = centroFila;
            bodegaDestinoId = encontrada;
            estadoPrestamo = "RECEPCIONADO";
        } else {
            if (centroFila !== bodega.centroBodega) {
                resultado.rechazos.push(rechazo("OrdenSalida", id, "centro_no_coincide", `Centro ${centroFila ?? "vacío"} distinto al de la bodega`));
                continue;
            }
            if (tipoSalida === TIPO_SALIDA_OTRA_BODEGA) {
                const encontrada = buscarBodegaDestino(indice, bodega.centroBodega, destino);
                if (encontrada === null) {
                    resultado.rechazos.push(
                        rechazo("OrdenSalida", id, "bodega_destino_inexistente", `Bodega destino "${destino}" no encontrada en centro ${bodega.centroBodega}`)
                    );
                    continue;
                }
                centroDestinoId = bodega.centroBodega;
                bodegaDestinoId = encontrada;
            }
        }

        const usuarioId = contexto.resolverUsuario(fila.ID_User);
        if (usuarioId === null) {
            resultado.rechazos.push(rechazo("OrdenSalida", id, "usuario_inexistente", `Usuario ${texto(fila.ID_User) ?? "vacío"} no migrado`));
            continue;
        }
        const codigoSalida = limpiarCodigo(fila.Codigo_Salida);
        const correoDestino = texto(fila.Correo_Destino);
        resultado.aceptados.push({
            id,
            fecha: fechaOrden,
            usuarioId,
            bodegaId: bodega.bodegaId,
            bodegaDestinoId,
            tipoSalida: recortar(tipoSalida),
            centroId: bodega.centroBodega,
            centroDestinoId,
            destino: recortar(destino),
            codigoSalida: codigoSalida === null ? null : recortar(codigoSalida),
            enviarCorreo: booleano(fila.Enviar_Correo),
            correoDestino: correoDestino === null ? null : recortar(correoDestino),
            fechaEnvioCorreo: null,
            estadoPrestamo,
            codigoRecepcion: null
        });
    }
    return resultado;
}

interface DetalleValidado {
    ordenId: string;
    productoId: number;
    cantidad: number;
}

interface ContextoDetalleBase {
    ordenesAceptadas: Set<string>;
    ordenesOrigen: Set<string>;
    productos: { has(id: number): boolean };
}

function validarDetalle(
    tabla: Tabla,
    clave: string,
    orden: Valor,
    producto: Valor,
    cantidad: Valor,
    contexto: ContextoDetalleBase
): DetalleValidado | Rechazo {
    const ordenId = texto(orden);
    if (ordenId === null || !contexto.ordenesAceptadas.has(ordenId)) {
        return ordenId !== null && contexto.ordenesOrigen.has(ordenId)
            ? rechazo(tabla, clave, "orden_no_migrada", `Orden ${ordenId} rechazada`)
            : rechazo(tabla, clave, "orden_inexistente", `Orden ${ordenId ?? "vacía"} no existe en el origen`);
    }
    const productoId = entero(producto);
    if (productoId === null || !contexto.productos.has(productoId)) {
        return rechazo(tabla, clave, "producto_inexistente", `Producto ${productoId ?? "vacío"} no migrado`);
    }
    const unidades = entero(cantidad);
    if (unidades === null || unidades <= 0) {
        return rechazo(tabla, clave, "cantidad_invalida", `Cantidad ${unidades ?? "vacía"}`);
    }
    return { ordenId, productoId, cantidad: unidades };
}

function esRechazo(valor: DetalleValidado | Rechazo): valor is Rechazo {
    return "regla" in valor;
}

export function transformarDetallesEntrada(
    filas: OrdenEntradaDetalleOrigen[],
    contexto: ContextoDetallesEntrada
): TablaTransformada<OrdenEntradaDetalleDestino> {
    const resultado = nuevaTabla<OrdenEntradaDetalleDestino>(filas.length);
    const vistos = new Set<string>();
    for (const fila of filas) {
        const id = claveUnica("OrdenEntradaDetalle", fila.ID_Entrada, vistos, resultado);
        if (id === null) continue;
        const detalle = validarDetalle("OrdenEntradaDetalle", id, fila.ID_OrdenEntrada, fila.ID_Product, fila.Cantidad, contexto);
        if (esRechazo(detalle)) {
            resultado.rechazos.push(detalle);
            continue;
        }
        // R11: la categoría del detalle de entrada toma la línea del producto.
        const lineaProducto = contexto.productos.get(detalle.productoId);
        if (lineaProducto === undefined) {
            resultado.rechazos.push(rechazo("OrdenEntradaDetalle", id, "producto_inexistente", `Producto ${detalle.productoId} no migrado`));
            continue;
        }
        const loteCaducidad = normalizarLoteCaducidad("OrdenEntradaDetalle", id, fila.Lote, fila.Fecha_Caducidad);
        resultado.aceptados.push({
            id,
            productoId: detalle.productoId,
            categoria: recortar(lineaProducto),
            fechaCaducidad: loteCaducidad.fechaCaducidad,
            cantidad: detalle.cantidad,
            lote: loteCaducidad.lote,
            ordenEntradaId: detalle.ordenId
        });
        resultado.advertencias.push(...loteCaducidad.advertencias);
    }
    return resultado;
}

export function transformarDetallesSalida(
    filas: OrdenSalidaDetalleOrigen[],
    contexto: ContextoDetalles
): TablaTransformada<OrdenSalidaDetalleDestino> {
    const resultado = nuevaTabla<OrdenSalidaDetalleDestino>(filas.length);
    const vistos = new Set<string>();
    for (const fila of filas) {
        const id = claveUnica("OrdenSalidaDetalle", fila.ID_Detalle, vistos, resultado);
        if (id === null) continue;
        const detalle = validarDetalle("OrdenSalidaDetalle", id, fila.ID_OrdenSalida, fila.ID_Product, fila.Cantidad, contexto);
        if (esRechazo(detalle)) {
            resultado.rechazos.push(detalle);
            continue;
        }
        const loteCaducidad = normalizarLoteCaducidad("OrdenSalidaDetalle", id, fila.Lote, fila.Fecha_Caducidad);
        resultado.aceptados.push({
            id,
            productoId: detalle.productoId,
            cantidad: detalle.cantidad,
            ordenSalidaId: detalle.ordenId,
            lote: loteCaducidad.lote,
            fechaCaducidad: loteCaducidad.fechaCaducidad
        });
        resultado.advertencias.push(...loteCaducidad.advertencias);
    }
    return resultado;
}

// R11: rechaza cabeceras cuyas líneas de detalle no se aceptaron (o no existen).
export function rechazarOrdenesSinDetalle<T extends { id: string }>(
    tabla: Tabla,
    ordenes: TablaTransformada<T>,
    idsConDetalle: ReadonlySet<string>
): TablaTransformada<T> {
    const aceptados: T[] = [];
    const rechazos = [...ordenes.rechazos];
    for (const orden of ordenes.aceptados) {
        if (idsConDetalle.has(orden.id)) {
            aceptados.push(orden);
        } else {
            rechazos.push(rechazo(tabla, orden.id, "sin_detalle", "Orden sin detalles aceptados"));
        }
    }
    return {
        leidos: ordenes.leidos,
        aceptados,
        rechazos,
        advertencias: ordenes.advertencias
    };
}
