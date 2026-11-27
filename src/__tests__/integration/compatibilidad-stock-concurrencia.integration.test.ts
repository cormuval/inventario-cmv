import { Prisma, PrismaClient, type TipoBodega } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// callbacks transaccionales de producción
import { actualizarBodegaTransaccional } from "@/modules/mantenedores/utils/bodega-transaccional";
import { crearOrdenEntradaTransaccional } from "@/modules/orden-entrada/utils/orden-entrada-transaccional";
import { confirmarRecepcionPrestamoTransaccional } from "@/modules/orden-entrada/utils/recepcion-prestamo-transaccional";
import {
    anularPrestamoTransaccional,
    crearOrdenSalidaTransaccional
} from "@/modules/orden-salida/utils/orden-salida-transaccional";

const databaseUrl = process.env.DATABASE_URL;

if (process.env.STOCK_INTEGRATION_TESTS !== "1" || !databaseUrl || databaseUrl.includes(":3308/")) {
    throw new Error("La suite de concurrencia requiere el runner dedicado y nunca puede usar la base local del puerto 3308.");
}

const movimientoDb = new PrismaClient({ datasourceUrl: databaseUrl });
const reclasificacionDb = new PrismaClient({ datasourceUrl: databaseUrl });
const fechaCaducidad = new Date("2030-06-30T00:00:00.000Z");
const transactionOptions = { maxWait: 5_000, timeout: 20_000 } as const;

interface Deferred<T> {
    promise: Promise<T>;
    resolve: (value: T | PromiseLike<T>) => void;
    reject: (reason?: unknown) => void;
}

interface EscenarioBase {
    centroOrigenId: string;
    centroDestinoId: string;
    bodegaUnoId: string;
    bodegaDosId: string;
    usuarioId: string;
    productoClinicoId: number;
}

interface ResultadoCompetencia<TPrimary, TSecondary> {
    estadoSecundariaMientrasPrimariaRetiene: "pending" | "settled";
    primaria: PromiseSettledResult<TPrimary>;
    secundaria: PromiseSettledResult<TSecondary>;
}

function deferred<T>(): Deferred<T> {
    let resolve!: Deferred<T>["resolve"];
    let reject!: Deferred<T>["reject"];
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });

    return { promise, resolve, reject };
}

async function estadoTras<T>(promise: Promise<T>, milliseconds = 250): Promise<"pending" | "settled"> {
    return Promise.race([
        promise.then(
            () => "settled" as const,
            () => "settled" as const
        ),
        new Promise<"pending">((resolve) => setTimeout(() => resolve("pending"), milliseconds))
    ]);
}

async function competirConPrimariaRetenida<TPrimary, TSecondary>(
    primaryClient: PrismaClient,
    primaryOperation: (tx: Prisma.TransactionClient) => Promise<TPrimary>,
    secondaryClient: PrismaClient,
    secondaryOperation: (tx: Prisma.TransactionClient) => Promise<TSecondary>
): Promise<ResultadoCompetencia<TPrimary, TSecondary>> {
    const primaryReady = deferred<void>();
    const releasePrimary = deferred<void>();
    const secondaryStarted = deferred<void>();

    const primaryPromise = primaryClient.$transaction(async (tx) => {
        const result = await primaryOperation(tx);
        primaryReady.resolve();
        await releasePrimary.promise;
        return result;
    }, transactionOptions);

    await primaryReady.promise;

    const secondaryPromise = secondaryClient.$transaction(async (tx) => {
        secondaryStarted.resolve();
        return secondaryOperation(tx);
    }, transactionOptions);
    await secondaryStarted.promise;

    const estadoSecundariaMientrasPrimariaRetiene = await estadoTras(secondaryPromise);
    releasePrimary.resolve();
    const [primaria, secundaria] = await Promise.allSettled([primaryPromise, secondaryPromise]);

    return { estadoSecundariaMientrasPrimariaRetiene, primaria, secundaria };
}

function expectRejectedWith(result: PromiseSettledResult<unknown>, message: string): void {
    expect(result.status).toBe("rejected");
    if (result.status === "rejected") {
        expect(result.reason).toBeInstanceOf(Error);
        expect((result.reason as Error).message).toBe(message);
    }
}

async function limpiarBase(): Promise<void> {
    await movimientoDb.ordenEntradaDetalle.deleteMany();
    await movimientoDb.ordenSalidaDetalle.deleteMany();
    await movimientoDb.ordenEntrada.deleteMany();
    await movimientoDb.ordenSalida.deleteMany();
    await movimientoDb.stock.deleteMany();
    await movimientoDb.log.deleteMany();
    await movimientoDb.encargadosBodega.deleteMany();
    await movimientoDb.usuario.deleteMany();
    await movimientoDb.bodega.deleteMany();
    await movimientoDb.centro.deleteMany();
    await movimientoDb.producto.deleteMany();
    await movimientoDb.rol.deleteMany();
}

