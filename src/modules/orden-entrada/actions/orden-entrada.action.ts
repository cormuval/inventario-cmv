"use server";

import { revalidatePath } from "next/cache";
import type { TipoBodega } from "@prisma/client";

// lib
import { requireSessionUser, puedeOperarEntrada } from "@/shared/lib/auth";
import { obtenerAlcanceInventario, validarCentroBodegaEnAlcance } from "@/shared/lib/inventario-alcance";
import { AuditLogger } from "@/shared/lib/logger";
import { prisma } from "@/shared/lib/prisma";
import {
    bloquearYValidarAcreditaciones,
    validarCentrosBodegasBloqueadas
} from "@/shared/lib/compatibilidad-stock-transaccional";

// schemas
import { crearOrdenEntradaSchema, ordenEntradaDetalleFormSchema } from "@/modules/orden-entrada/schemas/orden-entrada.schema";

// utils
import {
    aplicarEntradaStock,
    crearOrdenEntradaTransaccional,
    revertirEntradaStock
} from "@/modules/orden-entrada/utils/orden-entrada-transaccional";
import { esProductoCompatibleConBodega, obtenerMensajeIncompatibilidad } from "@/shared/utils/compatibilidad-bodega-producto";

// types
import type { ActionState } from "@/shared/types/action-state";

interface DetalleEntradaForm {
    productoId: number;
    fechaCaducidad: Date;
    cantidad: number;
    lote: string;
}



export async function crearOrdenEntrada(prevState: ActionState, formData: FormData): Promise<ActionState> {
    try {
        const user = await requireSessionUser();
        if (!puedeOperarEntrada(user.rol)) {
            return { ok: false, message: "No tienes permiso para registrar entradas." };
        }

        const parsed = crearOrdenEntradaSchema.parse({
            fecha: formData.get("fecha"),
            origen: formData.get("origen"),
            guiaDespacho: formData.get("guiaDespacho")?.toString() || undefined,
            centroId: formData.get("centroId"),
            bodegaId: formData.get("bodegaId"),
            codigoRecepcion: formData.get("codigoRecepcion")?.toString() || undefined,
            detalles: leerDetallesEntrada(formData)
        });
        await validarCentroBodegaEnAlcance(parsed.centroId, parsed.bodegaId);
        const bodega = await obtenerBodegaActiva(parsed.bodegaId);
        if (!bodega) {
            return { ok: false, message: "La bodega seleccionada no existe o esta inactiva." };
        }
        const categoriasPorProducto = await obtenerCategoriasProductos(parsed.detalles.map((detalle) => detalle.productoId));
        const errorCompatibilidad = validarProductosParaBodega(bodega.tipo, parsed.detalles, categoriasPorProducto);
        if (errorCompatibilidad) {
            return { ok: false, message: errorCompatibilidad };
        }

        const orden = await prisma.$transaction((tx) => crearOrdenEntradaTransaccional(tx, {
            fecha: parsed.fecha,
            usuarioId: user.id,
            origen: parsed.origen,
            guiaDespacho: parsed.guiaDespacho ?? null,
            centroId: parsed.centroId,
            bodegaId: parsed.bodegaId,
            codigoRecepcion: parsed.codigoRecepcion ?? null,
            detalles: parsed.detalles
        }));

        await AuditLogger.log({
            usuarioId: user.id,
            centroId: parsed.centroId,
            bodegaId: parsed.bodegaId,
            accion: "crear",
            entidad: "OrdenEntrada",
            entidadId: orden.id,
            detalle: { detalles: parsed.detalles.length }
        });

        revalidatePath("/");
        revalidatePath("/stock");
        revalidatePath("/entradas/registros");
        return { ok: true, message: "Orden de entrada registrada." };
    } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : "No se pudo registrar la entrada." };
    }
}

