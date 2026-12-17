// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decode, encode } from "@auth/core/jwt";

const { authMock, nextAuthOptions, persistentMocks, prismaMock } = vi.hoisted(() => ({
    authMock: vi.fn(),
    nextAuthOptions: { value: undefined as Record<string, unknown> | undefined },
    persistentMocks: {
        crearSesionPersistente: vi.fn(),
        validarYRenovarSesion: vi.fn()
    },
    prismaMock: {
        usuario: { findUnique: vi.fn() },
        sesionUsuario: { findUnique: vi.fn() },
        stock: { findMany: vi.fn() }
    }
}));

vi.mock("next-auth", () => ({
    default: (options: Record<string, unknown>) => {
        nextAuthOptions.value = options;
        return {
            handlers: {},
            auth: authMock,
            signIn: vi.fn(),
            signOut: vi.fn()
        };
    }
}));

vi.mock("@/shared/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/modules/auth/lib/sesion-persistente", () => persistentMocks);

import "@/auth";
import {
    obtenerContextoSesion,
    obtenerMotivoCierreSesion,
    requireSessionUser
} from "@/shared/lib/auth";
import { listarStock } from "@/modules/stock/actions/stock.action";
import { DURACION_SESION_SEGUNDOS } from "@/config/auth";
import { authConfig } from "@/auth.config";