async function crearEscenarioBase(): Promise<EscenarioBase> {
    const rol = await movimientoDb.rol.create({
        data: { id: "rol-integracion", descripcion: "Integración" }
    });
    const centroOrigen = await movimientoDb.centro.create({
        data: { id: "centro-origen", nombre: "Centro Origen", estado: true }
    });
    const centroDestino = await movimientoDb.centro.create({
        data: { id: "centro-destino", nombre: "Centro Destino", estado: true }
    });
    const bodegaUno = await movimientoDb.bodega.create({
        data: {
            id: "bodega-uno",
            nombre: "Bodega Uno",
            centroId: centroOrigen.id,
            tipo: "CLINICA",
            estado: true
        }
    });
    const bodegaDos = await movimientoDb.bodega.create({
        data: {
            id: "bodega-dos",
            nombre: "Bodega Dos",
            centroId: centroOrigen.id,
            tipo: "CLINICA",
            estado: true
        }
    });
    const usuario = await movimientoDb.usuario.create({
        data: {
            id: "usuario-integracion",
            nombre: "Usuario",
            apPaterno: "Integración",
            rolId: rol.id,
            bodegaId: bodegaUno.id,
            email: "integracion@cmvalparaiso.cl",
            centroId: centroOrigen.id,
            estado: true
        }
    });
    const producto = await movimientoDb.producto.create({
        data: {
            linea: "CLINICO",
            descripcion: "Producto Clínico",
            estado: true
        }
    });

    return {
        centroOrigenId: centroOrigen.id,
        centroDestinoId: centroDestino.id,
        bodegaUnoId: bodegaUno.id,
        bodegaDosId: bodegaDos.id,
        usuarioId: usuario.id,
        productoClinicoId: producto.id
    };
}

function reclasificar(
    tx: Prisma.TransactionClient,
    input: { bodegaId: string; centroId: string; tipo: TipoBodega }
): Promise<void> {
    return actualizarBodegaTransaccional(tx, {
        id: input.bodegaId,
        nombre: `Bodega ${input.tipo}`,
        centroId: input.centroId,
        tipo: input.tipo,
        estado: true
    });
}

function entradaManual(
    tx: Prisma.TransactionClient,
    escenario: EscenarioBase,
    bodegaId = escenario.bodegaUnoId
): Promise<{ id: string }> {
    return crearOrdenEntradaTransaccional(tx, {
        fecha: new Date("2026-11-27T00:00:00.000Z"),
        usuarioId: escenario.usuarioId,
        origen: "Bodega Central",
        guiaDespacho: null,
        centroId: escenario.centroOrigenId,
        bodegaId,
        codigoRecepcion: null,
        detalles: [{
            productoId: escenario.productoClinicoId,
            cantidad: 5,
            lote: "LOTE-ENTRADA",
            fechaCaducidad
        }]
    });
}

function traspaso(
    tx: Prisma.TransactionClient,
    escenario: EscenarioBase,
    bodegaOrigenId: string,
    bodegaDestinoId: string,
    lote = "LOTE-TRASPASO"
): Promise<{ id: string }> {
    return crearOrdenSalidaTransaccional(tx, {
        fecha: new Date("2026-11-27T00:00:00.000Z"),
        usuarioId: escenario.usuarioId,
        bodegaId: bodegaOrigenId,
        bodegaDestinoId,
        tipoSalida: "A otra bodega",
        centroId: escenario.centroOrigenId,
        centroDestinoId: null,
        destino: bodegaDestinoId,
        codigoSalida: null,
        correoDestino: null,
        codigoRecepcion: null,
        estadoPrestamo: null,
        fechaLimiteRecepcion: null,
        advertenciaCaducidadAceptada: false,
        detalles: [{
            productoId: escenario.productoClinicoId,
            cantidad: 1,
            lote,
            fechaCaducidad
        }]
    });
}

async function crearStock(
    escenario: EscenarioBase,
    bodegaId: string,
    cantidadDisponible: number,
    lote: string
): Promise<void> {
    await movimientoDb.stock.create({
        data: {
            productoId: escenario.productoClinicoId,
            bodegaId,
            cantidadDisponible,
            stockMinimo: 0,
            lote,
            fechaCaducidad
        }
    });
}

