import { Prisma, PrismaClient, type TipoBodega } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// callbacks transaccionales de producción
import {
    actualizarBodegaTransaccional,
    cambiarEstadoBodegaTransaccional
} from "@/modules/mantenedores/utils/bodega-transaccional";
import {
    cambiarCentroTransaccional,
    crearBodegaTransaccional
} from "@/modules/mantenedores/utils/centro-transaccional";
import { crearOrdenEntradaTransaccional } from "@/modules/orden-entrada/utils/orden-entrada-transaccional";
import { confirmarRecepcionPrestamoTransaccional } from "@/modules/orden-entrada/utils/recepcion-prestamo-transaccional";
import {
    anularPrestamoTransaccional,
    crearOrdenSalidaTransaccional
} from "@/modules/orden-salida/utils/orden-salida-transaccional";

// scripts
import { validarDatabaseUrlIntegracion } from "../../../scripts/stock-integration-database-url";

const databaseUrl = process.env.DATABASE_URL;

if (process.env.STOCK_INTEGRATION_TESTS !== "1" || !databaseUrl) {
    throw new Error("La suite de concurrencia requiere el runner dedicado y nunca puede usar la base local del puerto 3308.");
}
validarDatabaseUrlIntegracion(databaseUrl);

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
    lockWait: LockWaitEvidence;
    primaria: PromiseSettledResult<TPrimary>;
    secundaria: PromiseSettledResult<TSecondary>;
}

interface LockWaitEvidence {
    requestingConnectionId: string;
    blockingConnectionId: string;
    requestingTransactionId: string;
    blockingTransactionId: string;
    objectSchema: string;
    objectName: string;
    lockType: string;
    lockMode: string;
    lockStatus: string;
}

type LockWaitEsperado =
    | { requestingConnectionId: string; blockingConnectionId: string }
    | { connectionIds: readonly [string, string] };

function deferred<T>(): Deferred<T> {
    let resolve!: Deferred<T>["resolve"];
    let reject!: Deferred<T>["reject"];
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });

    return { promise, resolve, reject };
}

async function obtenerConnectionId(tx: Prisma.TransactionClient): Promise<string> {
    const rows = await tx.$queryRaw<Array<{ connectionId: bigint }>>(
        Prisma.sql`SELECT CONNECTION_ID() AS connectionId`
    );
    const connectionId = rows[0]?.connectionId;

    if (connectionId === undefined) {
        throw new Error("MySQL no devolvió CONNECTION_ID() para la transacción de integración.");
    }

    return String(connectionId);
}

async function consultarLockWaitsProteccionStock(observerClient: PrismaClient): Promise<LockWaitEvidence[]> {
    return observerClient.$queryRaw<LockWaitEvidence[]>(Prisma.sql`
        SELECT
            CAST(requestingThread.PROCESSLIST_ID AS CHAR) AS requestingConnectionId,
            CAST(blockingThread.PROCESSLIST_ID AS CHAR) AS blockingConnectionId,
            CAST(lockWait.REQUESTING_ENGINE_TRANSACTION_ID AS CHAR) AS requestingTransactionId,
            CAST(lockWait.BLOCKING_ENGINE_TRANSACTION_ID AS CHAR) AS blockingTransactionId,
            requestedLock.OBJECT_SCHEMA AS objectSchema,
            requestedLock.OBJECT_NAME AS objectName,
            requestedLock.LOCK_TYPE AS lockType,
            requestedLock.LOCK_MODE AS lockMode,
            requestedLock.LOCK_STATUS AS lockStatus
        FROM performance_schema.data_lock_waits AS lockWait
        INNER JOIN performance_schema.threads AS requestingThread
            ON requestingThread.THREAD_ID = lockWait.REQUESTING_THREAD_ID
        INNER JOIN performance_schema.threads AS blockingThread
            ON blockingThread.THREAD_ID = lockWait.BLOCKING_THREAD_ID
        INNER JOIN performance_schema.data_locks AS requestedLock
            ON requestedLock.ENGINE = lockWait.ENGINE
            AND requestedLock.ENGINE_LOCK_ID = lockWait.REQUESTING_ENGINE_LOCK_ID
        WHERE requestedLock.OBJECT_SCHEMA = 'inventario_integration'
            AND requestedLock.OBJECT_NAME IN ('Bodega', 'Centro')
    `);
}