interface AuthCallbacks {
    jwt: (argumentos: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
    session: (argumentos: Record<string, unknown>) => Record<string, unknown>;
}

interface UsuarioMock {
    id: string;
    nombre: string;
    apPaterno: string | null;
    email: string;
    rolId: string;
    centroId: string;
    bodegaId: string | null;
    estado: boolean;
}

const AHORA = new Date("2026-12-16T12:00:00.000Z");
const usuarioActivo: UsuarioMock = {
    id: "usuario-1",
    nombre: "Ana",
    apPaterno: "Pérez",
    email: "ana@cmvalparaiso.cl",
    rolId: "R01",
    centroId: "centro-1",
    bodegaId: null,
    estado: true
};
const sesionPersistente = {
    id: "sesion-1",
    usuarioId: usuarioActivo.id,
    ultimaActividad: AHORA,
    expiraEn: new Date("2026-12-16T20:00:00.000Z")
};

function callbacks(): AuthCallbacks {
    return nextAuthOptions.value?.callbacks as AuthCallbacks;
}

function usuarioParaJwt(overrides: Partial<UsuarioMock> = {}): UsuarioMock {
    return { ...usuarioActivo, ...overrides };
}

describe("integración de inactividad con Auth.js", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(Date, "now").mockReturnValue(AHORA.getTime());
        prismaMock.usuario.findUnique.mockResolvedValue(usuarioActivo);
        persistentMocks.crearSesionPersistente.mockResolvedValue(sesionPersistente);
        persistentMocks.validarYRenovarSesion.mockResolvedValue(sesionPersistente);
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("crea una sesión persistente inicial y copia su id al JWT", async () => {
        const token = await callbacks().jwt({
            token: { email: usuarioActivo.email },
            user: { email: usuarioActivo.email },
            trigger: "signIn"
        });

        expect(persistentMocks.crearSesionPersistente).toHaveBeenCalledWith(usuarioActivo.id);
        expect(token).toMatchObject({
            idUser: usuarioActivo.id,
            sesionId: sesionPersistente.id,
            sesionExpiraEnMs: sesionPersistente.expiraEn.getTime()
        });
    });

    it("mantiene una identidad limitada cuando alcanza su marca absoluta inmutable", async () => {
        await expect(
            callbacks().jwt({
                token: {
                    email: usuarioActivo.email,
                    idUser: usuarioActivo.id,
                    sesionId: sesionPersistente.id,
                    sesionExpiraEnMs: AHORA.getTime() - 1
                }
            })
        ).resolves.toMatchObject({
            idUser: usuarioActivo.id,
            sesionId: sesionPersistente.id,
            cierrePendiente: true
        });

        expect(prismaMock.usuario.findUnique).not.toHaveBeenCalled();
    });

    it("conserva una identidad limitada para confirmar el cierre justo al máximo absoluto", async () => {
        const token = await callbacks().jwt({
            token: {
                email: usuarioActivo.email,
                idUser: usuarioActivo.id,
                nombre: usuarioActivo.nombre,
                apPaterno: usuarioActivo.apPaterno,
                rol: usuarioActivo.rolId,
                centroId: usuarioActivo.centroId,
                bodegaId: usuarioActivo.bodegaId,
                sesionId: sesionPersistente.id,
                sesionExpiraEnMs: AHORA.getTime()
            }
        });

        expect(token).toMatchObject({
            idUser: usuarioActivo.id,
            sesionId: sesionPersistente.id,
            sesionExpiraEnMs: AHORA.getTime(),
            cierrePendiente: true
        });
        expect(token).not.toMatchObject({
            email: usuarioActivo.email,
            rol: usuarioActivo.rolId
        });
    });

    it("mantiene el JWT decodificable solo durante la ventana técnica posterior a las 8 horas", async () => {
        const ventanaTecnicaSegundos = 5 * 60;
        const secreto = "secreto-de-prueba-para-auth-js";
        const expiraEnMs = AHORA.getTime();
        expect(authConfig.session.maxAge).toBe(8 * 60 * 60 + ventanaTecnicaSegundos);

        vi.useFakeTimers({ now: expiraEnMs - DURACION_SESION_SEGUNDOS * 1_000 });
        const jwt = await encode({
            token: {
                idUser: usuarioActivo.id,
                sesionId: sesionPersistente.id,
                sesionExpiraEnMs: expiraEnMs
            },
            secret: secreto,
            salt: "authjs.session-token",
            maxAge: (authConfig.session as { maxAge: number }).maxAge
        });

        vi.setSystemTime(expiraEnMs + (ventanaTecnicaSegundos - 30) * 1_000);
        const decodificado = await decode({
            token: jwt,
            secret: secreto,
            salt: "authjs.session-token"
        });

        expect(decodificado).not.toBeNull();
        await expect(callbacks().jwt({ token: decodificado ?? {} })).resolves.toMatchObject({
            idUser: usuarioActivo.id,
            sesionId: sesionPersistente.id,
            cierrePendiente: true
        });

        vi.setSystemTime(expiraEnMs + (ventanaTecnicaSegundos + 30) * 1_000);
        await expect(
            decode({ token: jwt, secret: secreto, salt: "authjs.session-token" })
        ).rejects.toThrow(/exp/);
        await expect(
            callbacks().jwt({
                token: {
                    idUser: usuarioActivo.id,
                    sesionId: sesionPersistente.id,
                    sesionExpiraEnMs: expiraEnMs
                }
            })
        ).resolves.toBeNull();
    });

    it("completa la marca absoluta de un JWT legado desde la sesión persistente", async () => {
        prismaMock.sesionUsuario.findUnique.mockResolvedValue({
            usuarioId: usuarioActivo.id,
            expiraEn: sesionPersistente.expiraEn,
            revocadaEn: null
        });

        const token = await callbacks().jwt({
            token: {
                email: usuarioActivo.email,
                idUser: usuarioActivo.id,
                sesionId: sesionPersistente.id
            }
        });

        expect(token).toMatchObject({ sesionExpiraEnMs: sesionPersistente.expiraEn.getTime() });
        expect(prismaMock.sesionUsuario.findUnique).toHaveBeenCalledWith({
            where: { id: sesionPersistente.id },
            select: {
                usuarioId: true,
                expiraEn: true,
                revocadaEn: true,
                motivoRevocacion: true
            }
        });
    });

    it("reutiliza el id persistente al actualizar el JWT sin duplicar la sesión", async () => {
        const token = await callbacks().jwt({
            token: {
                email: usuarioActivo.email,
                sesionId: sesionPersistente.id,
                sesionExpiraEnMs: sesionPersistente.expiraEn.getTime()
            },
            user: { email: usuarioActivo.email },
            trigger: "update"
        });

        expect(persistentMocks.crearSesionPersistente).not.toHaveBeenCalled();
        if (!token) {
            throw new Error("El callback JWT no debía invalidar una sesión vigente.");
        }
        expect(token.sesionId).toBe(sesionPersistente.id);
    });

    it("no crea sesión si la cuenta quedó inactiva antes del callback JWT", async () => {
        prismaMock.usuario.findUnique.mockResolvedValue(usuarioParaJwt({ estado: false }));

        await callbacks().jwt({
            token: { email: usuarioActivo.email },
            user: { email: usuarioActivo.email },
            trigger: "signIn"
        });

        expect(persistentMocks.crearSesionPersistente).not.toHaveBeenCalled();
    });

    it("expone sesionId en la sesión para uso interno del servidor", () => {
        const session = {
            user: {},
            sesionId: undefined
        };

        const resultado = callbacks().session({
            session,
            token: {
                idUser: usuarioActivo.id,
                email: usuarioActivo.email,
                nombre: usuarioActivo.nombre,
                apPaterno: usuarioActivo.apPaterno,
                rol: usuarioActivo.rolId,
                centroId: usuarioActivo.centroId,
                bodegaId: usuarioActivo.bodegaId,
                sesionId: sesionPersistente.id
            }
        }) as typeof session;

        expect(resultado.sesionId).toBe(sesionPersistente.id);
    });

    it("devuelve contexto activo y renueva la sesión por defecto", async () => {
        authMock.mockResolvedValue({
            user: { id: usuarioActivo.id, email: usuarioActivo.email },
            sesionId: sesionPersistente.id
        });

        await expect(obtenerContextoSesion()).resolves.toEqual({
            user: {
                id: usuarioActivo.id,
                nombre: usuarioActivo.nombre,
                apPaterno: usuarioActivo.apPaterno,
                email: usuarioActivo.email,
                rol: usuarioActivo.rolId,
                centroId: usuarioActivo.centroId,
                bodegaId: usuarioActivo.bodegaId,
                imagen: null
            },
            session: sesionPersistente
        });
        expect(persistentMocks.validarYRenovarSesion).toHaveBeenCalledWith(
            sesionPersistente.id,
            usuarioActivo.id,
            { renovar: true }
        );
    });

    it("pasa renovar false al servicio sin extender la actividad", async () => {
        authMock.mockResolvedValue({
            user: { id: usuarioActivo.id, email: usuarioActivo.email },
            sesionId: sesionPersistente.id
        });

        await obtenerContextoSesion({ renovar: false });

        expect(persistentMocks.validarYRenovarSesion).toHaveBeenCalledWith(
            sesionPersistente.id,
            usuarioActivo.id,
            { renovar: false }
        );
    });

    it("rechaza el contexto si el JWT conserva el correo anterior del usuario", async () => {
        authMock.mockResolvedValue({
            user: { id: usuarioActivo.id, email: "correo-anterior@cmvalparaiso.cl" },
            sesionId: sesionPersistente.id
        });

        await expect(obtenerContextoSesion()).resolves.toBeNull();
        expect(persistentMocks.validarYRenovarSesion).not.toHaveBeenCalled();
    });

    it("compara el correo normalizado aunque el JWT incluya mayúsculas y espacios", async () => {
        authMock.mockResolvedValue({
            user: { id: usuarioActivo.id, email: "  ANA@CMVALPARAISO.CL " },
            sesionId: sesionPersistente.id
        });

        await expect(obtenerContextoSesion()).resolves.toMatchObject({
            user: { id: usuarioActivo.id, email: usuarioActivo.email }
        });
        expect(persistentMocks.validarYRenovarSesion).toHaveBeenCalled();
    });

    it.each([
        ["sin sesionId", { user: { id: usuarioActivo.id, email: usuarioActivo.email } }],
        ["id de sesión legado", { user: { id: usuarioActivo.id, email: usuarioActivo.email }, sesionId: undefined }],
        ["usuario dueño distinto", { user: { id: "otro-usuario", email: usuarioActivo.email }, sesionId: sesionPersistente.id }]
    ])("rechaza contexto %s", async (_caso, sesion) => {
        authMock.mockResolvedValue(sesion);

        await expect(obtenerContextoSesion()).resolves.toBeNull();
        expect(persistentMocks.validarYRenovarSesion).not.toHaveBeenCalled();
    });

    it("rechaza explícitamente la identidad limitada de cierre para operaciones de negocio", async () => {
        authMock.mockResolvedValue({
            user: { id: usuarioActivo.id, email: usuarioActivo.email },
            sesionId: sesionPersistente.id,
            cierrePendiente: true
        });

        await expect(obtenerContextoSesion()).resolves.toBeNull();
        expect(persistentMocks.validarYRenovarSesion).not.toHaveBeenCalled();
    });

    it("rechaza listarStock con identidad limitada antes de consultar Prisma", async () => {
        authMock.mockResolvedValue({
            user: { id: usuarioActivo.id, email: usuarioActivo.email },
            sesionId: sesionPersistente.id,
            cierrePendiente: true
        });

        await expect(listarStock()).rejects.toThrow(
            "Sesion no valida. Vuelve a iniciar sesion con tu cuenta institucional."
        );
        expect(prismaMock.stock.findMany).not.toHaveBeenCalled();
    });

    it.each([
        ["revocada", null],
        ["expirada", null]
    ])("rechaza contexto cuando la sesión está %s", async (_caso, estado) => {
        authMock.mockResolvedValue({
            user: { id: usuarioActivo.id, email: usuarioActivo.email },
            sesionId: sesionPersistente.id
        });
        persistentMocks.validarYRenovarSesion.mockResolvedValue(estado);

        await expect(obtenerContextoSesion()).resolves.toBeNull();
    });

    it("rechaza un usuario institucional desactivado antes de renovar", async () => {
        authMock.mockResolvedValue({
            user: { id: usuarioActivo.id, email: usuarioActivo.email },
            sesionId: sesionPersistente.id
        });
        prismaMock.usuario.findUnique.mockResolvedValue(usuarioParaJwt({ estado: false }));

        await expect(obtenerContextoSesion()).resolves.toBeNull();
        expect(persistentMocks.validarYRenovarSesion).not.toHaveBeenCalled();
    });

    it("mantiene el error español establecido al exigir una sesión inválida", async () => {
        authMock.mockResolvedValue(null);

        await expect(requireSessionUser()).rejects.toThrow(
            "Sesion no valida. Vuelve a iniciar sesion con tu cuenta institucional."
        );
    });

    it("clasifica el vencimiento persistente por duración máxima antes que por inactividad", async () => {
        authMock.mockResolvedValue({
            user: { id: usuarioActivo.id },
            sesionId: sesionPersistente.id
        });
        prismaMock.sesionUsuario.findUnique.mockResolvedValue({
            usuarioId: usuarioActivo.id,
            ultimaActividad: AHORA,
            expiraEn: AHORA,
            revocadaEn: null
        });

        await expect(obtenerMotivoCierreSesion()).resolves.toBe("sesion_duracion_maxima");
    });

    it("clasifica como inactividad una sesión persistente sin expiración absoluta", async () => {
        authMock.mockResolvedValue({
            user: { id: usuarioActivo.id },
            sesionId: sesionPersistente.id
        });
        prismaMock.sesionUsuario.findUnique.mockResolvedValue({
            usuarioId: usuarioActivo.id,
            ultimaActividad: new Date(AHORA.getTime() - 1_800_000),
            expiraEn: new Date(AHORA.getTime() + 1_000),
            revocadaEn: null
        });

        await expect(obtenerMotivoCierreSesion()).resolves.toBe("sesion_inactividad");
    });
});