export async function actualizarDetalleEntrada(detalleId: string, formData: FormData): Promise<ActionState> {
    try {
        const user = await requireSessionUser();
        if (!puedeOperarEntrada(user.rol)) {
            return { ok: false, message: "No tienes permiso para editar entradas." };
        }

        const parsed = ordenEntradaDetalleFormSchema.parse({
            productoId: formData.get("productoId"),
            fechaCaducidad: formData.get("fechaCaducidad"),
            cantidad: formData.get("cantidad"),
            lote: formData.get("lote")
        });
        const previo = await prisma.ordenEntradaDetalle.findUniqueOrThrow({
            where: { id: detalleId },
            include: { ordenEntrada: true }
        });
        await validarCentroBodegaEnAlcance(previo.ordenEntrada.centroId, previo.ordenEntrada.bodegaId);
        const bodega = await obtenerBodegaActiva(previo.ordenEntrada.bodegaId);
        if (!bodega) {
            return { ok: false, message: "La bodega seleccionada no existe o esta inactiva." };
        }

        const categoriasPorProducto = await obtenerCategoriasProductos([parsed.productoId]);
        const categoria = categoriasPorProducto.get(parsed.productoId);
        if (!categoria) {
            return { ok: false, message: "El producto seleccionado no existe o esta inactivo." };
        }
        if (!esProductoCompatibleConBodega(bodega.tipo, categoria)) {
            return { ok: false, message: obtenerMensajeIncompatibilidad(bodega.tipo) };
        }

        await prisma.$transaction(async (tx) => {
            const productosBloqueados = await bloquearYValidarAcreditaciones(tx, [{
                bodegaId: previo.ordenEntrada.bodegaId,
                productoIds: [parsed.productoId]
            }], {
                validarBodegasBloqueadas: (bodegas) => validarCentrosBodegasBloqueadas(bodegas, {
                    [previo.ordenEntrada.bodegaId]: previo.ordenEntrada.centroId
                })
            });
            const productoBloqueado = productosBloqueados.get(parsed.productoId);
            if (!productoBloqueado) {
                throw new Error("El producto seleccionado no existe o esta inactivo.");
            }
            await revertirEntradaStock(tx, {
                productoId: previo.productoId,
                bodegaId: previo.ordenEntrada.bodegaId,
                cantidad: previo.cantidad,
                lote: previo.lote,
                fechaCaducidad: previo.fechaCaducidad
            });
            await tx.ordenEntradaDetalle.update({
                where: { id: detalleId },
                data: { ...parsed, categoria: productoBloqueado.linea }
            });
            await aplicarEntradaStock(tx, {
                productoId: parsed.productoId,
                bodegaId: previo.ordenEntrada.bodegaId,
                cantidad: parsed.cantidad,
                lote: parsed.lote,
                fechaCaducidad: parsed.fechaCaducidad
            });
        });

        await AuditLogger.log({
            usuarioId: user.id,
            centroId: previo.ordenEntrada.centroId,
            bodegaId: previo.ordenEntrada.bodegaId,
            accion: "actualizar",
            entidad: "OrdenEntradaDetalle",
            entidadId: detalleId
        });
        revalidatePath("/stock");
        revalidatePath("/entradas/registros");
        return { ok: true, message: "Detalle de entrada actualizado." };
    } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : "No se pudo actualizar el detalle." };
    }
}

export async function eliminarDetalleEntrada(detalleId: string): Promise<ActionState> {
    try {
        const user = await requireSessionUser();
        if (!puedeOperarEntrada(user.rol)) {
            return { ok: false, message: "No tienes permiso para eliminar entradas." };
        }

        const detalle = await prisma.ordenEntradaDetalle.findUniqueOrThrow({
            where: { id: detalleId },
            include: { ordenEntrada: true }
        });
        await validarCentroBodegaEnAlcance(detalle.ordenEntrada.centroId, detalle.ordenEntrada.bodegaId);

        await prisma.$transaction(async (tx) => {
            await bloquearYValidarAcreditaciones(tx, [{
                bodegaId: detalle.ordenEntrada.bodegaId,
                productoIds: []
            }], {
                validarBodegasBloqueadas: (bodegas) => validarCentrosBodegasBloqueadas(bodegas, {
                    [detalle.ordenEntrada.bodegaId]: detalle.ordenEntrada.centroId
                })
            });
            await revertirEntradaStock(tx, {
                productoId: detalle.productoId,
                bodegaId: detalle.ordenEntrada.bodegaId,
                cantidad: detalle.cantidad,
                lote: detalle.lote,
                fechaCaducidad: detalle.fechaCaducidad
            });
            await tx.ordenEntradaDetalle.delete({ where: { id: detalleId } });
        });

        await AuditLogger.log({
            usuarioId: user.id,
            centroId: detalle.ordenEntrada.centroId,
            bodegaId: detalle.ordenEntrada.bodegaId,
            accion: "eliminar",
            entidad: "OrdenEntradaDetalle",
            entidadId: detalleId
        });
        revalidatePath("/stock");
        revalidatePath("/entradas/registros");
        return { ok: true, message: "Detalle de entrada eliminado." };
    } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : "No se pudo eliminar el detalle." };
    }
}

function leerDetallesEntrada(formData: FormData): DetalleEntradaForm[] {
    const productos = formData.getAll("productoId");
    const cantidades = formData.getAll("cantidad");
    const lotes = formData.getAll("lote");
    const caducidades = formData.getAll("fechaCaducidad");

    return productos.map((productoId, index) => ({
        productoId: Number(productoId),
        fechaCaducidad: new Date(caducidades[index]?.toString() ?? ""),
        cantidad: Number(cantidades[index]),
        lote: lotes[index]?.toString() ?? ""
    }));
}

async function obtenerCategoriasProductos(productoIds: number[]): Promise<Map<number, string>> {
    const productos = await prisma.producto.findMany({
        where: {
            id: { in: [...new Set(productoIds)] },
            estado: true
        },
        select: {
            id: true,
            linea: true
        }
    });

    return new Map(productos.map((producto) => [producto.id, producto.linea]));
}
async function obtenerBodegaActiva(bodegaId: string): Promise<{ tipo: TipoBodega } | null> {
    const bodega = await prisma.bodega.findUnique({
        where: { id: bodegaId },
        select: {
            tipo: true,
            estado: true
        }
    });

    if (!bodega?.estado) {
        return null;
    }

    return { tipo: bodega.tipo };
}

function validarProductosParaBodega(
    tipoBodega: TipoBodega,
    detalles: DetalleEntradaForm[],
    categoriasPorProducto: Map<number, string>
): string | null {
    for (const detalle of detalles) {
        const categoria = categoriasPorProducto.get(detalle.productoId);
        if (!categoria) {
            return "Uno de los productos seleccionados no existe o esta inactivo.";
        }
        if (!esProductoCompatibleConBodega(tipoBodega, categoria)) {
            return obtenerMensajeIncompatibilidad(tipoBodega);
        }
    }

    return null;
}
