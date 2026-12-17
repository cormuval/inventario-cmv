import { beforeEach, describe, expect, it, vi } from "vitest";

import { DURACION_SESION_SEGUNDOS, INACTIVIDAD_SESION_SEGUNDOS, INTERVALO_REGISTRO_ACTIVIDAD_SEGUNDOS } from "@/config/auth";
import { prisma } from "@/shared/lib/prisma";
import { AuditLogger } from "@/shared/lib/logger";
import {
    crearSesionPersistente,
    obtenerSesionPersistente,
    revocarSesionPersistente,
    revocarSesionPersistenteSiExpirada,
    validarYRenovarSesion
} from "@/modules/auth/lib/sesion-persistente";

vi.mock("@/shared/lib/prisma", () => ({
    prisma: {
        $transaction: vi.fn(),
        sesionUsuario: {
            create: vi.fn(),
            findUnique: vi.fn(),
            updateMany: vi.fn()
        }
    }
}));

vi.mock("@/shared/lib/logger", () => ({
    AuditLogger: { log: vi.fn(), logWithClient: vi.fn() }
}));

interface SesionMock {
    id: string;
    usuarioId: string;
    creadaEn: Date;
    ultimaActividad: Date;
    expiraEn: Date;
    revocadaEn: Date | null;
    motivoRevocacion: "inactividad" | "duracion_maxima" | null;
    claveCierre: string | null;
}

const AHORA = new Date("2026-12-16T12:00:00.000Z");
const USUARIO_ID = "usuario-1";
const SESION_ID = "sesion-1";

function crearSesionMock(overrides: Partial<SesionMock> = {}): SesionMock {
    return {
        id: SESION_ID,
        usuarioId: USUARIO_ID,
        creadaEn: new Date(AHORA.getTime() - 60_000),
        ultimaActividad: new Date(AHORA.getTime() - 2 * 60_000),
        expiraEn: new Date(AHORA.getTime() + 6 * 60 * 60_000),
        revocadaEn: null,
        motivoRevocacion: null,
        claveCierre: null,
        ...overrides
    };
}

function simularTransaccion(tx: Record<string, unknown>): void {
    vi.mocked(prisma.$transaction).mockImplementation(
        (async (callback: (cliente: unknown) => Promise<unknown>) => callback(tx)) as never
    );
}