async function crearPrestamoEnTransito(
    escenario: EscenarioBase,
    input: { bodegaOrigenId: string; bodegaDestinoId?: string | null; codigo: string }
): Promise<{ ordenId: string }> {
    const orden = await movimientoDb.ordenSalida.create({
        data: {
            id: `orden-${input.codigo}`,
            fecha: new Date("2026-11-27T00:00:00.000Z"),
            usuarioId: escenario.usuarioId,
            bodegaId: input.bodegaOrigenId,
            bodegaDestinoId: input.bodegaDestinoId ?? null,
            tipoSalida: "A otros centros",
            centroId: escenario.centroOrigenId,
            centroDestinoId: escenario.centroDestinoId,
            destino: "Centro Destino",
            codigoRecepcion: input.codigo,
            estadoPrestamo: "EN_TRANSITO",
            detalles: {
                create: [{
                    productoId: escenario.productoClinicoId,
                    cantidad: 3,
                    lote: "LOTE-PRESTAMO",
                    fechaCaducidad
                }]
            }
        }
    });

    return { ordenId: orden.id };
}

function recibirPrestamo(
    tx: Prisma.TransactionClient,
    escenario: EscenarioBase,
    ordenId: string,
    bodegaDestinoId: string,
    codigoRecepcion: string
): Promise<void> {
    return confirmarRecepcionPrestamoTransaccional(tx, {
        ordenSalidaId: ordenId,
        centroDestinoId: escenario.centroDestinoId,
        centroOrigenNombre: "Centro Origen",
        bodegaOrigenNombre: "Bodega Origen",
        bodegaDestinoId,
        usuarioReceptorId: escenario.usuarioId,
        codigoRecepcion,
        observacionRecepcion: null,
        detalles: [{
            productoId: escenario.productoClinicoId,
            cantidad: 3,
            lote: "LOTE-PRESTAMO",
            fechaCaducidad
        }]
    });
}

beforeAll(async () => {
    await Promise.all([movimientoDb.$connect(), reclasificacionDb.$connect()]);
});

beforeEach(async () => {
    await limpiarBase();
});

afterAll(async () => {
    await limpiarBase();
    await Promise.all([movimientoDb.$disconnect(), reclasificacionDb.$disconnect()]);
});

