import { beforeEach, describe, expect, it, vi } from "vitest";

// lib
import * as authLib from "@/shared/lib/auth";
import { prisma } from "@/shared/lib/prisma";
import { AuditLogger } from "@/shared/lib/logger";
import {
    bloquearBodegasPorId,
    bloquearCentroPorId
} from "@/shared/lib/compatibilidad-stock-transaccional";

// actions
import {
    crearCentro,
    editarCentro,
    toggleEstadoCentro,
    crearBodega,
    editarBodega,
    toggleEstadoBodega,
    crearUnidad,
    editarUnidad,
    toggleEstadoUnidad,
    editarUsuario
} from "@/modules/mantenedores/actions/mantenedores.action";
import { initialActionState } from "@/shared/types/action-state";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/auth", () => ({ auth: vi.fn() }));

vi.mock("@/shared/lib/auth", async (importOriginal) => {
    const original = await importOriginal<typeof import("@/shared/lib/auth")>();
    return {
        ...original,
        requireSessionUser: vi.fn(),
        puedeAdministrar: vi.fn((rol: string) => rol === "R01")
    };
});

vi.mock("@/shared/lib/logger", () => ({
    AuditLogger: { log: vi.fn(), logWithClient: vi.fn() }
}));
vi.mock("@/shared/lib/compatibilidad-stock-transaccional", () => ({
    bloquearBodegasPorId: vi.fn(),
    bloquearCentroPorId: vi.fn()
}));

vi.mock("@/shared/lib/prisma", () => ({
    prisma: {
        $transaction: vi.fn((callback) => callback(prisma)),
        centro: {
            create: vi.fn(),
            update: vi.fn(),
            findUnique: vi.fn(),
            findMany: vi.fn(),
            count: vi.fn()
        },
        bodega: {
            create: vi.fn(),
            update: vi.fn(),
            findUnique: vi.fn(),
            findMany: vi.fn(),
            count: vi.fn()
        },
        usuario: {
            count: vi.fn(),
            findUnique: vi.fn(),
            update: vi.fn()
        },
        encargadosBodega: {
            deleteMany: vi.fn(),
            createMany: vi.fn()
        },
        sesionUsuario: {
            updateMany: vi.fn()
        },
        stock: {
            findFirst: vi.fn(),
            findMany: vi.fn()
        },
        unidad: {
            create: vi.fn(),
            update: vi.fn(),
            findUnique: vi.fn(),
            findMany: vi.fn()
        }
    }
}));