describe("sesiones persistentes individuales", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("crea una sesión con expiración absoluta a ocho horas", async () => {
        const creada = crearSesionMock({
            creadaEn: AHORA,
            ultimaActividad: AHORA,
            expiraEn: new Date(AHORA.getTime() + DURACION_SESION_SEGUNDOS * 1_000)
        });
        const create = vi.fn().mockResolvedValue(creada);
        simularTransaccion({ sesionUsuario: { create } });

        const resultado = await crearSesionPersistente(USUARIO_ID, AHORA);

        expect(create).toHaveBeenCalledWith({
            data: {
                usuarioId: USUARIO_ID,
                creadaEn: AHORA,
                ultimaActividad: AHORA,
                expiraEn: creada.expiraEn
            }
        });
        expect(resultado).toEqual({
            id: SESION_ID,
            usuarioId: USUARIO_ID,
            ultimaActividad: AHORA,
            expiraEn: creada.expiraEn
        });
        expect(AuditLogger.logWithClient).toHaveBeenCalledWith(expect.anything(), {
            usuarioId: USUARIO_ID,
            accion: "iniciar",
            entidad: "SesionUsuario",
            entidadId: SESION_ID
        });
    });

    it("lee el estado completo sin renovarlo para confirmar una expiración", async () => {
        const sesion = crearSesionMock();
        vi.mocked(prisma.sesionUsuario.findUnique).mockResolvedValue(sesion as never);

        await expect(obtenerSesionPersistente(SESION_ID)).resolves.toEqual({
            id: sesion.id,
            usuarioId: sesion.usuarioId,
            ultimaActividad: sesion.ultimaActividad,
            expiraEn: sesion.expiraEn,
            revocadaEn: sesion.revocadaEn,
            motivoRevocacion: sesion.motivoRevocacion,
            claveCierre: sesion.claveCierre
        });
        expect(prisma.sesionUsuario.findUnique).toHaveBeenCalledWith({
            where: { id: SESION_ID },
            select: {
                id: true,
                usuarioId: true,
                ultimaActividad: true,
                expiraEn: true,
                revocadaEn: true,
                motivoRevocacion: true,
                claveCierre: true
            }
        });
    });

    it("revoca solo cuando la guarda atómica confirma inactividad o expiración", async () => {
        const updateMany = vi.fn().mockResolvedValue({ count: 0 });

        simularTransaccion({ sesionUsuario: { updateMany } });

        await expect(
            revocarSesionPersistenteSiExpirada(SESION_ID, USUARIO_ID, AHORA)
        ).resolves.toBe(false);

        expect(updateMany).toHaveBeenCalledWith({
            where: {
                id: SESION_ID,
                usuarioId: USUARIO_ID,
                revocadaEn: null,
                OR: [
                    { expiraEn: { lte: AHORA } },
                    {
                        ultimaActividad: {
                            lte: new Date(AHORA.getTime() - INACTIVIDAD_SESION_SEGUNDOS * 1_000)
                        }
                    }
                ]
            },
            data: { revocadaEn: AHORA, motivoRevocacion: "inactividad", claveCierre: null }
        });

        updateMany.mockResolvedValue({ count: 1 });
        await expect(
            revocarSesionPersistenteSiExpirada(SESION_ID, USUARIO_ID, AHORA, "duracion_maxima")
        ).resolves.toBe(true);
    });

    it("persiste el motivo real en la misma guarda atómica de expiración", async () => {
        const updateMany = vi.fn().mockResolvedValue({ count: 1 });
        simularTransaccion({ sesionUsuario: { updateMany } });

        await expect(
            revocarSesionPersistenteSiExpirada(SESION_ID, USUARIO_ID, AHORA, "inactividad")
        ).resolves.toBe(true);

        expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
            data: {
                revocadaEn: AHORA,
                motivoRevocacion: "inactividad",
                claveCierre: null
            }
        }));
    });

    it("persiste la clave de propiedad junto con el motivo de expiración", async () => {
        const updateMany = vi.fn().mockResolvedValue({ count: 1 });
        simularTransaccion({ sesionUsuario: { updateMany } });

        await expect(
            revocarSesionPersistenteSiExpirada(
                SESION_ID,
                USUARIO_ID,
                AHORA,
                "duracion_maxima",
                "cierre-ganador"
            )
        ).resolves.toBe(true);

        expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
            data: {
                revocadaEn: AHORA,
                motivoRevocacion: "duracion_maxima",
                claveCierre: "cierre-ganador"
            }
        }));
    });

    it("audita solo la transición de expiración que gana la guarda atómica", async () => {
        const updateMany = vi.fn().mockResolvedValue({ count: 1 });
        simularTransaccion({ sesionUsuario: { updateMany } });

        await expect(
            revocarSesionPersistenteSiExpirada(
                SESION_ID,
                USUARIO_ID,
                AHORA,
                "duracion_maxima",
                "clave-privada-no-auditable"
            )
        ).resolves.toBe(true);

        expect(AuditLogger.logWithClient).toHaveBeenCalledTimes(1);
        expect(AuditLogger.logWithClient).toHaveBeenCalledWith(expect.anything(), {
            usuarioId: USUARIO_ID,
            accion: "revocar",
            entidad: "SesionUsuario",
            entidadId: SESION_ID,
            detalle: { motivo: "duracion_maxima" }
        });
        expect(AuditLogger.logWithClient).not.toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ detalle: expect.stringContaining("clave-privada") })
        );

        vi.mocked(AuditLogger.logWithClient).mockClear();
        updateMany.mockResolvedValue({ count: 0 });

        await expect(
            revocarSesionPersistenteSiExpirada(
                SESION_ID,
                USUARIO_ID,
                AHORA,
                "duracion_maxima",
                "reintento"
            )
        ).resolves.toBe(false);

        expect(AuditLogger.logWithClient).not.toHaveBeenCalled();
    });

    it("audita la primera revocación manual y no los reintentos", async () => {
        const updateMany = vi.fn()
            .mockResolvedValueOnce({ count: 1 })
            .mockResolvedValueOnce({ count: 0 });
        simularTransaccion({ sesionUsuario: { updateMany } });

        await expect(
            revocarSesionPersistente(SESION_ID, USUARIO_ID, "manual")
        ).resolves.toBe(true);
        await expect(
            revocarSesionPersistente(SESION_ID, USUARIO_ID, "manual")
        ).resolves.toBe(false);

        expect(AuditLogger.logWithClient).toHaveBeenCalledTimes(1);
        expect(AuditLogger.logWithClient).toHaveBeenCalledWith(expect.anything(), {
            usuarioId: USUARIO_ID,
            accion: "revocar",
            entidad: "SesionUsuario",
            entidadId: SESION_ID,
            detalle: { motivo: "manual" }
        });
    });

    it("mantiene transición y auditoría de inicio en la misma transacción", async () => {
        const create = vi.fn().mockResolvedValue(crearSesionMock({
            creadaEn: AHORA,
            ultimaActividad: AHORA,
            expiraEn: new Date(AHORA.getTime() + DURACION_SESION_SEGUNDOS * 1_000)
        }));
        const logWithClient = vi.mocked(AuditLogger.logWithClient);
        const clienteTransaccional = { sesionUsuario: { create } };
        simularTransaccion(clienteTransaccional);

        await crearSesionPersistente(USUARIO_ID, AHORA);

        expect(logWithClient).toHaveBeenCalledWith(clienteTransaccional, {
            usuarioId: USUARIO_ID,
            accion: "iniciar",
            entidad: "SesionUsuario",
            entidadId: SESION_ID
        });
        expect(AuditLogger.log).not.toHaveBeenCalled();
    });

    it("audita una sola vez cada inicio persistido en llamadas concurrentes", async () => {
        let secuencia = 0;
        const inicios: string[] = [];
        vi.mocked(AuditLogger.logWithClient).mockImplementation(async (_cliente, input) => {
            if (input.accion === "iniciar" && input.entidadId) {
                inicios.push(input.entidadId);
            }
        });
        vi.mocked(prisma.$transaction).mockImplementation(
            (async (callback: (cliente: unknown) => Promise<unknown>) => {
                const id = `sesion-concurrente-${++secuencia}`;
                const cliente = {
                    sesionUsuario: {
                        create: vi.fn().mockResolvedValue(crearSesionMock({ id }))
                    }
                };
                return callback(cliente);
            }) as never
        );

        const resultados = await Promise.all([
            crearSesionPersistente(USUARIO_ID, AHORA),
            crearSesionPersistente(USUARIO_ID, AHORA)
        ]);

        expect(resultados.map(({ id }) => id)).toEqual([
            "sesion-concurrente-1",
            "sesion-concurrente-2"
        ]);
        expect(inicios).toEqual([
            "sesion-concurrente-1",
            "sesion-concurrente-2"
        ]);
        expect(new Set(inicios).size).toBe(inicios.length);
    });

    it("con un retry de la transacción conserva un solo inicio comprometido", async () => {
        let intento = 0;
        let auditoriasDelIntento: string[] = [];
        let auditoriasComprometidas: string[] = [];
        const create = vi.fn().mockResolvedValue(crearSesionMock({ id: "sesion-reintentada" }));
        vi.mocked(AuditLogger.logWithClient).mockImplementation(async (_cliente, input) => {
            if (input.accion === "iniciar" && input.entidadId) {
                auditoriasDelIntento.push(input.entidadId);
            }
        });
        vi.mocked(prisma.$transaction).mockImplementation(
            (async (callback: (cliente: unknown) => Promise<unknown>) => {
                const cliente = { sesionUsuario: { create } };
                intento += 1;
                auditoriasDelIntento = [];
                const resultado = await callback(cliente);

                if (intento === 1) {
                    // El primer intento se revierte junto con su log; Prisma reejecuta el callback.
                    auditoriasDelIntento = [];
                    intento += 1;
                    auditoriasDelIntento = [];
                    const reintento = await callback(cliente);
                    auditoriasComprometidas = [...auditoriasDelIntento];
                    return reintento;
                }

                auditoriasComprometidas = [...auditoriasDelIntento];
                return resultado;
            }) as never
        );

        await expect(crearSesionPersistente(USUARIO_ID, AHORA)).resolves.toMatchObject({
            id: "sesion-reintentada"
        });

        expect(create).toHaveBeenCalledTimes(2);
        expect(auditoriasComprometidas).toEqual(["sesion-reintentada"]);
    });

    it("con dos revocaciones simultáneas solo el ganador escribe auditoría en su transacción", async () => {
        let ganada = false;
        const logWithClient = vi.mocked(AuditLogger.logWithClient);
        vi.mocked(prisma.$transaction).mockImplementation(
            (async (callback: (cliente: unknown) => Promise<unknown>) => {
                const cliente = {
                    sesionUsuario: {
                        updateMany: vi.fn(async () => {
                            if (ganada) {
                                return { count: 0 };
                            }
                            ganada = true;
                            return { count: 1 };
                        })
                    }
                };
                return callback(cliente);
            }) as never
        );

        const resultados = await Promise.all([
            revocarSesionPersistente(SESION_ID, USUARIO_ID, "manual", AHORA),
            revocarSesionPersistente(SESION_ID, USUARIO_ID, "manual", AHORA)
        ]);

        expect(resultados).toEqual([true, false]);
        expect(logWithClient).toHaveBeenCalledTimes(1);
        expect(AuditLogger.log).not.toHaveBeenCalled();
    });

    it("revierte la revocación si falla la auditoría dentro de la transacción", async () => {
        let revocada = false;
        const clienteTransaccional = {
            sesionUsuario: {
                updateMany: vi.fn(async () => {
                    revocada = true;
                    return { count: 1 };
                })
            }
        };
        vi.mocked(AuditLogger.logWithClient).mockRejectedValueOnce(new Error("falló auditoría"));
        vi.mocked(prisma.$transaction).mockImplementationOnce(async (callback) => {
            try {
                return await callback(clienteTransaccional as never);
            } catch (error) {
                revocada = false;
                throw error;
            }
        });

        await expect(
            revocarSesionPersistente(SESION_ID, USUARIO_ID, "manual", AHORA)
        ).rejects.toThrow("falló auditoría");
        expect(revocada).toBe(false);
    });

    it("revierte la creación si falla la auditoría de inicio", async () => {
        let creada = false;
        const clienteTransaccional = {
            sesionUsuario: {
                create: vi.fn(async () => {
                    creada = true;
                    return crearSesionMock({
                        creadaEn: AHORA,
                        ultimaActividad: AHORA,
                        expiraEn: new Date(AHORA.getTime() + DURACION_SESION_SEGUNDOS * 1_000)
                    });
                })
            }
        };
        vi.mocked(AuditLogger.logWithClient).mockRejectedValueOnce(new Error("falló auditoría"));
        vi.mocked(prisma.$transaction).mockImplementationOnce(async (callback) => {
            try {
                return await callback(clienteTransaccional as never);
            } catch (error) {
                creada = false;
                throw error;
            }
        });

        await expect(crearSesionPersistente(USUARIO_ID, AHORA)).rejects.toThrow("falló auditoría");
        expect(creada).toBe(false);
    });

    it("renueva una sesión válida cuando han pasado al menos sesenta segundos", async () => {
        const inicial = crearSesionMock();
        const updateMany = vi.fn().mockResolvedValue({ count: 1 });
        simularTransaccion({
            sesionUsuario: {
                findUnique: vi.fn().mockResolvedValue(inicial),
                updateMany
            }
        });

        const resultado = await validarYRenovarSesion(SESION_ID, USUARIO_ID, { ahora: AHORA });

        expect(updateMany).toHaveBeenCalledWith({
            where: expect.objectContaining({
                id: SESION_ID,
                usuarioId: USUARIO_ID,
                revocadaEn: null,
                expiraEn: { gt: AHORA },
                ultimaActividad: {
                    gt: new Date(AHORA.getTime() - INACTIVIDAD_SESION_SEGUNDOS * 1_000),
                    lte: new Date(AHORA.getTime() - INTERVALO_REGISTRO_ACTIVIDAD_SEGUNDOS * 1_000)
                }
            }),
            data: { ultimaActividad: AHORA }
        });
        expect(resultado).toEqual({
            id: SESION_ID,
            usuarioId: USUARIO_ID,
            ultimaActividad: AHORA,
            expiraEn: inicial.expiraEn
        });
    });

    it("no escribe antes del intervalo mínimo de actividad", async () => {
        const inicial = crearSesionMock({
            ultimaActividad: new Date(AHORA.getTime() - (INTERVALO_REGISTRO_ACTIVIDAD_SEGUNDOS * 1_000 - 1))
        });
        const updateMany = vi.fn();
        simularTransaccion({
            sesionUsuario: {
                findUnique: vi.fn().mockResolvedValue(inicial),
                updateMany
            }
        });

        const resultado = await validarYRenovarSesion(SESION_ID, USUARIO_ID, { ahora: AHORA });

        expect(updateMany).not.toHaveBeenCalled();
        expect(resultado).toEqual({
            id: inicial.id,
            usuarioId: inicial.usuarioId,
            ultimaActividad: inicial.ultimaActividad,
            expiraEn: inicial.expiraEn
        });
    });

    it("renueva exactamente al alcanzar los sesenta segundos", async () => {
        const inicial = crearSesionMock({
            ultimaActividad: new Date(AHORA.getTime() - INTERVALO_REGISTRO_ACTIVIDAD_SEGUNDOS * 1_000)
        });
        const updateMany = vi.fn().mockResolvedValue({ count: 1 });
        simularTransaccion({
            sesionUsuario: {
                findUnique: vi.fn().mockResolvedValue(inicial),
                updateMany
            }
        });

        await validarYRenovarSesion(SESION_ID, USUARIO_ID, { ahora: AHORA });

        expect(updateMany).toHaveBeenCalledTimes(1);
    });

    it("permite validar sin renovar cuando renovar es false", async () => {
        const inicial = crearSesionMock({
            ultimaActividad: new Date(AHORA.getTime() - 2 * 60_000)
        });
        const updateMany = vi.fn();
        simularTransaccion({
            sesionUsuario: {
                findUnique: vi.fn().mockResolvedValue(inicial),
                updateMany
            }
        });

        const resultado = await validarYRenovarSesion(SESION_ID, USUARIO_ID, {
            renovar: false,
            ahora: AHORA
        });

        expect(updateMany).not.toHaveBeenCalled();
        expect(resultado?.ultimaActividad).toEqual(inicial.ultimaActividad);
    });

    it.each([
        ["revocada", { revocadaEn: new Date(AHORA.getTime() - 1_000) }],
        ["expirada absolutamente", { expiraEn: AHORA }],
        ["inactiva durante treinta minutos", {
            ultimaActividad: new Date(AHORA.getTime() - INACTIVIDAD_SESION_SEGUNDOS * 1_000)
        }]
    ])("rechaza una sesión %s", async (_caso, overrides) => {
        const findUnique = vi.fn().mockResolvedValue(crearSesionMock(overrides));
        const updateMany = vi.fn();
        simularTransaccion({ sesionUsuario: { findUnique, updateMany } });

        await expect(
            validarYRenovarSesion(SESION_ID, USUARIO_ID, { ahora: AHORA })
        ).resolves.toBeNull();
        expect(updateMany).not.toHaveBeenCalled();
    });

    it("rechaza una sesión inexistente y una sesión de otro usuario", async () => {
        const findUnique = vi.fn()
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce(crearSesionMock({ usuarioId: "otro-usuario" }));
        simularTransaccion({ sesionUsuario: { findUnique, updateMany: vi.fn() } });

        await expect(validarYRenovarSesion(SESION_ID, USUARIO_ID, { ahora: AHORA })).resolves.toBeNull();
        await expect(validarYRenovarSesion(SESION_ID, USUARIO_ID, { ahora: AHORA })).resolves.toBeNull();
    });

    it("vuelve a leer después de perder la carrera y no revive una sesión vencida en el corte", async () => {
        const inicial = crearSesionMock({
            ultimaActividad: new Date(AHORA.getTime() - (INACTIVIDAD_SESION_SEGUNDOS * 1_000 - 1_000))
        });
        const findUnique = vi.fn()
            .mockResolvedValueOnce(inicial)
            .mockResolvedValueOnce(inicial);
        const updateMany = vi.fn().mockResolvedValue({ count: 0 });
        simularTransaccion({ sesionUsuario: { findUnique, updateMany } });
        vi.mocked(prisma.sesionUsuario.findUnique).mockResolvedValue(
            crearSesionMock({
                ultimaActividad: new Date(AHORA.getTime() - INACTIVIDAD_SESION_SEGUNDOS * 1_000)
            }) as never
        );

        await expect(validarYRenovarSesion(SESION_ID, USUARIO_ID, { ahora: AHORA })).resolves.toBeNull();
        expect(findUnique).toHaveBeenCalledTimes(1);
        expect(prisma.sesionUsuario.findUnique).toHaveBeenCalledWith({ where: { id: SESION_ID } });
    });

    it("maneja dos solicitudes simultáneas con la misma actividad antigua mediante la guarda atómica", async () => {
        const actividadAntigua = new Date(AHORA.getTime() - 2 * 60_000);
        const inicial = crearSesionMock({ ultimaActividad: actividadAntigua });
        const findUnique = vi.fn().mockResolvedValue(inicial);
        let actualizada = false;
        const updateMany = vi.fn().mockImplementation(async () => {
            if (actualizada) {
                return { count: 0 };
            }

            actualizada = true;
            return { count: 1 };
        });
        simularTransaccion({ sesionUsuario: { findUnique, updateMany } });
        vi.mocked(prisma.sesionUsuario.findUnique).mockResolvedValue(
            crearSesionMock({ ultimaActividad: AHORA }) as never
        );

        const resultados = await Promise.all([
            validarYRenovarSesion(SESION_ID, USUARIO_ID, { ahora: AHORA }),
            validarYRenovarSesion(SESION_ID, USUARIO_ID, { ahora: AHORA })
        ]);

        expect(resultados).toEqual([
            expect.objectContaining({ ultimaActividad: AHORA }),
            expect.objectContaining({ ultimaActividad: AHORA })
        ]);

        expect(updateMany).toHaveBeenCalledTimes(2);
        expect(updateMany).toHaveBeenNthCalledWith(2, {
            where: expect.objectContaining({
                ultimaActividad: {
                    gt: new Date(AHORA.getTime() - INACTIVIDAD_SESION_SEGUNDOS * 1_000),
                    lte: new Date(AHORA.getTime() - INTERVALO_REGISTRO_ACTIVIDAD_SEGUNDOS * 1_000)
                }
            }),
            data: { ultimaActividad: AHORA }
        });
    });

    it("revoca una sesión y limita la operación al usuario cuando se proporciona", async () => {
        const updateMany = vi.fn().mockResolvedValue({ count: 1 });
        simularTransaccion({ sesionUsuario: { updateMany } });

        await revocarSesionPersistente(SESION_ID, USUARIO_ID);

        expect(updateMany).toHaveBeenCalledWith({
            where: { id: SESION_ID, usuarioId: USUARIO_ID, revocadaEn: null },
            data: { revocadaEn: expect.any(Date), motivoRevocacion: "manual", claveCierre: null }
        });
    });

    it("puede revocar sin filtro de usuario cuando no se proporciona", async () => {
        const updateMany = vi.fn().mockResolvedValue({ count: 1 });
        simularTransaccion({ sesionUsuario: { updateMany } });

        await revocarSesionPersistente(SESION_ID);

        expect(updateMany).toHaveBeenCalledWith({
            where: { id: SESION_ID, revocadaEn: null },
            data: { revocadaEn: expect.any(Date), motivoRevocacion: "manual", claveCierre: null }
        });
    });

    it("mantiene el filtro de usuario cuando se proporciona una cadena vacía", async () => {
        const updateMany = vi.fn().mockResolvedValue({ count: 1 });
        simularTransaccion({ sesionUsuario: { updateMany } });

        await revocarSesionPersistente(SESION_ID, "");

        expect(updateMany).toHaveBeenCalledWith({
            where: { id: SESION_ID, usuarioId: "", revocadaEn: null },
            data: { revocadaEn: expect.any(Date), motivoRevocacion: "manual", claveCierre: null }
        });
    });
});
