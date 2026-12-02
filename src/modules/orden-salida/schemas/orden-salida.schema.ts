import { z } from "zod";

// constants
import { TIPOS_SALIDA } from "@/modules/orden-salida/constants/destinos";

// utils
import { esLoteCaducado, esLoteCaducidadProximaSieteDias } from "@/modules/stock/utils/movimientos";
import { obtenerFechaCalendarioChile, validarFechaCalendarioSalida } from "@/shared/utils/fechas";

const fechaSalidaSchema = z.union([z.string().trim(), z.date()])
    .refine(
        (fecha) => validarEntradaFechaSalida(fecha),
        { message: "La fecha debe estar entre hoy y los ultimos 7 dias." }
    )
    .transform((fecha) => convertirEntradaFechaSalida(fecha));

function validarEntradaFechaSalida(fecha: string | Date): boolean {
    const fechaCalendario = normalizarFechaCalendarioSalida(fecha);
    return fechaCalendario !== null && validarFechaCalendarioSalida(fechaCalendario);
}

function convertirEntradaFechaSalida(fecha: string | Date): Date {
    const fechaCalendario = normalizarFechaCalendarioSalida(fecha);
    return new Date(`${fechaCalendario}T00:00:00.000Z`);
}

function normalizarFechaCalendarioSalida(fecha: string | Date): string | null {
    if (typeof fecha === "string" && /^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
        return fecha;
    }
    if (typeof fecha === "string" && !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(fecha)) {
        return null;
    }

    const instante = fecha instanceof Date ? fecha : new Date(fecha);
    return Number.isNaN(instante.getTime()) ? null : obtenerFechaCalendarioChile(instante);
}

export const ordenSalidaDetalleSchema = z.object({
    productoId: z.coerce.number().int().positive(),
    cantidad: z.coerce.number().int().positive("La cantidad debe ser positiva."),
    lote: z.string().trim().min(3, "El lote debe tener al menos 3 caracteres."),
    fechaCaducidad: z.coerce.date()
});

export const crearOrdenSalidaSchema = z.object({
    fecha: fechaSalidaSchema,
    bodegaId: z.string().min(1),
    bodegaDestinoId: z.string().optional(),
    centroId: z.string().min(1),
    centroDestinoId: z.string().optional(),
    tipoSalida: z.enum(TIPOS_SALIDA),
    destino: z.string().min(1),
    codigoSalida: z.string().optional(),
    correoDestino: z.string().email().optional().or(z.literal("")),
    advertenciaCaducidadAceptada: z.coerce.boolean().optional().default(false),
    detalles: z.array(ordenSalidaDetalleSchema).min(1, "Debe ingresar al menos un detalle.")
}).superRefine((data, ctx) => {
    const esMerma = data.tipoSalida.trim().toLowerCase() === "merma";
    const esTraspaso = data.tipoSalida.trim().toLowerCase() === "a otra bodega";
    const esAOtroCentro = data.tipoSalida.trim().toLowerCase() === "a otros centros";

    if (esTraspaso) {
        if (!data.bodegaDestinoId || data.bodegaDestinoId.trim() === "") {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: "Debe seleccionar la bodega destino para el traspaso.",
                path: ["bodegaDestinoId"]
            });
        } else if (data.bodegaDestinoId === data.bodegaId) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: "La bodega destino no puede ser la misma bodega de origen.",
                path: ["bodegaDestinoId"]
            });
        }
    }

    if (esAOtroCentro) {
        if (!data.centroDestinoId || data.centroDestinoId.trim() === "") {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: "Debe seleccionar el centro de destino para el traspaso.",
                path: ["centroDestinoId"]
            });
        } else if (data.centroDestinoId === data.centroId) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: "El centro destino no puede ser el mismo centro de origen.",
                path: ["centroDestinoId"]
            });
        }

        if (!data.bodegaDestinoId || data.bodegaDestinoId.trim() === "") {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: "Debe seleccionar la bodega destino del centro receptor.",
                path: ["bodegaDestinoId"]
            });
        }

        // Advertencia consultiva sanitaria de 1 semana
        const tieneLoteProximo = data.detalles.some((d) => esLoteCaducidadProximaSieteDias(d.fechaCaducidad));
        if (tieneLoteProximo && !data.advertenciaCaducidadAceptada) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: "Uno o más lotes vencerán dentro del plazo de 1 semana. Requiere confirmación de advertencia sanitaria para uso urgente.",
                path: ["advertenciaCaducidadAceptada"]
            });
        }
    }

    if (!esMerma) {
        data.detalles.forEach((detalle, index) => {
            if (esLoteCaducado(detalle.fechaCaducidad)) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    message: `El lote "${detalle.lote}" se encuentra caducado. Solo puede ser retirado mediante el tipo de salida "Merma".`,
                    path: ["detalles", index, "fechaCaducidad"]
                });
            }
        });
    }
});

export type CrearOrdenSalidaInput = z.infer<typeof crearOrdenSalidaSchema>;
export type OrdenSalidaDetalleInput = z.infer<typeof ordenSalidaDetalleSchema>;

export const reenvioComprobanteSchema = z.object({
    ordenId: z.string().min(1),
    correo: z.string().trim().email("Ingrese un correo válido.")
});