describe("Mantenedores CRUD - Server Actions", () => {
    const adminUser = {
        id: "admin-1",
        nombre: "Admin",
        apPaterno: "Central",
        email: "admin@cmvalparaiso.cl",
        rol: "R01",
        centroId: "centro-1",
        bodegaId: null
    };

    const operadorUser = {
        id: "operador-1",
        nombre: "Operador",
        apPaterno: "Bodega",
        email: "operador@cmvalparaiso.cl",
        rol: "R07",
        centroId: "centro-1",
        bodegaId: "b1"
    };

    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(authLib.requireSessionUser).mockResolvedValue(adminUser);
        vi.mocked(prisma.centro.findUnique).mockResolvedValue({ estado: true } as never);
        vi.mocked(prisma.bodega.findMany).mockResolvedValue([] as never);
        vi.mocked(bloquearCentroPorId).mockImplementation(async () => {
            const centro = await prisma.centro.findUnique({ where: { id: "centro-bloqueado" } });
            if (!centro) {
                throw new Error("El centro de salud no existe.");
            }
            return { estado: centro.estado };
        });
    });

    describe("Centro CRUD", () => {
        it("crearCentro: registra centro y genera auditoría", async () => {
            vi.mocked(prisma.centro.create).mockResolvedValue({
                id: "c-nuevo",
                nombre: "CESFAM Esperanza",
                estado: true
            } as never);

            const fd = new FormData();
            fd.set("nombre", "CESFAM Esperanza");
            fd.set("estado", "on");

            const res = await crearCentro(initialActionState, fd);
            expect(res.ok).toBe(true);
            expect(res.message).toBe("Centro creado.");
            expect(AuditLogger.log).toHaveBeenCalledWith(
                expect.objectContaining({
                    accion: "crear",
                    entidad: "Centro",
                    entidadId: "c-nuevo"
                })
            );
        });

        it("editarCentro: actualiza nombre y estado exitosamente", async () => {
            vi.mocked(prisma.centro.findUnique).mockResolvedValue({
                id: "c-1",
                nombre: "CESFAM Barón",
                estado: true
            } as never);
            vi.mocked(prisma.centro.update).mockResolvedValue({
                id: "c-1",
                nombre: "CESFAM Barón Renombrado",
                estado: true
            } as never);

            const fd = new FormData();
            fd.set("id", "c-1");
            fd.set("nombre", "CESFAM Barón Renombrado");
            fd.set("estado", "true");

            const res = await editarCentro(initialActionState, fd);
            expect(res.ok).toBe(true);
            expect(res.message).toMatch(/actualizado exitosamente/i);
            expect(prisma.centro.update).toHaveBeenCalledWith({
                where: { id: "c-1" },
                data: { nombre: "CESFAM Barón Renombrado", estado: true }
            });
        });

        it("editarCentro: bloquea desactivación si el centro tiene bodegas activas (R-02)", async () => {
            vi.mocked(prisma.centro.findUnique).mockResolvedValue({
                id: "c-1",
                nombre: "CESFAM Barón",
                estado: true
            } as never);
            vi.mocked(prisma.bodega.count).mockResolvedValue(2);

            const fd = new FormData();
            fd.set("id", "c-1");
            fd.set("nombre", "CESFAM Barón");
            // estado desactivado (sin on ni true)

            const res = await editarCentro(initialActionState, fd);
            expect(res.ok).toBe(false);
            expect(res.message).toContain("contiene 2 bodega(s) activa(s). Desactívelas primero.");
            expect(prisma.centro.update).not.toHaveBeenCalled();
        });

        it("editarCentro: bloquea desactivación si el centro tiene usuarios activos (R-02)", async () => {
            vi.mocked(prisma.centro.findUnique).mockResolvedValue({
                id: "c-1",
                nombre: "CESFAM Barón",
                estado: true
            } as never);
            vi.mocked(prisma.bodega.count).mockResolvedValue(0);
            vi.mocked(prisma.usuario.count).mockResolvedValue(3);

            const fd = new FormData();
            fd.set("id", "c-1");
            fd.set("nombre", "CESFAM Barón");

            const res = await editarCentro(initialActionState, fd);
            expect(res.ok).toBe(false);
            expect(res.message).toContain("contiene 3 usuario(s) activo(s). Reasígnelos o desactívelos primero.");
            expect(prisma.centro.update).not.toHaveBeenCalled();
        });

        it("editarCentro: bloquea el centro antes de validar y desactivarlo en la misma transacción", async () => {
            const operaciones: string[] = [];
            const tx = {
                bodega: { count: vi.fn(async () => 0) },
                usuario: { count: vi.fn(async () => 0) },
                centro: {
                    update: vi.fn(async () => {
                        operaciones.push("actualizar centro");
                        return { id: "c-1" };
                    })
                }
            };
            vi.mocked(prisma.centro.findUnique).mockResolvedValue({
                id: "c-1",
                nombre: "CESFAM Barón",
                estado: true
            } as never);
            vi.mocked(prisma.$transaction).mockImplementationOnce(async (callback) => {
                operaciones.push("iniciar transacción");
                const resultado = await callback(tx as never);
                operaciones.push("finalizar transacción");
                return resultado;
            });
            vi.mocked(bloquearCentroPorId).mockImplementationOnce(async () => {
                operaciones.push("bloquear centro");
                return { estado: true };
            });

            const fd = new FormData();
            fd.set("id", "c-1");
            fd.set("nombre", "CESFAM Barón Renombrado");

            const res = await editarCentro(initialActionState, fd);

            expect(res.ok).toBe(true);
            expect(operaciones).toEqual([
                "iniciar transacción",
                "bloquear centro",
                "actualizar centro",
                "finalizar transacción"
            ]);
        });

        it("toggleEstadoCentro: activa centro inactivo sin restricciones", async () => {
            vi.mocked(prisma.centro.findUnique).mockResolvedValue({
                id: "c-inactivo",
                nombre: "CESFAM Desactivado",
                estado: false
            } as never);
            vi.mocked(prisma.centro.update).mockResolvedValue({
                id: "c-inactivo",
                nombre: "CESFAM Desactivado",
                estado: true
            } as never);

            const fd = new FormData();
            fd.set("id", "c-inactivo");
            fd.set("estado", "true");

            const res = await toggleEstadoCentro(initialActionState, fd);
            expect(res.ok).toBe(true);
            expect(res.message).toMatch(/Centro activado exitosamente/i);
            expect(prisma.centro.update).toHaveBeenCalledWith({
                where: { id: "c-inactivo" },
                data: { estado: true }
            });
        });

        it("toggleEstadoCentro: bloquea desactivación si tiene dependencias activas", async () => {
            vi.mocked(prisma.centro.findUnique).mockResolvedValue({
                id: "c-1",
                nombre: "CESFAM Barón",
                estado: true
            } as never);
            vi.mocked(prisma.bodega.count).mockResolvedValue(1);

            const fd = new FormData();
            fd.set("id", "c-1");
            fd.set("estado", "false");

            const res = await toggleEstadoCentro(initialActionState, fd);
            expect(res.ok).toBe(false);
            expect(res.message).toContain("contiene 1 bodega(s) activa(s)");
        });

        it("toggleEstadoCentro: bloquea el centro y valida dependencias dentro de la misma transacción", async () => {
            const operaciones: string[] = [];
            const tx = {
                bodega: {
                    count: vi.fn(async () => {
                        operaciones.push("contar bodegas");
                        return 0;
                    })
                },
                usuario: {
                    count: vi.fn(async () => {
                        operaciones.push("contar usuarios");
                        return 0;
                    })
                },
                centro: {
                    update: vi.fn(async () => {
                        operaciones.push("desactivar centro");
                        return { id: "c-1", estado: false };
                    })
                }
            };
            vi.mocked(prisma.$transaction).mockImplementationOnce(async (callback) => {
                operaciones.push("iniciar transacción");
                const resultado = await callback(tx as never);
                operaciones.push("finalizar transacción");
                return resultado;
            });
            vi.mocked(bloquearCentroPorId).mockImplementationOnce(async (txRecibida) => {
                expect(txRecibida).toBe(tx);
                operaciones.push("bloquear centro");
                return { estado: true };
            });

            const fd = new FormData();
            fd.set("id", "c-1");
            fd.set("estado", "false");

            const res = await toggleEstadoCentro(initialActionState, fd);

            expect(res.ok).toBe(true);
            expect(operaciones).toEqual([
                "iniciar transacción",
                "bloquear centro",
                "contar bodegas",
                "contar usuarios",
                "desactivar centro",
                "finalizar transacción"
            ]);
        });

        it("rechaza usuarios no R01 en operaciones de Centro", async () => {
            vi.mocked(authLib.requireSessionUser).mockResolvedValue(operadorUser);

            const fd = new FormData();
            fd.set("id", "c-1");
            fd.set("nombre", "CESFAM Barón");

            const resEdit = await editarCentro(initialActionState, fd);
            expect(resEdit.ok).toBe(false);
            expect(resEdit.message).toContain("Solo administradores");

            const resToggle = await toggleEstadoCentro(initialActionState, fd);
            expect(resToggle.ok).toBe(false);
            expect(resToggle.message).toContain("Solo administradores");
        });
    });

    describe("Bodega CRUD", () => {
        it("crearBodega: persiste una bodega clínica asociada al centro", async () => {
            vi.mocked(prisma.bodega.create).mockResolvedValue({
                id: "b-nueva",
                nombre: "Bodega Vacunatorio",
                centroId: "c-1",
                tipo: "CLINICA",
                estado: true
            } as never);

            const fd = new FormData();
            fd.set("nombre", "Bodega Vacunatorio");
            fd.set("centroId", "c-1");
            fd.set("tipo", "CLINICA");
            fd.set("estado", "on");

            const res = await crearBodega(initialActionState, fd);
            expect(res.ok).toBe(true);
            expect(res.message).toBe("Bodega creada.");
            expect(prisma.bodega.create).toHaveBeenCalledWith({
                data: {
                    nombre: "Bodega Vacunatorio",
                    centroId: "c-1",
                    tipo: "CLINICA",
                    estado: true
                }
            });
            expect(AuditLogger.log).toHaveBeenCalledWith(
                expect.objectContaining({
                    accion: "crear",
                    entidad: "Bodega",
                    entidadId: "b-nueva"
                })
            );
        });

        it("crearBodega: bloquea y valida el centro antes de crear dentro de la misma transacción", async () => {
            const operaciones: string[] = [];
            const tx = {
                bodega: {
                    create: vi.fn(async () => {
                        operaciones.push("crear bodega");
                        return { id: "b-nueva" };
                    })
                }
            };
            vi.mocked(prisma.$transaction).mockImplementationOnce(async (callback) => {
                operaciones.push("iniciar transacción");
                const resultado = await callback(tx as never);
                operaciones.push("finalizar transacción");
                return resultado;
            });
            vi.mocked(bloquearCentroPorId).mockImplementationOnce(async (txRecibida) => {
                expect(txRecibida).toBe(tx);
                operaciones.push("bloquear centro");
                return { estado: true };
            });

            const fd = new FormData();
            fd.set("nombre", "Bodega Vacunatorio");
            fd.set("centroId", "c-1");
            fd.set("tipo", "CLINICA");
            fd.set("estado", "on");

            const res = await crearBodega(initialActionState, fd);

            expect(res.ok).toBe(true);
            expect(operaciones).toEqual([
                "iniciar transacción",
                "bloquear centro",
                "crear bodega",
                "finalizar transacción"
            ]);
        });

        it("crearBodega: rechaza un centro inexistente", async () => {
            vi.mocked(prisma.centro.findUnique).mockResolvedValue(null);

            const fd = new FormData();
            fd.set("nombre", "Bodega Vacunatorio");
            fd.set("centroId", "c-inexistente");
            fd.set("tipo", "CLINICA");
            fd.set("estado", "on");

            const res = await crearBodega(initialActionState, fd);

            expect(res).toEqual({ ok: false, message: "El centro de salud no existe." });
            expect(prisma.bodega.create).not.toHaveBeenCalled();
        });

        it("crearBodega: rechaza un centro inactivo", async () => {
            vi.mocked(prisma.centro.findUnique).mockResolvedValue({ estado: false } as never);

            const fd = new FormData();
            fd.set("nombre", "Bodega Vacunatorio");
            fd.set("centroId", "c-1");
            fd.set("tipo", "CLINICA");
            fd.set("estado", "on");

            const res = await crearBodega(initialActionState, fd);

            expect(res).toEqual({
                ok: false,
                message: "No se puede crear ni activar una bodega mientras el centro de salud esté inactivo."
            });
            expect(prisma.bodega.create).not.toHaveBeenCalled();
        });

        it("editarBodega: acepta reclasificar una bodega sin stock positivo", async () => {
            vi.mocked(prisma.bodega.findUnique).mockResolvedValue({
                id: "b-1",
                nombre: "Bodega Farmacia",
                centroId: "c-1",
                tipo: "CLINICA",
                estado: true
            } as never);
            vi.mocked(prisma.bodega.update).mockResolvedValue({
                id: "b-1",
                nombre: "Bodega Farmacia Principal",
                centroId: "c-1",
                tipo: "ASEO",
                estado: true
            } as never);
            vi.mocked(bloquearBodegasPorId).mockResolvedValue(new Map([
                ["b-1", { centroId: "c-1", tipo: "CLINICA", estado: true }]
            ]));
            vi.mocked(prisma.stock.findMany).mockResolvedValue([] as never);

            const fd = new FormData();
            fd.set("id", "b-1");
            fd.set("nombre", "Bodega Farmacia Principal");
            fd.set("centroId", "c-1");
            fd.set("tipo", "ASEO");
            fd.set("estado", "true");

            const res = await editarBodega(initialActionState, fd);
            expect(res.ok).toBe(true);
            expect(res.message).toMatch(/actualizada exitosamente/i);
            expect(prisma.$transaction).toHaveBeenCalledTimes(1);
            expect(prisma.bodega.update).toHaveBeenCalledWith({
                where: { id: "b-1" },
                data: {
                    nombre: "Bodega Farmacia Principal",
                    centroId: "c-1",
                    tipo: "ASEO",
                    estado: true
                }
            });
            expect(AuditLogger.log).toHaveBeenCalledWith(
                expect.objectContaining({
                    detalle: {
                        cambios: {
                            nombre: { antes: "Bodega Farmacia", despues: "Bodega Farmacia Principal" },
                            tipo: { antes: "CLINICA", despues: "ASEO" }
                        }
                    }
                })
            );
        });

        it("editarBodega: rechaza reclasificar CLINICA a ASEO con stock positivo de línea no ASEO", async () => {
            vi.mocked(prisma.bodega.findUnique).mockResolvedValue({
                id: "b-1",
                nombre: "Bodega Farmacia",
                centroId: "c-1",
                tipo: "CLINICA",
                estado: true
            } as never);
            vi.mocked(bloquearBodegasPorId).mockResolvedValue(new Map([
                ["b-1", { centroId: "c-1", tipo: "CLINICA", estado: true }]
            ]));
            vi.mocked(prisma.stock.findMany).mockResolvedValue([
                { producto: { linea: "CLINICO" } }
            ] as never);

            const fd = new FormData();
            fd.set("id", "b-1");
            fd.set("nombre", "Bodega Aseo");
            fd.set("centroId", "c-1");
            fd.set("tipo", "ASEO");
            fd.set("estado", "true");

            const res = await editarBodega(initialActionState, fd);

            expect(res).toEqual({ ok: false, message: "El producto no corresponde a una bodega de aseo." });
            expect(prisma.bodega.update).not.toHaveBeenCalled();
        });

        it("editarBodega: rechaza reclasificar ASEO a CLINICA con stock positivo ASEO", async () => {
            vi.mocked(prisma.bodega.findUnique).mockResolvedValue({
                id: "b-1",
                nombre: "Bodega Aseo",
                centroId: "c-1",
                tipo: "ASEO",
                estado: true
            } as never);
            vi.mocked(bloquearBodegasPorId).mockResolvedValue(new Map([
                ["b-1", { centroId: "c-1", tipo: "ASEO", estado: true }]
            ]));
            vi.mocked(prisma.stock.findMany).mockResolvedValue([
                { producto: { linea: "ASEO" } }
            ] as never);

            const fd = new FormData();
            fd.set("id", "b-1");
            fd.set("nombre", "Bodega Clínica");
            fd.set("centroId", "c-1");
            fd.set("tipo", "CLINICA");
            fd.set("estado", "true");

            const res = await editarBodega(initialActionState, fd);

            expect(res).toEqual({ ok: false, message: "Los productos de aseo solo pueden ingresarse en bodegas de aseo." });
            expect(prisma.bodega.update).not.toHaveBeenCalled();
        });

        it("editarBodega: acepta reclasificar cuando todo el stock positivo es compatible", async () => {
            vi.mocked(prisma.bodega.findUnique).mockResolvedValue({
                id: "b-1",
                nombre: "Bodega Farmacia",
                centroId: "c-1",
                tipo: "CLINICA",
                estado: true
            } as never);
            vi.mocked(bloquearBodegasPorId).mockResolvedValue(new Map([
                ["b-1", { centroId: "c-1", tipo: "CLINICA", estado: true }]
            ]));
            vi.mocked(prisma.stock.findMany).mockResolvedValue([
                { producto: { linea: "ASEO" } }
            ] as never);
            vi.mocked(prisma.bodega.update).mockResolvedValue({ id: "b-1" } as never);

            const fd = new FormData();
            fd.set("id", "b-1");
            fd.set("nombre", "Bodega Aseo");
            fd.set("centroId", "c-1");
            fd.set("tipo", "ASEO");
            fd.set("estado", "true");

            const res = await editarBodega(initialActionState, fd);

            expect(res.ok).toBe(true);
            expect(prisma.bodega.update).toHaveBeenCalledTimes(1);
        });

        it("editarBodega: bloquea, lee stock y actualiza dentro de la misma transacción y en ese orden", async () => {
            const operaciones: string[] = [];
            const tx = {
                stock: {
                    findMany: vi.fn(async () => {
                        operaciones.push("leer stock");
                        return [];
                    })
                },
                bodega: {
                    update: vi.fn(async () => {
                        operaciones.push("actualizar bodega");
                        return { id: "b-1" };
                    })
                }
            };

            vi.mocked(prisma.bodega.findUnique).mockResolvedValue({
                id: "b-1",
                nombre: "Bodega Farmacia",
                centroId: "c-1",
                tipo: "CLINICA",
                estado: true
            } as never);
            vi.mocked(prisma.$transaction).mockImplementationOnce(async (callback) => {
                operaciones.push("iniciar transacción");
                const resultado = await callback(tx as never);
                operaciones.push("finalizar transacción");
                return resultado;
            });
            vi.mocked(bloquearBodegasPorId).mockImplementation(async (txRecibida) => {
                expect(txRecibida).toBe(tx);
                operaciones.push("bloquear bodega");
                return new Map([["b-1", { centroId: "c-1", tipo: "CLINICA", estado: true }]]);
            });

            const fd = new FormData();
            fd.set("id", "b-1");
            fd.set("nombre", "Bodega Aseo");
            fd.set("centroId", "c-1");
            fd.set("tipo", "ASEO");
            fd.set("estado", "true");

            const res = await editarBodega(initialActionState, fd);

            expect(res.ok).toBe(true);
            expect(operaciones).toEqual([
                "iniciar transacción",
                "bloquear bodega",
                "leer stock",
                "actualizar bodega",
                "finalizar transacción"
            ]);
            expect(tx.stock.findMany).toHaveBeenCalledWith({
                where: { bodegaId: "b-1", cantidadDisponible: { gt: 0 } },
                include: { producto: { select: { linea: true } } }
            });
            expect(tx.bodega.update).toHaveBeenCalledTimes(1);
        });

        it("editarBodega: rechaza un tipo obsoleto después de una reclasificación concurrente con stock ASEO", async () => {
            vi.mocked(prisma.bodega.findUnique).mockResolvedValue({
                id: "b-1",
                nombre: "Bodega Farmacia",
                centroId: "c-1",
                tipo: "CLINICA",
                estado: true
            } as never);
            vi.mocked(bloquearBodegasPorId).mockResolvedValue(new Map([
                ["b-1", { centroId: "c-1", tipo: "ASEO", estado: true }]
            ]));
            vi.mocked(prisma.stock.findMany).mockResolvedValue([
                { producto: { linea: "ASEO" } }
            ] as never);

            const fd = new FormData();
            fd.set("id", "b-1");
            fd.set("nombre", "Bodega Farmacia");
            fd.set("centroId", "c-1");
            fd.set("tipo", "CLINICA");
            fd.set("estado", "true");

            const res = await editarBodega(initialActionState, fd);

            expect(res).toEqual({ ok: false, message: "Los productos de aseo solo pueden ingresarse en bodegas de aseo." });
            expect(prisma.$transaction).toHaveBeenCalledTimes(1);
            expect(prisma.bodega.update).not.toHaveBeenCalled();
        });

        it("editarBodega: permite editar una bodega inactiva bajo el bloqueo", async () => {
            vi.mocked(prisma.bodega.findUnique).mockResolvedValue({
                id: "b-1",
                nombre: "Bodega Cerrada",
                centroId: "c-1",
                tipo: "CLINICA",
                estado: false
            } as never);
            vi.mocked(prisma.bodega.update).mockResolvedValue({ id: "b-1" } as never);
            vi.mocked(bloquearBodegasPorId).mockImplementation(async (_tx, _ids, opciones) => {
                if (!opciones?.permitirInactivas) {
                    throw new Error("La bodega está inactiva.");
                }

                return new Map([["b-1", { centroId: "c-1", tipo: "CLINICA", estado: false }]]);
            });

            const fd = new FormData();
            fd.set("id", "b-1");
            fd.set("nombre", "Bodega Cerrada Renombrada");
            fd.set("centroId", "c-1");
            fd.set("tipo", "CLINICA");

            const res = await editarBodega(initialActionState, fd);

            expect(res.ok).toBe(true);
            expect(bloquearBodegasPorId).toHaveBeenCalledWith(
                prisma,
                ["b-1"],
                { permitirInactivas: true }
            );
            expect(prisma.bodega.update).toHaveBeenCalledWith({
                where: { id: "b-1" },
                data: {
                    nombre: "Bodega Cerrada Renombrada",
                    centroId: "c-1",
                    tipo: "CLINICA",
                    estado: false
                }
            });
        });

        it("editarBodega: permite reactivar una bodega inactiva bajo el bloqueo", async () => {
            vi.mocked(prisma.bodega.findUnique).mockResolvedValue({
                id: "b-1",
                nombre: "Bodega Cerrada",
                centroId: "c-1",
                tipo: "CLINICA",
                estado: false
            } as never);
            vi.mocked(prisma.bodega.update).mockResolvedValue({ id: "b-1" } as never);
            vi.mocked(bloquearBodegasPorId).mockImplementation(async (_tx, _ids, opciones) => {
                if (!opciones?.permitirInactivas) {
                    throw new Error("La bodega está inactiva.");
                }

                return new Map([["b-1", { centroId: "c-1", tipo: "CLINICA", estado: false }]]);
            });

            const fd = new FormData();
            fd.set("id", "b-1");
            fd.set("nombre", "Bodega Cerrada");
            fd.set("centroId", "c-1");
            fd.set("tipo", "CLINICA");
            fd.set("estado", "true");

            const res = await editarBodega(initialActionState, fd);

            expect(res.ok).toBe(true);
            expect(bloquearBodegasPorId).toHaveBeenCalledWith(
                prisma,
                ["b-1"],
                { permitirInactivas: true }
            );
            expect(prisma.bodega.update).toHaveBeenCalledWith({
                where: { id: "b-1" },
                data: {
                    nombre: "Bodega Cerrada",
                    centroId: "c-1",
                    tipo: "CLINICA",
                    estado: true
                }
            });
        });

        it("editarBodega: rechaza trasladar la bodega a otro centro", async () => {
            vi.mocked(prisma.bodega.findUnique).mockResolvedValue({
                id: "b-1",
                nombre: "Bodega Cerrada",
                centroId: "c-1",
                tipo: "CLINICA",
                estado: false
            } as never);

            const fd = new FormData();
            fd.set("id", "b-1");
            fd.set("nombre", "Bodega Cerrada");
            fd.set("centroId", "c-2");
            fd.set("tipo", "CLINICA");

            const res = await editarBodega(initialActionState, fd);

            expect(res).toEqual({
                ok: false,
                message: "No se puede cambiar una bodega a otro centro de salud."
            });
            expect(prisma.$transaction).not.toHaveBeenCalled();
            expect(prisma.bodega.update).not.toHaveBeenCalled();
        });

        it("editarBodega: rechaza activar una bodega si el centro está inactivo", async () => {
            vi.mocked(prisma.bodega.findUnique).mockResolvedValue({
                id: "b-1",
                nombre: "Bodega Cerrada",
                centroId: "c-1",
                tipo: "CLINICA",
                estado: false
            } as never);
            vi.mocked(prisma.centro.findUnique).mockResolvedValue({ estado: false } as never);

            const fd = new FormData();
            fd.set("id", "b-1");
            fd.set("nombre", "Bodega Cerrada");
            fd.set("centroId", "c-1");
            fd.set("tipo", "CLINICA");
            fd.set("estado", "true");

            const res = await editarBodega(initialActionState, fd);

            expect(res.ok).toBe(false);
            expect(res.message).toContain("centro de salud esté inactivo");
            expect(prisma.bodega.update).not.toHaveBeenCalled();
        });

        it("editarBodega: permite mantener inactiva una bodega de un centro inactivo", async () => {
            vi.mocked(prisma.bodega.findUnique).mockResolvedValue({
                id: "b-1",
                nombre: "Bodega Cerrada",
                centroId: "c-1",
                tipo: "CLINICA",
                estado: false
            } as never);
            vi.mocked(prisma.bodega.update).mockResolvedValue({ id: "b-1" } as never);
            vi.mocked(bloquearBodegasPorId).mockResolvedValue(new Map([
                ["b-1", { centroId: "c-1", tipo: "CLINICA", estado: false }]
            ]));

            const fd = new FormData();
            fd.set("id", "b-1");
            fd.set("nombre", "Bodega Cerrada Renombrada");
            fd.set("centroId", "c-1");
            fd.set("tipo", "CLINICA");

            const res = await editarBodega(initialActionState, fd);

            expect(res.ok).toBe(true);
            expect(prisma.centro.findUnique).not.toHaveBeenCalled();
        });

        it("crearBodega: rechaza un tipo de bodega desconocido", async () => {
            const fd = new FormData();
            fd.set("nombre", "Bodega Inválida");
            fd.set("centroId", "c-1");
            fd.set("tipo", "OTRO");
            fd.set("estado", "on");

            const res = await crearBodega(initialActionState, fd);

            expect(res.ok).toBe(false);
            expect(prisma.bodega.create).not.toHaveBeenCalled();
        });

        it("editarBodega: bloquea desactivación si tiene stock disponible positivo (R-03)", async () => {
            vi.mocked(prisma.bodega.findUnique).mockResolvedValue({
                id: "b-1",
                nombre: "Bodega Farmacia",
                centroId: "c-1",
                estado: true
            } as never);
            vi.mocked(prisma.stock.findFirst).mockResolvedValue({
                id: "stk-1",
                bodegaId: "b-1",
                cantidadDisponible: 15
            } as never);
            vi.mocked(bloquearBodegasPorId).mockResolvedValue(new Map([
                ["b-1", { centroId: "c-1", tipo: "CLINICA", estado: true }]
            ]));

            const fd = new FormData();
            fd.set("id", "b-1");
            fd.set("nombre", "Bodega Farmacia");
            fd.set("centroId", "c-1");
            fd.set("tipo", "CLINICA");
            // estado desactivado

            const res = await editarBodega(initialActionState, fd);
            expect(res.ok).toBe(false);
            expect(res.message).toContain("mantiene existencias de stock disponibles");
            expect(prisma.bodega.update).not.toHaveBeenCalled();
        });

        it("editarBodega: relee el stock después de bloquear la bodega dentro de la transacción", async () => {
            const operaciones: string[] = [];
            const tx = {
                stock: {
                    findFirst: vi.fn(async () => {
                        operaciones.push("leer stock");
                        return { id: "stock-concurrente" };
                    }),
                    findMany: vi.fn()
                },
                bodega: {
                    update: vi.fn(async () => {
                        operaciones.push("actualizar bodega");
                        return { id: "b-1" };
                    })
                }
            };
            vi.mocked(prisma.bodega.findUnique).mockResolvedValue({
                id: "b-1",
                nombre: "Bodega Farmacia",
                centroId: "c-1",
                tipo: "CLINICA",
                estado: true
            } as never);
            vi.mocked(prisma.stock.findFirst).mockResolvedValue(null);
            vi.mocked(prisma.$transaction).mockImplementationOnce(async (callback) => callback(tx as never));
            vi.mocked(bloquearBodegasPorId).mockImplementationOnce(async () => {
                operaciones.push("bloquear bodega");
                return new Map([["b-1", { centroId: "c-1", tipo: "CLINICA", estado: true }]]);
            });

            const fd = new FormData();
            fd.set("id", "b-1");
            fd.set("nombre", "Bodega Farmacia");
            fd.set("centroId", "c-1");
            fd.set("tipo", "CLINICA");

            const res = await editarBodega(initialActionState, fd);

            expect(res.ok).toBe(false);
            expect(res.message).toContain("mantiene existencias de stock disponibles");
            expect(operaciones).toEqual(["bloquear bodega", "leer stock"]);
            expect(tx.bodega.update).not.toHaveBeenCalled();
        });

        it("toggleEstadoBodega: desactiva bodega si no mantiene existencias de stock", async () => {
            vi.mocked(prisma.bodega.findUnique).mockResolvedValue({
                id: "b-1",
                nombre: "Bodega Farmacia",
                centroId: "c-1",
                estado: true
            } as never);
            vi.mocked(prisma.stock.findFirst).mockResolvedValue(null);

            const fd = new FormData();
            fd.set("id", "b-1");
            fd.set("estado", "false");

            const res = await toggleEstadoBodega(initialActionState, fd);
            expect(res.ok).toBe(true);
            expect(res.message).toMatch(/Bodega desactivada exitosamente/i);
            expect(prisma.bodega.update).toHaveBeenCalledWith({
                where: { id: "b-1" },
                data: { estado: false }
            });
        });

        it("toggleEstadoBodega: bloquea y relee el stock antes de desactivar en la misma transacción", async () => {
            const operaciones: string[] = [];
            const tx = {
                stock: {
                    findFirst: vi.fn(async () => {
                        operaciones.push("leer stock");
                        return { id: "stock-concurrente" };
                    })
                },
                bodega: {
                    update: vi.fn(async () => {
                        operaciones.push("desactivar bodega");
                        return { id: "b-1" };
                    })
                }
            };
            vi.mocked(prisma.bodega.findUnique).mockResolvedValue({
                id: "b-1",
                nombre: "Bodega Farmacia",
                centroId: "c-1",
                tipo: "CLINICA",
                estado: true
            } as never);
            vi.mocked(prisma.stock.findFirst).mockResolvedValue(null);
            vi.mocked(prisma.$transaction).mockImplementationOnce(async (callback) => callback(tx as never));
            vi.mocked(bloquearBodegasPorId).mockImplementationOnce(async () => {
                operaciones.push("bloquear bodega");
                return new Map([["b-1", { centroId: "c-1", tipo: "CLINICA", estado: true }]]);
            });

            const fd = new FormData();
            fd.set("id", "b-1");
            fd.set("estado", "false");

            const res = await toggleEstadoBodega(initialActionState, fd);

            expect(res.ok).toBe(false);
            expect(res.message).toContain("mantiene existencias de stock disponibles");
            expect(operaciones).toEqual(["bloquear bodega", "leer stock"]);
            expect(tx.bodega.update).not.toHaveBeenCalled();
        });

        it("toggleEstadoBodega: rechaza activar una bodega si el centro está inactivo", async () => {
            vi.mocked(prisma.bodega.findUnique).mockResolvedValue({
                id: "b-1",
                nombre: "Bodega Cerrada",
                centroId: "c-1",
                estado: false
            } as never);
            vi.mocked(prisma.centro.findUnique).mockResolvedValue({ estado: false } as never);

            const fd = new FormData();
            fd.set("id", "b-1");
            fd.set("estado", "true");

            const res = await toggleEstadoBodega(initialActionState, fd);

            expect(res.ok).toBe(false);
            expect(res.message).toContain("centro de salud esté inactivo");
            expect(prisma.bodega.update).not.toHaveBeenCalled();
        });
    });

    describe("Unidad CRUD", () => {
        it("crearUnidad: registra unidad con estado activo por defecto", async () => {
            vi.mocked(prisma.unidad.create).mockResolvedValue({
                id: "u-nueva",
                descripcion: "Box Odontológico",
                estado: true
            } as never);

            const fd = new FormData();
            fd.set("descripcion", "Box Odontológico");

            const res = await crearUnidad(initialActionState, fd);
            expect(res.ok).toBe(true);
            expect(res.message).toBe("Unidad creada.");
        });

        it("crearUnidad: traduce código P2002 a mensaje amigable de duplicado (R-04)", async () => {
            vi.mocked(prisma.unidad.create).mockRejectedValue({
                code: "P2002",
                clientVersion: "6.0.0"
            });

            const fd = new FormData();
            fd.set("descripcion", "Caja");

            const res = await crearUnidad(initialActionState, fd);
            expect(res.ok).toBe(false);
            expect(res.message).toBe("Ya existe una unidad con esa descripción.");
        });

        it("editarUnidad: actualiza descripción y estado", async () => {
            vi.mocked(prisma.unidad.findUnique).mockResolvedValue({
                id: "u-1",
                descripcion: "Box 1",
                estado: true
            } as never);
            vi.mocked(prisma.unidad.update).mockResolvedValue({
                id: "u-1",
                descripcion: "Box 1 Médico",
                estado: true
            } as never);

            const fd = new FormData();
            fd.set("id", "u-1");
            fd.set("descripcion", "Box 1 Médico");
            fd.set("estado", "true");

            const res = await editarUnidad(initialActionState, fd);
            expect(res.ok).toBe(true);
            expect(res.message).toMatch(/Unidad actualizada exitosamente/i);
        });

        it("toggleEstadoUnidad: alterna estado lógico sin borrado físico (R-01)", async () => {
            vi.mocked(prisma.unidad.findUnique).mockResolvedValue({
                id: "u-1",
                descripcion: "Box 1",
                estado: true
            } as never);

            const fd = new FormData();
            fd.set("id", "u-1");
            fd.set("estado", "false");

            const res = await toggleEstadoUnidad(initialActionState, fd);
            expect(res.ok).toBe(true);
            expect(res.message).toMatch(/Unidad desactivada exitosamente/i);
            expect(prisma.unidad.update).toHaveBeenCalledWith({
                where: { id: "u-1" },
                data: { estado: false }
            });
        });
    });

    describe("Usuario CRUD", () => {
        function formularioUsuario(email: string, nombre = "Usuario"): FormData {
            const formData = new FormData();
            formData.set("id", "usuario-2");
            formData.set("nombre", nombre);
            formData.set("apPaterno", "Prueba");
            formData.set("rolId", "R07");
            formData.set("centroId", "centro-1");
            formData.set("email", email);
            formData.set("estado", "true");
            return formData;
        }

        it("revoca todas las sesiones activas al cambiar el correo dentro de la transacción", async () => {
            const operaciones: string[] = [];
            const clienteTransaccional = {
                usuario: {
                    update: vi.fn(async () => {
                        operaciones.push("actualizar usuario");
                        return { id: "usuario-2" };
                    })
                },
                encargadosBodega: {
                    deleteMany: vi.fn(async () => {
                        operaciones.push("eliminar encargos");
                        return { count: 0 };
                    }),
                    createMany: vi.fn()
                },
                sesionUsuario: {
                    findMany: vi.fn(async () => {
                        operaciones.push("leer sesiones");
                        return [{ id: "sesion-a" }, { id: "sesion-b" }];
                    }),
                    updateMany: vi.fn(async ({ where }: { where: { id: string } }) => {
                        operaciones.push(`revocar ${where.id}`);
                        return { count: 1 };
                    })
                }
            };
            vi.mocked(prisma.$transaction).mockImplementationOnce(async (callback) => {
                operaciones.push("iniciar transacción");
                const resultado = await callback(clienteTransaccional as never);
                operaciones.push("confirmar transacción");
                return resultado;
            });
            vi.mocked(prisma.usuario.findUnique).mockResolvedValue({
                id: "usuario-2",
                nombre: "Usuario",
                apPaterno: "Prueba",
                apMaterno: null,
                rolId: "R07",
                centroId: "centro-1",
                bodegaId: null,
                telefono: null,
                email: "anterior@cmvalparaiso.cl",
                estado: true,
                encargos: []
            } as never);
            vi.mocked(prisma.usuario.update).mockResolvedValue({ id: "usuario-2" } as never);

            const resultado = await editarUsuario(initialActionState, formularioUsuario("NUEVO@CMVALPARAISO.CL"));

            expect(resultado.ok, resultado.message).toBe(true);
            expect(operaciones).toEqual([
                "iniciar transacción",
                "actualizar usuario",
                "eliminar encargos",
                "leer sesiones",
                "revocar sesion-a",
                "revocar sesion-b",
                "confirmar transacción"
            ]);
            expect(clienteTransaccional.sesionUsuario.findMany).toHaveBeenCalledWith({
                where: { usuarioId: "usuario-2", revocadaEn: null },
                select: { id: true }
            });
            expect(clienteTransaccional.sesionUsuario.updateMany).toHaveBeenNthCalledWith(1, {
                where: { id: "sesion-a", usuarioId: "usuario-2", revocadaEn: null },
                data: {
                    revocadaEn: expect.any(Date),
                    motivoRevocacion: "cambio_correo",
                    claveCierre: null
                }
            });
            expect(clienteTransaccional.sesionUsuario.updateMany).toHaveBeenNthCalledWith(2, {
                where: { id: "sesion-b", usuarioId: "usuario-2", revocadaEn: null },
                data: expect.objectContaining({ motivoRevocacion: "cambio_correo" })
            });
            expect(prisma.usuario.update).not.toHaveBeenCalled();
            expect(prisma.sesionUsuario.updateMany).not.toHaveBeenCalled();
            expect(AuditLogger.logWithClient).toHaveBeenNthCalledWith(1, clienteTransaccional, {
                usuarioId: "admin-1",
                accion: "revocar",
                entidad: "SesionUsuario",
                entidadId: "sesion-a",
                detalle: { motivo: "cambio_correo" }
            });
            expect(AuditLogger.logWithClient).toHaveBeenNthCalledWith(2, clienteTransaccional, {
                usuarioId: "admin-1",
                accion: "revocar",
                entidad: "SesionUsuario",
                entidadId: "sesion-b",
                detalle: { motivo: "cambio_correo" }
            });
            expect(AuditLogger.logWithClient).toHaveBeenNthCalledWith(3, clienteTransaccional, {
                usuarioId: "admin-1",
                centroId: "centro-1",
                accion: "actualizar",
                entidad: "Usuario",
                entidadId: "usuario-2",
                detalle: expect.objectContaining({ cambios: expect.any(Object) })
            });
            expect(AuditLogger.log).not.toHaveBeenCalled();
        });

        it("revierte usuario, encargos, sesiones y auditorías si falla el log general", async () => {
            const estado = {
                email: "anterior@cmvalparaiso.cl",
                encargos: 1,
                sesionesRevocadas: 0,
                logs: 0
            };
            const estadoInicial = { ...estado };
            const clienteTransaccional = {
                usuario: {
                    update: vi.fn(async (argumentos: { data: { email: string } }) => {
                        estado.email = argumentos.data.email;
                        return { id: "usuario-2" };
                    })
                },
                encargadosBodega: {
                    deleteMany: vi.fn(async () => {
                        estado.encargos = 0;
                        return { count: 1 };
                    }),
                    createMany: vi.fn()
                },
                sesionUsuario: {
                    findMany: vi.fn(async () => [{ id: "sesion-a" }]),
                    updateMany: vi.fn(async () => {
                        estado.sesionesRevocadas += 1;
                        return { count: 1 };
                    })
                }
            };
            const logWithClient = vi.mocked(AuditLogger.logWithClient);
            logWithClient.mockImplementationOnce(async (_cliente, input) => {
                if (input.entidad === "SesionUsuario") {
                    estado.logs += 1;
                    return;
                }
                throw new Error("se esperaba primero el log de sesión");
            }).mockRejectedValueOnce(new Error("falló el log general"));
            vi.mocked(prisma.$transaction).mockImplementationOnce(async (callback) => {
                try {
                    return await callback(clienteTransaccional as never);
                } catch (error) {
                    Object.assign(estado, estadoInicial);
                    throw error;
                }
            });
            vi.mocked(prisma.usuario.findUnique).mockResolvedValue({
                id: "usuario-2",
                nombre: "Usuario",
                apPaterno: "Prueba",
                apMaterno: null,
                rolId: "R07",
                centroId: "centro-1",
                bodegaId: null,
                telefono: null,
                email: estado.email,
                estado: true,
                encargos: [{ bodegaId: "bodega-1" }]
            } as never);

            const resultado = await editarUsuario(initialActionState, formularioUsuario("NUEVO@CMVALPARAISO.CL"));

            expect(resultado).toEqual({ ok: false, message: "falló el log general" });
            expect(estado).toEqual(estadoInicial);
            expect(logWithClient).toHaveBeenCalledTimes(2);
            expect(AuditLogger.log).not.toHaveBeenCalled();
        });

        it("no revoca sesiones al editar campos distintos del correo", async () => {
            vi.mocked(prisma.usuario.findUnique).mockResolvedValue({
                id: "usuario-2",
                nombre: "Usuario",
                apPaterno: "Prueba",
                apMaterno: null,
                rolId: "R07",
                centroId: "centro-1",
                bodegaId: null,
                telefono: null,
                email: "usuario@cmvalparaiso.cl",
                estado: true,
                encargos: []
            } as never);
            vi.mocked(prisma.usuario.update).mockResolvedValue({ id: "usuario-2" } as never);

            const resultado = await editarUsuario(
                initialActionState,
                formularioUsuario("USUARIO@CMVALPARAISO.CL", "Usuario Renombrado")
            );

            expect(resultado.ok, resultado.message).toBe(true);
            expect(prisma.usuario.update).toHaveBeenCalledWith({
                where: { id: "usuario-2" },
                data: expect.objectContaining({
                    nombre: "Usuario Renombrado",
                    email: "usuario@cmvalparaiso.cl"
                })
            });
            expect(prisma.sesionUsuario.updateMany).not.toHaveBeenCalled();
        });

        it("propaga el error de revocación y revierte la transacción administrativa", async () => {
            const estado = {
                email: "anterior@cmvalparaiso.cl",
                sesionesRevocadas: 0
            };
            const estadoInicial = { ...estado };
            let huboRollback = false;
            const clienteTransaccional = {
                usuario: {
                    update: vi.fn(async (argumentos: { data: { email: string } }) => {
                        estado.email = argumentos.data.email;
                        return { id: "usuario-2" };
                    })
                },
                encargadosBodega: {
                    deleteMany: vi.fn(async () => ({ count: 0 })),
                    createMany: vi.fn()
                },
                sesionUsuario: {
                    findMany: vi.fn(async () => [{ id: "sesion-a" }]),
                    updateMany: vi.fn(async () => {
                        estado.sesionesRevocadas = 2;
                        throw new Error("falló la revocación");
                    })
                }
            };
            vi.mocked(prisma.$transaction).mockImplementationOnce(async (callback) => {
                try {
                    return await callback(clienteTransaccional as never);
                } catch (error) {
                    estado.email = estadoInicial.email;
                    estado.sesionesRevocadas = estadoInicial.sesionesRevocadas;
                    huboRollback = true;
                    throw error;
                }
            });
            vi.mocked(prisma.usuario.findUnique).mockResolvedValue({
                id: "usuario-2",
                nombre: "Usuario",
                apPaterno: "Prueba",
                apMaterno: null,
                rolId: "R07",
                centroId: "centro-1",
                bodegaId: null,
                telefono: null,
                email: estado.email,
                estado: true,
                encargos: []
            } as never);

            const resultado = await editarUsuario(initialActionState, formularioUsuario("NUEVO@CMVALPARAISO.CL"));

            expect(resultado).toEqual({ ok: false, message: "falló la revocación" });
            expect(huboRollback).toBe(true);
            expect(estado).toEqual(estadoInicial);
            expect(prisma.usuario.update).not.toHaveBeenCalled();
            expect(prisma.sesionUsuario.updateMany).not.toHaveBeenCalled();
        });
    });
});