function coincideLockWait(lockWait: LockWaitEvidence, esperado: LockWaitEsperado): boolean {
    // MySQL advierte que data_lock_waits y performance_schema.threads son vistas vivas
    // que pueden ser inconsistentes entre sí. El par de transacciones InnoDB de la
    // propia relación de espera sigue identificando de forma fiable a dos dueños distintos.
    const esperaEntreTransacciones = lockWait.requestingTransactionId !== lockWait.blockingTransactionId;
    if ("connectionIds" in esperado) {
        const [primera, segunda] = esperado.connectionIds;
        const conexionesCoinciden = (lockWait.requestingConnectionId === primera && lockWait.blockingConnectionId === segunda)
            || (lockWait.requestingConnectionId === segunda && lockWait.blockingConnectionId === primera);
        const conexionesPertenecenALaCompetencia = [primera, segunda].includes(lockWait.requestingConnectionId)
            && [primera, segunda].includes(lockWait.blockingConnectionId);
        return conexionesCoinciden || (conexionesPertenecenALaCompetencia && esperaEntreTransacciones);
    }

    const conexionesCoinciden = lockWait.requestingConnectionId === esperado.requestingConnectionId
        && lockWait.blockingConnectionId === esperado.blockingConnectionId;
    const conexionesEsperadas = [esperado.requestingConnectionId, esperado.blockingConnectionId];
    const conexionesPertenecenALaCompetencia = conexionesEsperadas.includes(lockWait.requestingConnectionId)
        && conexionesEsperadas.includes(lockWait.blockingConnectionId);
    return conexionesCoinciden || (conexionesPertenecenALaCompetencia && esperaEntreTransacciones);
}

async function esperarLockWaitProteccionStock(
    observerClient: PrismaClient,
    esperado: LockWaitEsperado,
    timeoutMs = 5_000
): Promise<LockWaitEvidence> {
    const inicio = Date.now();
    let ultimoMuestreo: LockWaitEvidence[] = [];

    while (Date.now() - inicio < timeoutMs) {
        ultimoMuestreo = await consultarLockWaitsProteccionStock(observerClient);
        const lockWait = ultimoMuestreo.find((candidato) => coincideLockWait(candidato, esperado));

        if (lockWait) {
            return lockWait;
        }

        // El intervalo solo evita sondeo intensivo; la evidencia es la fila LOCK WAIT observada arriba.
        await new Promise((resolve) => setTimeout(resolve, 20));
    }

    throw new Error(
        `No se observó LOCK WAIT de MySQL sobre la protección de Centro/Bodega en ${timeoutMs} ms. `
        + `Conexiones esperadas: ${JSON.stringify(esperado)}. Último muestreo: ${JSON.stringify(ultimoMuestreo)}.`
    );
}

