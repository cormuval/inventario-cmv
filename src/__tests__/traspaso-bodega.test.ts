import { beforeEach, describe, expect, it, vi } from "vitest";

// lib
import * as authLib from "@/shared/lib/auth";
import { bloquearYValidarAcreditaciones } from "@/shared/lib/compatibilidad-stock-transaccional";
import { prisma } from "@/shared/lib/prisma";

// actions
import {
    crearOrdenSalida,
    actualizarDetalleSalida,
    eliminarDetalleSalida
} from "@/modules/orden-salida/actions/orden-salida.action";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/auth", () => ({ auth: vi.fn() }));

vi.mock("@/shared/lib/auth", async (importOriginal) => {
    const original = await importOriginal<typeof import("@/shared/lib/auth")>();
    return {
        ...original,
        requireSessionUser: vi.fn()
    };
});

vi.mock("@/shared/lib/logger", () => ({ AuditLogger: { log: vi.fn() } }));

vi.mock("@/shared/lib/compatibilidad-stock-transaccional", async (importOriginal) => ({
    ...await importOriginal<typeof import("@/shared/lib/compatibilidad-stock-transaccional")>(),
    bloquearYValidarAcreditaciones: vi.fn()
}));

vi.mock("@/shared/lib/prisma", () => ({
    prisma: {
        $transaction: vi.fn(),
        centro: { findMany: vi.fn(), findFirst: vi.fn() },
        bodega: { findMany: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn() },
        encargadosBodega: { findMany: vi.fn() },
        ordenSalida: { findMany: vi.fn(), create: vi.fn() },
        ordenSalidaDetalle: { findMany: vi.fn(), create: vi.fn(), findUniqueOrThrow: vi.fn(), update: vi.fn(), delete: vi.fn() },
        producto: { findMany: vi.fn() },
        stock: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn(), upsert: vi.fn() }
    }
}));

const centroBaron = { id: "centro-1", nombre: "CESFAM Barón", estado: true };
const bodegaFarmacia = { id: "b1", nombre: "Bodega Farmacia", centroId: "centro-1", estado: true };
const bodegaVacunatorio = { id: "b2", nombre: "Bodega Vacunatorio", centroId: "centro-1", estado: true, tipo: "CLINICA" };

function sesionOperador(): void {
    vi.mocked(authLib.requireSessionUser).mockResolvedValue({
        id: "user-operador",
        nombre: "Operador",
        apPaterno: "Salida",
        email: "operador@cmvalparaiso.cl",
        rol: "R07",
        centroId: "centro-1",
        bodegaId: "b1"
    });
    vi.mocked(prisma.centro.findFirst).mockResolvedValue(centroBaron as never);
    vi.mocked(prisma.encargadosBodega.findMany).mockResolvedValue([]);
    vi.mocked(prisma.bodega.findFirst).mockResolvedValue(bodegaFarmacia as never);
}

function crearFormDataTraspaso(options: {
    centroId?: string;
    bodegaId?: string;
    bodegaDestinoId?: string;
    fechaCaducidad?: Date;
    cantidad?: number;
}): FormData {
    const formData = new FormData();
    formData.set("fecha", new Date().toISOString());
    formData.set("centroId", options.centroId ?? "centro-1");
    formData.set("bodegaId", options.bodegaId ?? "b1");
    formData.set("tipoSalida", "A otra bodega");
    formData.set("destino", "Bodega Vacunatorio");
    if (options.bodegaDestinoId !== undefined) {
        formData.set("bodegaDestinoId", options.bodegaDestinoId);
    }
    formData.append("productoId", "1");
    formData.append("cantidad", String(options.cantidad ?? 5));
    formData.append("lote", "LOTE-01");
    const caducidad = options.fechaCaducidad ?? new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
    formData.append("fechaCaducidad", caducidad.toISOString());
    return formData;
}

