// Reglas de usuarios (R1-R4): roles, centro de prueba, correo institucional, duplicados y resolución sin usuario técnico.

// migracion
import { claveUnica, email, entero, estado, nuevaTabla, rechazo, recortar, texto } from "./normalizar";
import {
    CENTRO_PRUEBA_ID,
    DOMINIO_INSTITUCIONAL,
    ROL_ADMIN_ASEO_ID,
    ROL_ENCARGADO_BODEGA_ID,
    ROL_ENCARGADO_CENTRO_ID,
    ROL_VISUALIZADOR_ID,
    ROLES_DESTINO,
    type BodegaDestino,
    type Rechazo,
    type Resultado,
    type TablaTransformada,
    type UsuarioDestino,
    type UsuarioOrigen,
    type Valor
} from "./tipos";

export type BodegaUsuario = Pick<BodegaDestino, "id" | "centroId" | "tipo">;

export interface ContextoUsuarios {
    centros: Set<string>;
    // solo bodegas migradas
    bodegas: readonly BodegaUsuario[];
    ordenesPorUsuario: Map<string, number>;
}

export interface UsuariosTransformados {
    tabla: TablaTransformada<UsuarioDestino>;
    // ID AppSheet -> ID destino (duplicados por email)
    reasignaciones: Map<string, string>;
}

export type ResolverUsuario = (idOrigen: Valor) => string | null;

interface Candidato {
    id: string;
    correo: string;
    fila: UsuarioOrigen;
}

interface IndiceBodegas {
    porId: Map<string, BodegaUsuario>;
    aseoPorCentro: Map<string, string[]>;
}

function indexarBodegas(bodegas: readonly BodegaUsuario[]): IndiceBodegas {
    const porId = new Map<string, BodegaUsuario>();
    const aseoPorCentro = new Map<string, string[]>();
    for (const bodega of bodegas) {
        porId.set(bodega.id, bodega);
        if (bodega.tipo === "ASEO") {
            const lista = aseoPorCentro.get(bodega.centroId);
            if (lista === undefined) aseoPorCentro.set(bodega.centroId, [bodega.id]);
            else lista.push(bodega.id);
        }
    }
    return { porId, aseoPorCentro };
}

export function contarOrdenesPorUsuario(ids: Valor[]): Map<string, number> {
    const conteo = new Map<string, number>();
    for (const valor of ids) {
        const id = texto(valor);
        if (id !== null) conteo.set(id, (conteo.get(id) ?? 0) + 1);
    }
    return conteo;
}

export function transformarUsuarios(filas: UsuarioOrigen[], contexto: ContextoUsuarios): UsuariosTransformados {
    const tabla = nuevaTabla<UsuarioDestino>(filas.length);
    const reasignaciones = new Map<string, string>();
    const vistos = new Set<string>();
    const indiceBodegas = indexarBodegas(contexto.bodegas);

    const grupos = new Map<string, Candidato[]>();
    for (const fila of filas) {
        const id = claveUnica("Usuario", fila.ID_User, vistos, tabla);
        if (id === null) continue;
        const correo = email(fila.Email);
        if (correo === null) {
            tabla.rechazos.push(rechazo("Usuario", id, "campo_requerido", "Email vacío"));
            continue;
        }
        grupos.set(correo, [...(grupos.get(correo) ?? []), { id, correo, fila }]);
    }

    for (const grupo of grupos.values()) {
        const ordenados = [...grupo].sort(
            (a, b) => (contexto.ordenesPorUsuario.get(b.id) ?? 0) - (contexto.ordenesPorUsuario.get(a.id) ?? 0) || a.id.localeCompare(b.id)
        );
        // Se prueba cada candidato en orden; el primero aceptado gana y los restantes se rechazan como email_duplicado.
        for (let indice = 0; indice < ordenados.length; indice++) {
            const candidato = ordenados[indice];
            const resultado = transformarUsuario(candidato, contexto, indiceBodegas);
            if (!resultado.ok) {
                tabla.rechazos.push(resultado.rechazo);
                continue;
            }
            tabla.aceptados.push(resultado.data);
            tabla.advertencias.push(...resultado.advertencias);
            for (const pendiente of ordenados.slice(indice + 1)) {
                reasignaciones.set(pendiente.id, candidato.id);
                tabla.rechazos.push(rechazo("Usuario", pendiente.id, "email_duplicado", `Email repetido: se conserva ${candidato.id}`));
            }
            break;
        }
    }

    return { tabla, reasignaciones };
}