async function competirConPrimariaRetenida<TPrimary, TSecondary>(
    primaryClient: PrismaClient,
    primaryOperation: (tx: Prisma.TransactionClient) => Promise<TPrimary>,
    secondaryClient: PrismaClient,
    secondaryOperation: (tx: Prisma.TransactionClient) => Promise<TSecondary>
): Promise<ResultadoCompetencia<TPrimary, TSecondary>> {
    const primaryReady = deferred<string>();
    const releasePrimary = deferred<void>();
    const secondaryConnected = deferred<string>();

    const primaryPromise = primaryClient.$transaction(async (tx) => {
        const connectionId = await obtenerConnectionId(tx);
        const result = await primaryOperation(tx);
        primaryReady.resolve(connectionId);
        await releasePrimary.promise;
        return result;
    }, transactionOptions);

    const primaryConnectionId = await primaryReady.promise;

    const secondaryPromise = secondaryClient.$transaction(async (tx) => {
        secondaryConnected.resolve(await obtenerConnectionId(tx));
        return secondaryOperation(tx);
    }, transactionOptions);
    const secondaryConnectionId = await secondaryConnected.promise;

    let lockWait: LockWaitEvidence;
    try {
        lockWait = await esperarLockWaitProteccionStock(primaryClient, {
            requestingConnectionId: secondaryConnectionId,
            blockingConnectionId: primaryConnectionId
        });
    } catch (error) {
        releasePrimary.resolve();
        await Promise.allSettled([primaryPromise, secondaryPromise]);
        throw error;
    }

    releasePrimary.resolve();
    const [primaria, secundaria] = await Promise.allSettled([primaryPromise, secondaryPromise]);

    return { lockWait, primaria, secundaria };
}

async function competirDesdeBarrera<TFirst, TSecond>(
    firstClient: PrismaClient,
    firstOperation: (tx: Prisma.TransactionClient) => Promise<TFirst>,
    secondClient: PrismaClient,
    secondOperation: (tx: Prisma.TransactionClient) => Promise<TSecond>
): Promise<ResultadoCompetencia<TFirst, TSecond>> {
    const firstConnected = deferred<string>();
    const secondConnected = deferred<string>();
    const startTogether = deferred<void>();
    const releaseAfterEvidence = deferred<void>();

    const firstPromise = firstClient.$transaction(async (tx) => {
        firstConnected.resolve(await obtenerConnectionId(tx));
        await startTogether.promise;
        const result = await firstOperation(tx);
        await releaseAfterEvidence.promise;
        return result;
    }, transactionOptions);
    const secondPromise = secondClient.$transaction(async (tx) => {
        secondConnected.resolve(await obtenerConnectionId(tx));
        await startTogether.promise;
        const result = await secondOperation(tx);
        await releaseAfterEvidence.promise;
        return result;
    }, transactionOptions);
    const [firstConnectionId, secondConnectionId] = await Promise.all([
        firstConnected.promise,
        secondConnected.promise
    ]);

    startTogether.resolve();

    let lockWait: LockWaitEvidence;
    try {
        lockWait = await esperarLockWaitProteccionStock(firstClient, {
            connectionIds: [firstConnectionId, secondConnectionId]
        });
    } catch (error) {
        releaseAfterEvidence.resolve();
        await Promise.allSettled([firstPromise, secondPromise]);
        throw error;
    }

    releaseAfterEvidence.resolve();
    const [primaria, secundaria] = await Promise.allSettled([firstPromise, secondPromise]);

    return { lockWait, primaria, secundaria };
}