describe.sequential("compatibilidad de stock bajo concurrencia MySQL", () => {
    it("ejecuta las carreras sobre MySQL 8.4 real", async () => {
        const versiones = await movimientoDb.$queryRaw<Array<{ version: string }>>(
            Prisma.sql`SELECT VERSION() AS version`
        );

        expect(versiones[0]?.version).toMatch(/^8\.4\./);
    });

    it("entrada manual primero: la reclasificación espera y rechaza el saldo ya confirmado", async () => {
        const escenario = await crearEscenarioBase();

        const resultado = await competirConPrimariaRetenida(
            movimientoDb,
            (tx) => entradaManual(tx, escenario),
            reclasificacionDb,
            (tx) => reclasificar(tx, {
                bodegaId: escenario.bodegaUnoId,
                centroId: escenario.centroOrigenId,
                tipo: "ASEO"
            })
        );

        expect(resultado.estadoSecundariaMientrasPrimariaRetiene).toBe("pending");
        expect(resultado.primaria.status).toBe("fulfilled");
        expectRejectedWith(resultado.secundaria, "El producto no corresponde a una bodega de aseo.");
        const [bodega, stock] = await Promise.all([
            movimientoDb.bodega.findUniqueOrThrow({ where: { id: escenario.bodegaUnoId } }),
            movimientoDb.stock.findFirstOrThrow({ where: { bodegaId: escenario.bodegaUnoId } })
        ]);
        expect({ tipo: bodega.tipo, cantidad: stock.cantidadDisponible }).toEqual({ tipo: "CLINICA", cantidad: 5 });
    });

    it("reclasificación primero: la entrada espera, relee el tipo y rechaza sin escrituras", async () => {
        const escenario = await crearEscenarioBase();

        const resultado = await competirConPrimariaRetenida(
            reclasificacionDb,
            (tx) => reclasificar(tx, {
                bodegaId: escenario.bodegaUnoId,
                centroId: escenario.centroOrigenId,
                tipo: "ASEO"
            }),
            movimientoDb,
            (tx) => entradaManual(tx, escenario)
        );

        expect(resultado.estadoSecundariaMientrasPrimariaRetiene).toBe("pending");
        expect(resultado.primaria.status).toBe("fulfilled");
        expectRejectedWith(resultado.secundaria, "El producto no corresponde a una bodega de aseo.");
        expect(await movimientoDb.bodega.findUniqueOrThrow({ where: { id: escenario.bodegaUnoId } })).toMatchObject({ tipo: "ASEO" });
        expect(await movimientoDb.stock.count()).toBe(0);
        expect(await movimientoDb.ordenEntrada.count()).toBe(0);
    });

    it("traspaso primero: la reclasificación espera y rechaza el stock acreditado", async () => {
        const escenario = await crearEscenarioBase();
        await crearStock(escenario, escenario.bodegaUnoId, 10, "LOTE-TRASPASO");

        const resultado = await competirConPrimariaRetenida(
            movimientoDb,
            (tx) => traspaso(tx, escenario, escenario.bodegaUnoId, escenario.bodegaDosId),
            reclasificacionDb,
            (tx) => reclasificar(tx, {
                bodegaId: escenario.bodegaDosId,
                centroId: escenario.centroOrigenId,
                tipo: "ASEO"
            })
        );

        expect(resultado.estadoSecundariaMientrasPrimariaRetiene).toBe("pending");
        expect(resultado.primaria.status).toBe("fulfilled");
        expectRejectedWith(resultado.secundaria, "El producto no corresponde a una bodega de aseo.");
        const destino = await movimientoDb.stock.findFirstOrThrow({ where: { bodegaId: escenario.bodegaDosId } });
        expect(destino.cantidadDisponible).toBe(1);
        expect(await movimientoDb.bodega.findUniqueOrThrow({ where: { id: escenario.bodegaDosId } })).toMatchObject({ tipo: "CLINICA" });
    });

    it("reclasificación primero: el traspaso espera y rechaza sin descontar el origen", async () => {
        const escenario = await crearEscenarioBase();
        await crearStock(escenario, escenario.bodegaUnoId, 10, "LOTE-TRASPASO");

        const resultado = await competirConPrimariaRetenida(
            reclasificacionDb,
            (tx) => reclasificar(tx, {
                bodegaId: escenario.bodegaDosId,
                centroId: escenario.centroOrigenId,
                tipo: "ASEO"
            }),
            movimientoDb,
            (tx) => traspaso(tx, escenario, escenario.bodegaUnoId, escenario.bodegaDosId)
        );

        expect(resultado.estadoSecundariaMientrasPrimariaRetiene).toBe("pending");
        expect(resultado.primaria.status).toBe("fulfilled");
        expectRejectedWith(resultado.secundaria, "El producto no corresponde a una bodega de aseo.");
        const origen = await movimientoDb.stock.findFirstOrThrow({ where: { bodegaId: escenario.bodegaUnoId } });
        expect(origen.cantidadDisponible).toBe(10);
        expect(await movimientoDb.stock.count({ where: { bodegaId: escenario.bodegaDosId } })).toBe(0);
        expect(await movimientoDb.ordenSalida.count()).toBe(0);
    });

    it("recepción primero: la reclasificación espera y rechaza el stock recibido", async () => {
        const escenario = await crearEscenarioBase();
        const destino = await movimientoDb.bodega.create({
            data: {
                id: "bodega-recepcion",
                nombre: "Bodega Recepción",
                centroId: escenario.centroDestinoId,
                tipo: "CLINICA",
                estado: true
            }
        });
        const prestamo = await crearPrestamoEnTransito(escenario, {
            bodegaOrigenId: escenario.bodegaUnoId,
            bodegaDestinoId: destino.id,
            codigo: "REC0001"
        });

        const resultado = await competirConPrimariaRetenida(
            movimientoDb,
            (tx) => recibirPrestamo(tx, escenario, prestamo.ordenId, destino.id, "REC0001"),
            reclasificacionDb,
            (tx) => reclasificar(tx, {
                bodegaId: destino.id,
                centroId: escenario.centroDestinoId,
                tipo: "ASEO"
            })
        );

        expect(resultado.estadoSecundariaMientrasPrimariaRetiene).toBe("pending");
        expect(resultado.primaria.status).toBe("fulfilled");
        expectRejectedWith(resultado.secundaria, "El producto no corresponde a una bodega de aseo.");
        expect(await movimientoDb.ordenSalida.findUniqueOrThrow({ where: { id: prestamo.ordenId } })).toMatchObject({ estadoPrestamo: "RECEPCIONADO" });
        expect(await movimientoDb.stock.findFirstOrThrow({ where: { bodegaId: destino.id } })).toMatchObject({ cantidadDisponible: 3 });
    });

    it("reclasificación primero: la recepción espera y rechaza atómicamente", async () => {
        const escenario = await crearEscenarioBase();
        const destino = await movimientoDb.bodega.create({
            data: {
                id: "bodega-recepcion",
                nombre: "Bodega Recepción",
                centroId: escenario.centroDestinoId,
                tipo: "CLINICA",
                estado: true
            }
        });
        const prestamo = await crearPrestamoEnTransito(escenario, {
            bodegaOrigenId: escenario.bodegaUnoId,
            bodegaDestinoId: destino.id,
            codigo: "REC0002"
        });

        const resultado = await competirConPrimariaRetenida(
            reclasificacionDb,
            (tx) => reclasificar(tx, {
                bodegaId: destino.id,
                centroId: escenario.centroDestinoId,
                tipo: "ASEO"
            }),
            movimientoDb,
            (tx) => recibirPrestamo(tx, escenario, prestamo.ordenId, destino.id, "REC0002")
        );

        expect(resultado.estadoSecundariaMientrasPrimariaRetiene).toBe("pending");
        expect(resultado.primaria.status).toBe("fulfilled");
        expectRejectedWith(resultado.secundaria, "El producto no corresponde a una bodega de aseo.");
        expect(await movimientoDb.ordenSalida.findUniqueOrThrow({ where: { id: prestamo.ordenId } })).toMatchObject({ estadoPrestamo: "EN_TRANSITO" });
        expect(await movimientoDb.stock.count({ where: { bodegaId: destino.id } })).toBe(0);
        expect(await movimientoDb.ordenEntrada.count()).toBe(0);
    });

    it("reversión después de reclasificar incompatible rechaza sin cambiar estado ni saldos", async () => {
        const escenario = await crearEscenarioBase();
        const prestamo = await crearPrestamoEnTransito(escenario, {
            bodegaOrigenId: escenario.bodegaUnoId,
            codigo: "REV0001"
        });
        await crearStock(escenario, escenario.bodegaUnoId, 0, "LOTE-PRESTAMO");
        await reclasificacionDb.$transaction((tx) => reclasificar(tx, {
            bodegaId: escenario.bodegaUnoId,
            centroId: escenario.centroOrigenId,
            tipo: "ASEO"
        }));

        await expect(movimientoDb.$transaction((tx) => anularPrestamoTransaccional(tx, {
            ordenSalidaId: prestamo.ordenId,
            bodegaId: escenario.bodegaUnoId,
            motivo: "Reversión de integración",
            detalles: [{
                productoId: escenario.productoClinicoId,
                cantidad: 3,
                lote: "LOTE-PRESTAMO",
                fechaCaducidad
            }]
        }))).rejects.toThrow("El producto no corresponde a una bodega de aseo.");

        expect(await movimientoDb.ordenSalida.findUniqueOrThrow({ where: { id: prestamo.ordenId } })).toMatchObject({ estadoPrestamo: "EN_TRANSITO", observacionRecepcion: null });
        expect(await movimientoDb.stock.findFirstOrThrow({ where: { bodegaId: escenario.bodegaUnoId } })).toMatchObject({ cantidadDisponible: 0 });
    });

    it("dos traspasos con IDs invertidas bloquean en orden estable y nunca forman un ciclo", async () => {
        const escenario = await crearEscenarioBase();
        await crearStock(escenario, escenario.bodegaUnoId, 10, "LOTE-DOBLE");
        await crearStock(escenario, escenario.bodegaDosId, 10, "LOTE-DOBLE");

        const resultados = await Promise.race([
            Promise.allSettled([
                movimientoDb.$transaction(
                    (tx) => traspaso(tx, escenario, escenario.bodegaUnoId, escenario.bodegaDosId, "LOTE-DOBLE"),
                    transactionOptions
                ),
                reclasificacionDb.$transaction(
                    (tx) => traspaso(tx, escenario, escenario.bodegaDosId, escenario.bodegaUnoId, "LOTE-DOBLE"),
                    transactionOptions
                )
            ]),
            new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Los traspasos no terminaron: posible ciclo de locks.")), 10_000))
        ]);

        expect(resultados.map((resultado) => resultado.status)).toEqual(["fulfilled", "fulfilled"]);
        const stocks = await movimientoDb.stock.findMany({
            where: { lote: "LOTE-DOBLE" },
            orderBy: { bodegaId: "asc" },
            select: { bodegaId: true, cantidadDisponible: true }
        });
        expect(stocks).toEqual([
            { bodegaId: escenario.bodegaDosId, cantidadDisponible: 10 },
            { bodegaId: escenario.bodegaUnoId, cantidadDisponible: 10 }
        ]);
    });
});