function transformarUsuario({ id, correo, fila }: Candidato, contexto: ContextoUsuarios, bodegas: IndiceBodegas): Resultado<UsuarioDestino> {
    const advertencias: Rechazo[] = [];

    const centroId = texto(fila.ID_Centro);
    if (centroId === CENTRO_PRUEBA_ID) {
        return { ok: false, rechazo: rechazo("Usuario", id, "centro_prueba", "Usuario del centro de prueba") };
    }
    if (centroId === null || !contexto.centros.has(centroId)) {
        return { ok: false, rechazo: rechazo("Usuario", id, "centro_inexistente", `Centro ${centroId ?? "vacío"} no migrado`) };
    }

    if (correo.length <= DOMINIO_INSTITUCIONAL.length || !correo.endsWith(DOMINIO_INSTITUCIONAL)) {
        return { ok: false, rechazo: rechazo("Usuario", id, "email_externo", `Email fuera de ${DOMINIO_INSTITUCIONAL}`) };
    }

    const rolOrigen = texto(fila.Rol);
    let rolId: string;
    let bodegaId: string | null = null;
    if (rolOrigen === ROL_VISUALIZADOR_ID) {
        rolId = ROL_ENCARGADO_CENTRO_ID;
        advertencias.push(rechazo("Usuario", id, "rol_visualizador", "R04 VISUALIZADOR se migra como R02 Encargado Centro"));
    } else if (rolOrigen === ROL_ADMIN_ASEO_ID) {
        const bodegasAseo = bodegas.aseoPorCentro.get(centroId) ?? [];
        if (bodegasAseo.length !== 1) {
            return {
                ok: false,
                rechazo: rechazo("Usuario", id, "admin_aseo_sin_bodega", `Centro ${centroId} tiene ${bodegasAseo.length} bodegas ASEO`)
            };
        }
        rolId = ROL_ENCARGADO_BODEGA_ID;
        bodegaId = bodegasAseo[0];
        advertencias.push(rechazo("Usuario", id, "rol_admin_aseo", `ADMIN ASEO se migra como R03 con bodega ${bodegaId}`));
    } else if (rolOrigen === null || !ROLES_DESTINO.includes(rolOrigen)) {
        return { ok: false, rechazo: rechazo("Usuario", id, "rol_desconocido", `Rol ${rolOrigen ?? "vacío"} no existe en el destino`) };
    } else {
        rolId = rolOrigen;
    }

    const nombre = texto(fila.Nombre);
    if (nombre === null) {
        return { ok: false, rechazo: rechazo("Usuario", id, "campo_requerido", "Nombre vacío") };
    }

    if (rolOrigen !== ROL_ADMIN_ASEO_ID) {
        bodegaId = texto(fila.ID_Bodega);
        if (bodegaId !== null && bodegas.porId.get(bodegaId)?.centroId !== centroId) {
            advertencias.push(rechazo("Usuario", id, "bodega_no_migrada", `Bodega ${bodegaId} no migrada o de otro centro: queda sin bodega`));
            bodegaId = null;
        }
    }

    const telefono = entero(fila.Telefono);
    const apPaterno = texto(fila.Ap_Paterno);
    const apMaterno = texto(fila.Ap_Materno);

    return {
        ok: true,
        advertencias,
        data: {
            id,
            nombre: recortar(nombre),
            apPaterno: apPaterno === null ? null : recortar(apPaterno),
            apMaterno: apMaterno === null ? null : recortar(apMaterno),
            rolId,
            bodegaId,
            telefono: telefono === null || telefono === 0 ? null : recortar(String(telefono), 30),
            email: recortar(correo),
            centroId,
            estado: estado(fila.Estado)
        }
    };
}

export function crearResolverUsuario(usuarios: UsuariosTransformados): ResolverUsuario {
    const validos = new Set<string>(usuarios.tabla.aceptados.map((u) => u.id));
    return (idOrigen) => {
        const id = texto(idOrigen);
        if (id === null) return null;
        const destino = usuarios.reasignaciones.get(id) ?? id;
        return validos.has(destino) ? destino : null;
    };
}