function expectLockWaitProteccionStock(lockWait: LockWaitEvidence | null): void {
    expect(lockWait).toMatchObject({
        requestingConnectionId: expect.any(String),
        blockingConnectionId: expect.any(String),
        requestingTransactionId: expect.any(String),
        blockingTransactionId: expect.any(String),
        objectSchema: "inventario_integration",
        lockType: "RECORD",
        lockStatus: "WAITING"
    });
    if (lockWait) {
        expect(["Centro", "Bodega"]).toContain(lockWait.objectName);
        expect(lockWait.requestingTransactionId).not.toBe(lockWait.blockingTransactionId);
        expect(lockWait.lockMode).toContain("X");
    }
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

        expectLockWaitProteccionStock(resultado.lockWait);
        expect(resultado.primaria.status).toBe("fulfilled");
        expectRejectedWith(resultado.secundaria, "El producto no corresponde a una bodega de aseo.");
        const [bodega, stock] = await Promise.all([
            movimientoDb.bodega.findUniqueOrThrow({ where: { id: escenario.bodegaUnoId } }),
            movimientoDb.stock.findFirstOrThrow({ where: { bodegaId: escenario.bodegaUnoId } })
        ]);
        expect({ tipo: bodega.tipo, cantidad: stock.cantidadDisponible }).toEqual({ tipo: "CLINICA", cantidad: 5 });
    });

    it("entrada y reclasificación simultáneas: usan el mismo orden de bloqueo sin interbloqueo", async () => {
        const escenario = await crearEscenarioBase();

        const resultado = await competirDesdeBarrera(
            movimientoDb,
            (tx) => entradaManual(tx, escenario),
            reclasificacionDb,
            (tx) => reclasificar(tx, {
                bodegaId: escenario.bodegaUnoId,
                centroId: escenario.centroOrigenId,
                tipo: "ASEO"
            })
        );

        expectLockWaitProteccionStock(resultado.lockWait);
        expect([resultado.primaria.status, resultado.secundaria.status].sort()).toEqual(["fulfilled", "rejected"]);
        const rechazada = resultado.primaria.status === "rejected" ? resultado.primaria : resultado.secundaria;
        expectRejectedWith(rechazada, "El producto no corresponde a una bodega de aseo.");

        const bodega = await movimientoDb.bodega.findUniqueOrThrow({ where: { id: escenario.bodegaUnoId } });
        const stock = await movimientoDb.stock.findFirst({ where: { bodegaId: escenario.bodegaUnoId } });
        expect([
            { tipo: "ASEO", cantidad: null },
            { tipo: "CLINICA", cantidad: 5 }
        ]).toContainEqual({ tipo: bodega.tipo, cantidad: stock?.cantidadDisponible ?? null });
    });

    it("entrada y desactivación simultáneas: nunca dejan stock en una bodega inactiva", async () => {
        const escenario = await crearEscenarioBase();
        const resultado = await competirDesdeBarrera(
            movimientoDb,
            (tx) => entradaManual(tx, escenario),
            reclasificacionDb,
            (tx) => cambiarEstadoBodegaTransaccional(tx, { id: escenario.bodegaUnoId, estado: false })
        );

        expectLockWaitProteccionStock(resultado.lockWait);
        expect([resultado.primaria.status, resultado.secundaria.status].sort()).toEqual(["fulfilled", "rejected"]);
        const bodega = await movimientoDb.bodega.findUniqueOrThrow({ where: { id: escenario.bodegaUnoId } });
        const stock = await movimientoDb.stock.findFirst({ where: { bodegaId: escenario.bodegaUnoId } });
        expect([
            { estado: true, cantidad: 5 },
            { estado: false, cantidad: null }
        ]).toContainEqual({ estado: bodega.estado, cantidad: stock?.cantidadDisponible ?? null });
    });

    it("desactivar centro y crear bodega simultáneamente conservan una relación válida", async () => {
        const centro = await movimientoDb.centro.create({
            data: { id: "centro-carrera-crear", nombre: "Centro Carrera Crear", estado: true }
        });
        const resultado = await competirDesdeBarrera(
            movimientoDb,
            (tx) => cambiarCentroTransaccional(tx, { id: centro.id, estado: false }),
            reclasificacionDb,
            (tx) => crearBodegaTransaccional(tx, {
                nombre: "Bodega Carrera",
                centroId: centro.id,
                tipo: "CLINICA",
                estado: true
            })
        );

        expectLockWaitProteccionStock(resultado.lockWait);
        expect([resultado.primaria.status, resultado.secundaria.status].sort()).toEqual(["fulfilled", "rejected"]);
        const [centroFinal, bodegas] = await Promise.all([
            movimientoDb.centro.findUniqueOrThrow({ where: { id: centro.id } }),
            movimientoDb.bodega.findMany({ where: { centroId: centro.id } })
        ]);
        expect([
            { centroActivo: false, bodegasActivas: 0 },
            { centroActivo: true, bodegasActivas: 1 }
        ]).toContainEqual({
            centroActivo: centroFinal.estado,
            bodegasActivas: bodegas.filter((bodega) => bodega.estado).length
        });
    });

    it("desactivar centro y activar bodega simultáneamente conservan una relación válida", async () => {
        const centro = await movimientoDb.centro.create({
            data: { id: "centro-carrera-activar", nombre: "Centro Carrera Activar", estado: true }
        });
        const bodega = await movimientoDb.bodega.create({
            data: { id: "bodega-carrera-activar", nombre: "Bodega Carrera", centroId: centro.id, tipo: "CLINICA", estado: false }
        });
        const resultado = await competirDesdeBarrera(
            movimientoDb,
            (tx) => cambiarCentroTransaccional(tx, { id: centro.id, estado: false }),
            reclasificacionDb,
            (tx) => cambiarEstadoBodegaTransaccional(tx, { id: bodega.id, estado: true })
        );

        expectLockWaitProteccionStock(resultado.lockWait);
        expect([resultado.primaria.status, resultado.secundaria.status].sort()).toEqual(["fulfilled", "rejected"]);
        const [centroFinal, bodegaFinal] = await Promise.all([
            movimientoDb.centro.findUniqueOrThrow({ where: { id: centro.id } }),
            movimientoDb.bodega.findUniqueOrThrow({ where: { id: bodega.id } })
        ]);
        expect([
            { centroActivo: false, bodegaActiva: false },
            { centroActivo: true, bodegaActiva: true }
        ]).toContainEqual({ centroActivo: centroFinal.estado, bodegaActiva: bodegaFinal.estado });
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

        expectLockWaitProteccionStock(resultado.lockWait);
        expect(resultado.primaria.status).toBe("fulfilled");
        expectRejectedWith(resultado.secundaria, "El producto no corresponde a una bodega de aseo.");
        expect(await movimientoDb.bodega.findUniqueOrThrow({ where: { id: escenario.bodegaUnoId } })).toMatchObject({ tipo: "ASEO" });
        expect(await movimientoDb.stock.count()).toBe(0);
        expect(await movimientoDb.ordenEntrada.count()).toBe(0);
    });

    it("cambio de centro primero: la entrada espera y rechaza sin escrituras", async () => {
        const escenario = await crearEscenarioBase();

        const resultado = await competirConPrimariaRetenida(
            reclasificacionDb,
            (tx) => reclasificar(tx, {
                bodegaId: escenario.bodegaUnoId,
                centroId: escenario.centroDestinoId,
                tipo: "CLINICA"
            }),
            movimientoDb,
            (tx) => entradaManual(tx, escenario)
        );

        expectLockWaitProteccionStock(resultado.lockWait);
        expect(resultado.primaria.status).toBe("fulfilled");
        expectRejectedWith(resultado.secundaria, "La bodega seleccionada ya no pertenece al centro esperado.");
        expect(await movimientoDb.bodega.findUniqueOrThrow({ where: { id: escenario.bodegaUnoId } })).toMatchObject({
            centroId: escenario.centroDestinoId
        });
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

        expectLockWaitProteccionStock(resultado.lockWait);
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

        expectLockWaitProteccionStock(resultado.lockWait);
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

        expectLockWaitProteccionStock(resultado.lockWait);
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

        expectLockWaitProteccionStock(resultado.lockWait);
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
            centroId: escenario.centroOrigenId,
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

        const resultado = await competirDesdeBarrera(
            movimientoDb,
            (tx) => traspaso(tx, escenario, escenario.bodegaUnoId, escenario.bodegaDosId, "LOTE-DOBLE"),
            reclasificacionDb,
            (tx) => traspaso(tx, escenario, escenario.bodegaDosId, escenario.bodegaUnoId, "LOTE-DOBLE")
        );

        expectLockWaitProteccionStock(resultado.lockWait);
        expect([resultado.primaria.status, resultado.secundaria.status]).toEqual(["fulfilled", "fulfilled"]);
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