describe("traspaso a otra bodega en el mismo centro", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(prisma.producto.findMany).mockResolvedValue([{ id: 1, linea: "CLINICO" }] as never);
        vi.mocked(bloquearYValidarAcreditaciones).mockResolvedValue(new Map());
    });

    it("rechaza todos los detalles si un producto es incompatible con la bodega destino", async () => {
        sesionOperador();
        vi.mocked(prisma.bodega.findUnique).mockResolvedValue(bodegaVacunatorio as never);
        vi.mocked(prisma.producto.findMany).mockResolvedValue([{ id: 1, linea: "ASEO" }] as never);

        const resultado = await crearOrdenSalida(
            { ok: false, message: "" },
            crearFormDataTraspaso({ bodegaDestinoId: "b2" })
        );

        expect(resultado.ok).toBe(false);
        expect(resultado.message).toContain("solo pueden ingresarse en bodegas de aseo");
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("revalida la compatibilidad dentro de la transacción antes de crear la orden", async () => {
        sesionOperador();
        vi.mocked(prisma.bodega.findUnique).mockResolvedValue(bodegaVacunatorio as never);
        vi.mocked(bloquearYValidarAcreditaciones).mockRejectedValue(
            new Error("Los productos de aseo solo pueden ingresarse en bodegas de aseo.")
        );
        const tx = {
            bodega: { findUnique: vi.fn().mockResolvedValue({ tipo: "CLINICA" }) },
            producto: { findMany: vi.fn().mockResolvedValue([{ linea: "ASEO" }]) },
            ordenSalida: { create: vi.fn() },
            stock: { findUnique: vi.fn(), update: vi.fn(), upsert: vi.fn() },
            ordenSalidaDetalle: { create: vi.fn() }
        };
        vi.mocked(prisma.$transaction).mockImplementation((async (fn: (client: unknown) => Promise<unknown>) => fn(tx)) as never);

        const resultado = await crearOrdenSalida(
            { ok: false, message: "" },
            crearFormDataTraspaso({ bodegaDestinoId: "b2" })
        );

        expect(resultado.ok).toBe(false);
        expect(resultado.message).toContain("solo pueden ingresarse en bodegas de aseo");
        expect(bloquearYValidarAcreditaciones).toHaveBeenCalledWith(tx, [
            { bodegaId: "b1", productoIds: [] },
            { bodegaId: "b2", productoIds: [1] }
        ], expect.objectContaining({ validarBodegasBloqueadas: expect.any(Function) }));
        expect(tx.ordenSalida.create).not.toHaveBeenCalled();
    });

    it("rechaza si origen o destino dejan de pertenecer al centro antes del lock", async () => {
        sesionOperador();
        vi.mocked(prisma.bodega.findUnique).mockResolvedValue(bodegaVacunatorio as never);
        const tx = {
            ordenSalida: { create: vi.fn() },
            ordenSalidaDetalle: { create: vi.fn() },
            stock: { findUnique: vi.fn(), update: vi.fn(), upsert: vi.fn() }
        };
        vi.mocked(prisma.$transaction).mockImplementation((async (fn: (client: unknown) => Promise<unknown>) => fn(tx)) as never);
        vi.mocked(bloquearYValidarAcreditaciones).mockImplementationOnce(async (_tx, _acreditaciones, opciones) => {
            opciones?.validarBodegasBloqueadas?.(new Map([
                ["b1", { centroId: "centro-1", tipo: "CLINICA", estado: true }],
                ["b2", { centroId: "centro-2", tipo: "CLINICA", estado: true }]
            ]));
            return new Map();
        });

        const resultado = await crearOrdenSalida(
            { ok: false, message: "" },
            crearFormDataTraspaso({ bodegaDestinoId: "b2" })
        );

        expect(resultado).toMatchObject({
            ok: false,
            message: "La bodega seleccionada ya no pertenece al centro esperado."
        });
        expect(tx.ordenSalida.create).not.toHaveBeenCalled();
        expect(tx.stock.update).not.toHaveBeenCalled();
        expect(tx.stock.upsert).not.toHaveBeenCalled();
    });

    it("rechaza íntegramente un traspaso mixto si la validación bloqueada detecta una línea incompatible", async () => {
        sesionOperador();
        vi.mocked(prisma.bodega.findUnique).mockResolvedValue(bodegaVacunatorio as never);
        vi.mocked(prisma.producto.findMany).mockResolvedValue([
            { id: 1, linea: "CLINICO" },
            { id: 2, linea: "CLINICO" }
        ] as never);
        vi.mocked(bloquearYValidarAcreditaciones).mockRejectedValue(
            new Error("Los productos de aseo solo pueden ingresarse en bodegas de aseo.")
        );
        const tx = {
            bodega: { findUnique: vi.fn().mockResolvedValue({ tipo: "CLINICA" }) },
            producto: { findMany: vi.fn().mockResolvedValue([{ linea: "CLINICO" }, { linea: "CLINICO" }]) },
            ordenSalida: { create: vi.fn().mockResolvedValue({ id: "orden-mixta" }) },
            ordenSalidaDetalle: { create: vi.fn() },
            stock: {
                findUnique: vi.fn().mockResolvedValue({
                    id: "stock-origen",
                    cantidadDisponible: 20,
                    fechaCaducidad: new Date("2028-12-31")
                }),
                update: vi.fn(),
                upsert: vi.fn()
            }
        };
        vi.mocked(prisma.$transaction).mockImplementation((async (fn: (client: unknown) => Promise<unknown>) => fn(tx)) as never);

        const formData = crearFormDataTraspaso({ bodegaDestinoId: "b2" });
        formData.append("productoId", "2");
        formData.append("cantidad", "3");
        formData.append("lote", "LOTE-02");
        formData.append("fechaCaducidad", "2028-12-31T00:00:00.000Z");

        const resultado = await crearOrdenSalida({ ok: false, message: "" }, formData);

        expect(resultado).toMatchObject({
            ok: false,
            message: "Los productos de aseo solo pueden ingresarse en bodegas de aseo."
        });
        expect(bloquearYValidarAcreditaciones).toHaveBeenCalledWith(tx, [
            { bodegaId: "b1", productoIds: [] },
            { bodegaId: "b2", productoIds: [1, 2] }
        ], expect.objectContaining({ validarBodegasBloqueadas: expect.any(Function) }));
        expect(tx.ordenSalida.create).not.toHaveBeenCalled();
        expect(tx.stock.update).not.toHaveBeenCalled();
        expect(tx.stock.upsert).not.toHaveBeenCalled();
    });

    it("declara ambas bodegas antes del primer write aunque sus IDs lleguen invertidos", async () => {
        sesionOperador();
        vi.mocked(prisma.bodega.findUnique).mockResolvedValue({
            id: "a-destino",
            nombre: "Bodega A",
            centroId: "centro-1",
            estado: true,
            tipo: "CLINICA"
        } as never);
        const tx = {
            bodega: { findUnique: vi.fn().mockResolvedValue({ tipo: "CLINICA" }) },
            producto: { findMany: vi.fn().mockResolvedValue([{ linea: "CLINICO" }]) },
            ordenSalida: { create: vi.fn().mockResolvedValue({ id: "orden-bilateral" }) },
            ordenSalidaDetalle: { create: vi.fn() },
            stock: {
                findUnique: vi.fn().mockResolvedValue({
                    id: "stock-origen",
                    cantidadDisponible: 20,
                    fechaCaducidad: new Date("2028-12-31")
                }),
                update: vi.fn(),
                upsert: vi.fn()
            }
        };
        vi.mocked(prisma.$transaction).mockImplementation((async (fn: (client: unknown) => Promise<unknown>) => fn(tx)) as never);

        const resultado = await crearOrdenSalida(
            { ok: false, message: "" },
            crearFormDataTraspaso({ bodegaDestinoId: "a-destino" })
        );

        expect(resultado.ok).toBe(true);
        expect(bloquearYValidarAcreditaciones).toHaveBeenCalledWith(tx, [
            { bodegaId: "b1", productoIds: [] },
            { bodegaId: "a-destino", productoIds: [1] }
        ], expect.objectContaining({ validarBodegasBloqueadas: expect.any(Function) }));
        expect(vi.mocked(bloquearYValidarAcreditaciones).mock.invocationCallOrder[0]).toBeLessThan(
            tx.ordenSalida.create.mock.invocationCallOrder[0]
        );
        expect(vi.mocked(bloquearYValidarAcreditaciones).mock.invocationCallOrder[0]).toBeLessThan(
            tx.stock.update.mock.invocationCallOrder[0]
        );
    });

    it("ejecuta traspaso atómico descontando en origen e incrementando en destino", async () => {
        sesionOperador();
        vi.mocked(prisma.bodega.findUnique).mockResolvedValue(bodegaVacunatorio as never);

        const tx = {
            bodega: { findUnique: vi.fn().mockResolvedValue({ tipo: "CLINICA" }) },
            producto: { findMany: vi.fn().mockResolvedValue([{ linea: "CLINICO" }]) },
            ordenSalida: {
                create: vi.fn().mockResolvedValue({ id: "orden-traspaso-1" })
            },
            ordenSalidaDetalle: {
                create: vi.fn().mockResolvedValue({ id: "det-1" })
            },
            stock: {
                findUnique: vi.fn().mockResolvedValue({
                    id: "stock-origen-1",
                    productoId: 1,
                    bodegaId: "b1",
                    cantidadDisponible: 20,
                    lote: "LOTE-01",
                    fechaCaducidad: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
                }),
                update: vi.fn().mockResolvedValue({}),
                upsert: vi.fn().mockResolvedValue({})
            }
        };

        vi.mocked(prisma.$transaction).mockImplementation((async (fn: (client: unknown) => Promise<unknown>) => fn(tx)) as never);

        const formData = crearFormDataTraspaso({ bodegaDestinoId: "b2" });
        const resultado = await crearOrdenSalida({ ok: false, message: "" }, formData);

        expect(resultado.ok).toBe(true);
        expect(resultado.message).toBe("Orden de salida registrada.");
        expect(prisma.$transaction).toHaveBeenCalled();

        // Descuenta en bodega origen (b1)
        expect(tx.stock.update).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: "stock-origen-1" },
                data: expect.objectContaining({
                    cantidadDisponible: { decrement: 5 }
                })
            })
        );

        // Incrementa en bodega destino (b2)
        expect(tx.stock.upsert).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    stock_lote_unico: expect.objectContaining({
                        bodegaId: "b2",
                        productoId: 1,
                        lote: "LOTE-01"
                    })
                },
                update: expect.objectContaining({
                    cantidadDisponible: { increment: 5 }
                })
            })
        );

        // Verifica que se guarda bodegaDestinoId en data
        expect(tx.ordenSalida.create).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({
                    bodegaDestinoId: "b2",
                    destino: "Bodega Vacunatorio"
                })
            })
        );

        const { AuditLogger } = await import("@/shared/lib/logger");
        expect(AuditLogger.log).toHaveBeenCalledWith(
            expect.objectContaining({
                centroId: "centro-1",
                bodegaId: "b1",
                accion: "crear",
                entidad: "OrdenSalida"
            })
        );
    });

    it("rechaza si no se selecciona bodega destino", async () => {
        sesionOperador();

        const formData = crearFormDataTraspaso({});
        formData.delete("bodegaDestinoId");

        const resultado = await crearOrdenSalida({ ok: false, message: "" }, formData);

        expect(resultado.ok).toBe(false);
        expect(resultado.message).toContain("Debe seleccionar la bodega destino");
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("rechaza si la bodega destino es igual a la bodega origen", async () => {
        sesionOperador();

        const formData = crearFormDataTraspaso({ bodegaDestinoId: "b1" });
        const resultado = await crearOrdenSalida({ ok: false, message: "" }, formData);

        expect(resultado.ok).toBe(false);
        expect(resultado.message).toContain("no puede ser la misma bodega de origen");
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("rechaza si la bodega destino pertenece a otro centro", async () => {
        sesionOperador();
        vi.mocked(prisma.bodega.findUnique).mockResolvedValue({
            id: "b-otro-centro",
            nombre: "Bodega Esperanza",
            centroId: "centro-2",
            estado: true
        } as never);

        const formData = crearFormDataTraspaso({ bodegaDestinoId: "b-otro-centro" });
        const resultado = await crearOrdenSalida({ ok: false, message: "" }, formData);

        expect(resultado.ok).toBe(false);
        expect(resultado.message).toContain("no pertenece al mismo centro de salud");
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("bloquea el traspaso si el lote está caducado", async () => {
        sesionOperador();
        vi.mocked(prisma.bodega.findUnique).mockResolvedValue(bodegaVacunatorio as never);

        const loteVencido = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
        const tx = {
            bodega: { findUnique: vi.fn().mockResolvedValue({ tipo: "CLINICA" }) },
            producto: { findMany: vi.fn().mockResolvedValue([{ linea: "CLINICO" }]) },
            ordenSalida: { create: vi.fn().mockResolvedValue({ id: "orden-1" }) },
            stock: {
                findUnique: vi.fn().mockResolvedValue({
                    id: "stock-1",
                    productoId: 1,
                    bodegaId: "b1",
                    cantidadDisponible: 10,
                    lote: "LOTE-CAD",
                    fechaCaducidad: loteVencido
                })
            }
        };
        vi.mocked(prisma.$transaction).mockImplementation((async (fn: (client: unknown) => Promise<unknown>) => fn(tx)) as never);

        const formData = crearFormDataTraspaso({
            bodegaDestinoId: "b2",
            fechaCaducidad: loteVencido
        });

        const resultado = await crearOrdenSalida({ ok: false, message: "" }, formData);

        expect(resultado.ok).toBe(false);
        expect(resultado.message).toContain("se encuentra caducado");
    });

    it("rechaza el traspaso de un lote con cantidadDisponible: 0 (saldo 0)", async () => {
        sesionOperador();
        vi.mocked(prisma.bodega.findUnique).mockResolvedValue(bodegaVacunatorio as never);

        const tx = {
            bodega: { findUnique: vi.fn().mockResolvedValue({ tipo: "CLINICA" }) },
            producto: { findMany: vi.fn().mockResolvedValue([{ linea: "CLINICO" }]) },
            ordenSalida: { create: vi.fn().mockResolvedValue({ id: "orden-1" }) },
            stock: {
                findUnique: vi.fn().mockResolvedValue({
                    id: "stock-1",
                    productoId: 1,
                    bodegaId: "b1",
                    cantidadDisponible: 0,
                    lote: "LOTE-SIN-STOCK",
                    fechaCaducidad: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
                })
            }
        };
        vi.mocked(prisma.$transaction).mockImplementation((async (fn: (client: unknown) => Promise<unknown>) => fn(tx)) as never);

        const formData = crearFormDataTraspaso({ bodegaDestinoId: "b2" });
        const resultado = await crearOrdenSalida({ ok: false, message: "" }, formData);

        expect(resultado.ok).toBe(false);
        expect(resultado.message).toContain("saldo: 0");
    });

    it("elimina detalle de traspaso revirtiendo en origen y descontando en destino", async () => {
        sesionOperador();

        const detalleExistente = {
            id: "det-traspaso-1",
            productoId: 1,
            cantidad: 5,
            lote: "LOTE-01",
            fechaCaducidad: new Date(Date.now() + 300 * 24 * 60 * 60 * 1000),
            ordenSalida: {
                id: "ord-1",
                centroId: "centro-1",
                bodegaId: "b1",
                bodegaDestinoId: "b2",
                tipoSalida: "A otra bodega"
            }
        };

        vi.mocked(prisma.ordenSalidaDetalle.findUniqueOrThrow).mockResolvedValue(detalleExistente as never);

        const tx = {
            bodega: { findUnique: vi.fn().mockResolvedValue({ tipo: "CLINICA" }) },
            producto: { findMany: vi.fn().mockResolvedValue([{ linea: "CLINICO" }]) },
            stock: {
                upsert: vi.fn().mockResolvedValue({}),
                findUnique: vi.fn().mockResolvedValue({
                    id: "stock-destino-1",
                    cantidadDisponible: 10,
                    fechaCaducidad: detalleExistente.fechaCaducidad
                }),
                update: vi.fn().mockResolvedValue({})
            },
            ordenSalidaDetalle: {
                delete: vi.fn().mockResolvedValue({})
            }
        };

        vi.mocked(prisma.$transaction).mockImplementation((async (fn: (client: unknown) => Promise<unknown>) => fn(tx)) as never);

        const resultado = await eliminarDetalleSalida("det-traspaso-1");

        expect(resultado.ok).toBe(true);
        expect(resultado.message).toBe("Detalle de salida eliminado.");

        // Repone en origen (upsert +5)
        expect(tx.stock.upsert).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    stock_lote_unico: expect.objectContaining({
                        bodegaId: "b1",
                        productoId: 1
                    })
                },
                update: expect.objectContaining({
                    cantidadDisponible: { increment: 5 }
                })
            })
        );

        // Descuenta en destino (-5)
        expect(tx.stock.update).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: "stock-destino-1" },
                data: expect.objectContaining({
                    cantidadDisponible: { decrement: 5 }
                })
            })
        );

        expect(tx.ordenSalidaDetalle.delete).toHaveBeenCalledWith({ where: { id: "det-traspaso-1" } });

        const { AuditLogger } = await import("@/shared/lib/logger");
        expect(AuditLogger.log).toHaveBeenCalledWith(
            expect.objectContaining({
                centroId: "centro-1",
                bodegaId: "b1",
                accion: "eliminar",
                entidad: "OrdenSalidaDetalle"
            })
        );
    });

    it("actualiza detalle de traspaso ajustando cantidades en origen y destino bilateralmente", async () => {
        sesionOperador();

        const fechaLote = new Date(Date.now() + 200 * 24 * 60 * 60 * 1000);
        const detallePrevio = {
            id: "det-traspaso-2",
            productoId: 1,
            cantidad: 5,
            lote: "LOTE-01",
            fechaCaducidad: fechaLote,
            ordenSalida: {
                id: "ord-2",
                centroId: "centro-1",
                bodegaId: "b1",
                bodegaDestinoId: "b2",
                tipoSalida: "A otra bodega"
            }
        };

        vi.mocked(prisma.ordenSalidaDetalle.findUniqueOrThrow).mockResolvedValue(detallePrevio as never);

        const tx = {
            bodega: { findUnique: vi.fn().mockResolvedValue({ tipo: "CLINICA" }) },
            producto: { findMany: vi.fn().mockResolvedValue([{ linea: "CLINICO" }]) },
            stock: {
                upsert: vi.fn().mockResolvedValue({}),
                findUnique: vi.fn().mockResolvedValue({
                    id: "stock-valido",
                    cantidadDisponible: 20,
                    fechaCaducidad: fechaLote
                }),
                update: vi.fn().mockResolvedValue({})
            },
            ordenSalidaDetalle: {
                update: vi.fn().mockResolvedValue({})
            }
        };

        vi.mocked(prisma.$transaction).mockImplementation((async (fn: (client: unknown) => Promise<unknown>) => fn(tx)) as never);

        const formData = new FormData();
        formData.set("productoId", "1");
        formData.set("cantidad", "8"); // Modifica cantidad de 5 a 8
        formData.set("lote", "LOTE-01");
        formData.set("fechaCaducidad", fechaLote.toISOString());

        const resultado = await actualizarDetalleSalida("det-traspaso-2", formData);

        expect(resultado.ok).toBe(true);
        expect(resultado.message).toBe("Detalle de salida actualizado.");
        expect(tx.stock.upsert).toHaveBeenCalledTimes(2); // Devolver previo en origen y nuevo en destino
        expect(tx.stock.update).toHaveBeenCalledTimes(2); // Descontar previo en destino y nuevo en origen

        const { AuditLogger } = await import("@/shared/lib/logger");
        expect(AuditLogger.log).toHaveBeenCalledWith(
            expect.objectContaining({
                centroId: "centro-1",
                bodegaId: "b1",
                accion: "actualizar",
                entidad: "OrdenSalidaDetalle"
            })
        );
    });

    it("rechaza editar un traspaso con un producto incompatible antes de tocar stock", async () => {
        sesionOperador();
        const fechaLote = new Date(Date.now() + 200 * 24 * 60 * 60 * 1000);
        vi.mocked(prisma.ordenSalidaDetalle.findUniqueOrThrow).mockResolvedValue({
            id: "det-traspaso-3",
            productoId: 1,
            cantidad: 5,
            lote: "LOTE-01",
            fechaCaducidad: fechaLote,
            ordenSalida: {
                id: "ord-3",
                centroId: "centro-1",
                bodegaId: "b1",
                bodegaDestinoId: "b2",
                tipoSalida: "A otra bodega"
            }
        } as never);
        vi.mocked(bloquearYValidarAcreditaciones).mockRejectedValue(
            new Error("Los productos de aseo solo pueden ingresarse en bodegas de aseo.")
        );
        const tx = {
            bodega: { findUnique: vi.fn().mockResolvedValue({ tipo: "CLINICA" }) },
            producto: { findMany: vi.fn().mockResolvedValue([{ linea: "CLINICO" }]) },
            stock: {
                upsert: vi.fn(),
                findUnique: vi.fn().mockResolvedValue({
                    id: "stock-reversion",
                    cantidadDisponible: 20,
                    fechaCaducidad: fechaLote
                }),
                update: vi.fn()
            },
            ordenSalidaDetalle: { update: vi.fn() }
        };
        vi.mocked(prisma.$transaction).mockImplementation((async (fn: (client: unknown) => Promise<unknown>) => fn(tx)) as never);
        const formData = new FormData();
        formData.set("productoId", "2");
        formData.set("cantidad", "5");
        formData.set("lote", "LOTE-ASEO");
        formData.set("fechaCaducidad", fechaLote.toISOString());

        const resultado = await actualizarDetalleSalida("det-traspaso-3", formData);

        expect(resultado.ok).toBe(false);
        expect(resultado.message).toContain("solo pueden ingresarse en bodegas de aseo");
        expect(bloquearYValidarAcreditaciones).toHaveBeenCalledWith(tx, [
            { bodegaId: "b1", productoIds: [1] },
            { bodegaId: "b2", productoIds: [2] }
        ], expect.objectContaining({ validarBodegasBloqueadas: expect.any(Function) }));
        const opcionesBloqueo = vi.mocked(bloquearYValidarAcreditaciones).mock.calls[0][2];
        expect(() => opcionesBloqueo?.validarBodegasBloqueadas?.(new Map([
            ["b1", { centroId: "centro-1", tipo: "CLINICA", estado: true }],
            ["b2", { centroId: "centro-reasignado", tipo: "CLINICA", estado: true }]
        ]))).toThrow("La bodega seleccionada ya no pertenece al centro esperado.");
        expect(tx.stock.upsert).not.toHaveBeenCalled();
        expect(tx.stock.update).not.toHaveBeenCalled();
        expect(tx.ordenSalidaDetalle.update).not.toHaveBeenCalled();
    });

    it("rechaza eliminar una reversión si la bodega original fue reclasificada incompatible", async () => {
        sesionOperador();
        const fechaCaducidad = new Date("2028-12-31");
        vi.mocked(prisma.ordenSalidaDetalle.findUniqueOrThrow).mockResolvedValue({
            id: "det-reversion-incompatible",
            productoId: 1,
            cantidad: 5,
            lote: "LOTE-01",
            fechaCaducidad,
            ordenSalida: {
                id: "ord-reversion-incompatible",
                centroId: "centro-1",
                bodegaId: "b1",
                bodegaDestinoId: "b2",
                tipoSalida: "A otra bodega"
            }
        } as never);
        vi.mocked(bloquearYValidarAcreditaciones).mockRejectedValue(
            new Error("Los productos de aseo solo pueden ingresarse en bodegas de aseo.")
        );
        const tx = {
            stock: {
                upsert: vi.fn(),
                findUnique: vi.fn().mockResolvedValue({
                    id: "stock-destino",
                    cantidadDisponible: 20,
                    fechaCaducidad
                }),
                update: vi.fn()
            },
            ordenSalidaDetalle: { delete: vi.fn() }
        };
        vi.mocked(prisma.$transaction).mockImplementation((async (fn: (client: unknown) => Promise<unknown>) => fn(tx)) as never);

        const resultado = await eliminarDetalleSalida("det-reversion-incompatible");

        expect(resultado.ok).toBe(false);
        expect(resultado.message).toContain("solo pueden ingresarse en bodegas de aseo");
        expect(bloquearYValidarAcreditaciones).toHaveBeenCalledWith(tx, [
            { bodegaId: "b1", productoIds: [1] },
            { bodegaId: "b2", productoIds: [] }
        ], expect.objectContaining({ validarBodegasBloqueadas: expect.any(Function) }));
        const opcionesBloqueo = vi.mocked(bloquearYValidarAcreditaciones).mock.calls[0][2];
        expect(() => opcionesBloqueo?.validarBodegasBloqueadas?.(new Map([
            ["b1", { centroId: "centro-reasignado", tipo: "CLINICA", estado: true }],
            ["b2", { centroId: "centro-1", tipo: "CLINICA", estado: true }]
        ]))).toThrow("La bodega seleccionada ya no pertenece al centro esperado.");
        expect(tx.stock.upsert).not.toHaveBeenCalled();
        expect(tx.stock.update).not.toHaveBeenCalled();
        expect(tx.ordenSalidaDetalle.delete).not.toHaveBeenCalled();
    });

    it("falla si la orden de traspaso carece de bodegaDestinoId registrada al intentar revertir", async () => {
        sesionOperador();

        const detalleInvalido = {
            id: "det-invalido",
            productoId: 1,
            cantidad: 3,
            lote: "LOTE-01",
            fechaCaducidad: new Date(),
            ordenSalida: {
                id: "ord-invalida",
                centroId: "centro-1",
                bodegaId: "b1",
                bodegaDestinoId: null, // No tiene destino registrado
                tipoSalida: "A otra bodega"
            }
        };

        vi.mocked(prisma.ordenSalidaDetalle.findUniqueOrThrow).mockResolvedValue(detalleInvalido as never);

        const resultado = await eliminarDetalleSalida("det-invalido");

        expect(resultado.ok).toBe(false);
        expect(resultado.message).toContain("no tiene bodega destino registrada");
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });
});

