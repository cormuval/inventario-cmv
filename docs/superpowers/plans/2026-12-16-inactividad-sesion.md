# Cierre de sesión por inactividad Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cerrar cada sesión después de 30 minutos sin actividad significativa, advertir a los 5 y 1 minutos y hacer cumplir el vencimiento en el servidor.

**Architecture:** Cada login crea una fila `SesionUsuario` y guarda su identificador en el JWT. La validación central de `src/shared/lib/auth.ts` comprueba y renueva esa fila con escritura limitada a una vez por minuto; un controlador cliente refleja los plazos entregados por el servidor, sincroniza pestañas y dispara los avisos y el cierre.

**Tech Stack:** Next.js 15, React 19, TypeScript strict, Auth.js v5 con JWT, Prisma 6/MySQL 8.4, Vitest y Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-16-inactividad-sesion-design.md`

## Global Constraints

- Inactividad máxima: 30 minutos exactos.
- Avisos: cuando resten 5 minutos y 1 minuto.
- Actividad significativa: clic, teclado, navegación y peticiones protegidas; no mousemove ni scroll aislado.
- Sesiones independientes por login; las pestañas con la misma cookie comparten la sesión.
- Renovación persistente limitada a una escritura por minuto.
- El JWT conserva un máximo absoluto de 8 horas.
- Una sesión vencida nunca puede ser reactivada.
- Los JWT previos sin `sesionId` se invalidan y exigen un nuevo login.
- No se guardan formularios ni datos sensibles en almacenamiento local.
- Todo cambio de Prisma incluye migración; no usar `db:push`.
- UI, comentarios y commits en español; TypeScript strict e indentación de 4 espacios.

## Review Focus

- Dos renovaciones concurrentes en el borde de los 30 minutos no deben revivir una sesión vencida; se prueba en Task 2.
- Una petición automática futura debe poder validar sin renovar; se prueba la opción `renovar: false` en Task 2.
- Un JWT legado o con una sesión perteneciente a otro usuario debe ser rechazado; se prueba en Task 3.
- Una pestaña en segundo plano debe adoptar la renovación o cierre emitido por otra pestaña; se prueba en Task 5.
- Un fallo de red no debe extender el plazo local ni permitir operar después del vencimiento; se prueba en Task 5.

---

### Task 1: Constantes y cálculo puro de vencimiento

**Files:**
- Modify: `src/config/auth.ts`
- Create: `src/modules/auth/utils/inactividad.ts`
- Test: `src/__tests__/inactividad-sesion-utils.test.ts`

**Interfaces:**
- Produces: `INACTIVIDAD_SESION_SEGUNDOS`, `AVISO_INACTIVIDAD_SEGUNDOS`, `AVISO_URGENTE_SEGUNDOS`, `INTERVALO_REGISTRO_ACTIVIDAD_SEGUNDOS`.
- Produces: `calcularEstadoInactividad(input: CalculoInactividadInput): EstadoInactividad` and `esEventoActividadSignificativa(tipo: string): boolean`.

- [ ] **Step 1: Write the failing utility tests**

Cover these named cases in `inactividad-sesion-utils.test.ts`:

- `calcula el menor vencimiento entre inactividad y máximo absoluto`.
- `cambia a aviso con 5 minutos restantes y a urgente con 1 minuto`.
- `marca la sesión vencida al alcanzar exactamente el límite`.
- `reconoce click, keydown y navegación como actividad significativa`.
- `ignora mousemove y scroll`.

Assert exact values `1_800`, `300`, `60` and phases `"activa" | "aviso" | "urgente" | "vencida"`.

- [ ] **Step 2: Run the test and verify the missing module failure**

Run: `npm test -- src/__tests__/inactividad-sesion-utils.test.ts`

Expected: FAIL because `@/modules/auth/utils/inactividad` and the new constants do not exist.

- [ ] **Step 3: Add constants and pure interfaces/functions**

Implement:

```ts
export interface CalculoInactividadInput {
    ahoraMs: number;
    ultimaActividadMs: number;
    expiracionAbsolutaMs: number;
}

export interface EstadoInactividad {
    fase: "activa" | "aviso" | "urgente" | "vencida";
    venceEnMs: number;
    restanteSegundos: number;
    motivoVencimiento: "inactividad" | "duracion_maxima";
}

export function calcularEstadoInactividad(input: CalculoInactividadInput): EstadoInactividad;
export function esEventoActividadSignificativa(tipo: string): boolean;
```

Use the server-provided timestamps as inputs; do not read browser storage or call the network in this file.

- [ ] **Step 4: Run the utility tests**

Run: `npm test -- src/__tests__/inactividad-sesion-utils.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/config/auth.ts src/modules/auth/utils/inactividad.ts src/__tests__/inactividad-sesion-utils.test.ts
git commit -m "feat: definir tiempos de inactividad de sesion"
```

### Task 2: Persistencia atómica de sesiones individuales

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/20261216120000_sesiones_usuario_inactividad/migration.sql`
- Create: `src/modules/auth/lib/sesion-persistente.ts`
- Test: `src/__tests__/sesion-persistente.test.ts`

**Interfaces:**
- Consumes: constantes de Task 1.
- Produces: `EstadoSesionPersistente` and the three functions below.

```ts
export interface EstadoSesionPersistente {
    id: string;
    usuarioId: string;
    ultimaActividad: Date;
    expiraEn: Date;
}

export function crearSesionPersistente(usuarioId: string, ahora?: Date): Promise<EstadoSesionPersistente>;
export function validarYRenovarSesion(
    sesionId: string,
    usuarioId: string,
    opciones?: { renovar?: boolean; ahora?: Date }
): Promise<EstadoSesionPersistente | null>;
export function revocarSesionPersistente(sesionId: string, usuarioId?: string): Promise<void>;
```

- [ ] **Step 1: Write failing persistence tests with mocked Prisma**

Test creation with `expiraEn = ahora + 8 horas`; valid renewal; no write before 60 seconds; renewal at 60 seconds; `renovar: false`; rejection for revoked, absolute-expired, 30-minute-inactive, nonexistent and wrong-user sessions; and revocation scoped by `usuarioId` when supplied.

Add a concurrency case where the guarded update loses a race at the cutoff and the final read returns `null`, proving it cannot revive the row.

- [ ] **Step 2: Run the persistence test and verify failure**

Run: `npm test -- src/__tests__/sesion-persistente.test.ts`

Expected: FAIL because the persistence module and Prisma model do not exist.

- [ ] **Step 3: Add the Prisma model and relation**

Add `Usuario.sesiones SesionUsuario[]` and a mapped `SesionUsuario` model with `id`, `usuarioId`, `creadaEn`, `ultimaActividad`, `expiraEn`, `revocadaEn`, its `Usuario` relation, and indexes for `usuarioId`, `ultimaActividad`, `expiraEn` and `revocadaEn` as appropriate.

- [ ] **Step 4: Generate the versioned migration**

Run: `npm run db:migrate -- --name sesiones_usuario_inactividad`

Expected: a new migration containing `CREATE TABLE`, foreign key and indexes. If the local database is unavailable, write the equivalent MySQL migration manually and verify it with `npx prisma validate` plus `npm run db:generate`.

- [ ] **Step 5: Implement guarded validation and throttled renewal**

Use a Prisma transaction. Read and validate ownership/revocation/deadlines first; renew only when at least 60 seconds elapsed, using a guarded `updateMany` so a concurrent request cannot overwrite an expired or revoked state. Refetch after a lost race.

- [ ] **Step 6: Run persistence tests and Prisma validation**

Run: `npm test -- src/__tests__/sesion-persistente.test.ts`

Run: `npx prisma validate`

Expected: both PASS.

- [ ] **Step 7: Commit**

```bash
git add prisma/schema.prisma prisma/migrations src/modules/auth/lib/sesion-persistente.ts src/__tests__/sesion-persistente.test.ts
git commit -m "feat: persistir sesiones individuales"
```

### Task 3: Integrar la sesión persistente con Auth.js y la autorización central

**Files:**
- Modify: `src/types/next-auth.d.ts`
- Modify: `src/auth.ts`
- Modify: `src/shared/lib/auth.ts`
- Test: `src/__tests__/auth-inactividad.test.ts`

**Interfaces:**
- Consumes: persistence functions from Task 2.
- Produces: JWT property `sesionId?: string`, `Session.sesionId?: string`, `SessionContext`, and `obtenerContextoSesion(opciones?): Promise<SessionContext | null>`.
- Preserves: `obtenerSessionUser(): Promise<SessionUser | null>` and `requireSessionUser(): Promise<SessionUser>`.

```ts
export interface SessionContext {
    user: SessionUser;
    session: EstadoSesionPersistente;
}

export function obtenerContextoSesion(
    opciones?: { renovar?: boolean }
): Promise<SessionContext | null>;
```

- [ ] **Step 1: Write failing central-auth tests**

Mock `auth`, Prisma user lookup and the Task 2 service. Assert:

- initial login creates one persistent session and copies its id to the JWT;
- `trigger: "update"` reuses `token.sesionId` and does not create a duplicate;
- the session callback exposes `sesionId` for server use;
- valid context returns the active user and session state;
- missing legacy `sesionId`, wrong owner, revoked or expired session returns `null`;
- `requireSessionUser()` still throws the established Spanish error when context is invalid;
- `obtenerContextoSesion({ renovar: false })` passes the non-renewing option through.

- [ ] **Step 2: Run the auth test and verify failure**

Run: `npm test -- src/__tests__/auth-inactividad.test.ts`

Expected: FAIL because the token/session types and context function are missing.

- [ ] **Step 3: Create the persistent row only on initial Auth.js login**

In `jwt`, create the row only when `user` is present and no `token.sesionId` exists, after resolving the active database user. Preserve the id on later callback executions. Add the id to the `session` callback and declaration merging.

- [ ] **Step 4: Centralize server enforcement**

Implement `obtenerContextoSesion`; require institutional email, `session.user.id`, `session.sesionId`, a valid persistent session and an active current `Usuario`. Make existing `obtenerSessionUser` delegate to it, so all current Server Actions gain server-side inactivity enforcement without per-action edits.

- [ ] **Step 5: Run focused and existing authorization tests**

Run: `npm test -- src/__tests__/auth-inactividad.test.ts src/__tests__/alcance-acciones.test.ts src/__tests__/productos-action.test.ts`

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/types/next-auth.d.ts src/auth.ts src/shared/lib/auth.ts src/__tests__/auth-inactividad.test.ts
git commit -m "feat: aplicar inactividad en autorizacion"
```

### Task 4: Acciones de actividad, revocación y mensajes de cierre

**Files:**
- Modify: `src/config/auth.ts`
- Modify: `src/modules/auth/actions/auth.action.ts`
- Modify: `src/modules/auth/utils/mensajes.ts`
- Test: `src/__tests__/auth-inactividad-actions.test.ts`
- Test: `src/__tests__/mensajes-auth.test.ts`

**Interfaces:**
- Consumes: `obtenerContextoSesion`, `revocarSesionPersistente` and Task 1 constants.
- Produces: `EstadoActividadCliente`, `registrarActividadSesion()` and `cerrarSesionPorExpiracion(motivo)`.

```ts
export type MotivoCierreSesion = "inactividad" | "duracion_maxima";

export interface EstadoActividadCliente {
    servidorAhoraMs: number;
    ultimaActividadMs: number;
    inactividadExpiraEnMs: number;
    absolutaExpiraEnMs: number;
}

export function registrarActividadSesion(): Promise<EstadoActividadCliente>;
export function cerrarSesionPorExpiracion(motivo: MotivoCierreSesion): Promise<void>;
```

- [ ] **Step 1: Write failing action and message tests**

Assert that activity returns all four timestamps from validated server state; invalid activity throws the standard session error; voluntary logout revokes before `signOut`; expiration revokes even if the inactivity deadline has passed; and each reason redirects with a distinct allow-listed query code.

Assert exact login messages:

- `Tu sesión se cerró por inactividad. Vuelve a iniciar sesión para continuar.`
- `Tu sesión alcanzó su duración máxima. Vuelve a iniciar sesión para continuar.`

- [ ] **Step 2: Run tests and verify failure**

Run: `npm test -- src/__tests__/auth-inactividad-actions.test.ts src/__tests__/mensajes-auth.test.ts`

Expected: FAIL because the actions, reason codes and messages are missing.

- [ ] **Step 3: Implement activity serialization and safe close actions**

Calculate `inactividadExpiraEnMs` from the persisted `ultimaActividad` plus 30 minutes. Validate the expiration reason against the two-value union before building the login redirect. Revoke using the JWT identity before calling Auth.js `signOut`.

- [ ] **Step 4: Run action and message tests**

Run: `npm test -- src/__tests__/auth-inactividad-actions.test.ts src/__tests__/mensajes-auth.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/config/auth.ts src/modules/auth/actions/auth.action.ts src/modules/auth/utils/mensajes.ts src/__tests__/auth-inactividad-actions.test.ts src/__tests__/mensajes-auth.test.ts
git commit -m "feat: registrar actividad y motivos de cierre"
```

### Task 5: Controlador cliente, avisos y sincronización entre pestañas

**Files:**
- Create: `src/modules/auth/hooks/use-inactividad-sesion.ts`
- Create: `src/modules/auth/components/control-inactividad-sesion.tsx`
- Modify: `src/shared/components/layout/app-layout.tsx`
- Modify: `src/shared/components/layout/app-sidebar-shell.tsx`
- Test: `src/__tests__/control-inactividad-sesion.test.tsx`

**Interfaces:**
- Consumes: Task 1 calculator and Task 4 Server Actions.
- Produces: `ControlInactividadSesion` mounted once in the protected layout.
- App layout supplies an initial `EstadoActividadCliente` derived from `obtenerContextoSesion()` to avoid trusting a client-created deadline.

- [ ] **Step 1: Write failing component tests with fake timers**

Cover:

- no dialog before 25 minutes;
- alert dialog at 5 minutes and urgent copy/countdown at 1 minute;
- `Seguir conectado` calls the server and adopts returned timestamps;
- click, keydown and route change schedule one throttled renewal, while mousemove and scroll do not;
- exact expiration calls `cerrarSesionPorExpiracion` and does not retain form data;
- rejected/network-failed renewal does not move the local deadline;
- a `BroadcastChannel` renewal updates the other tab and a close message closes it;
- absolute 8-hour expiry uses the distinct copy and cannot be extended.

Assert `role="alertdialog"`, an accessible title, keyboard-operable buttons and focus placement on `Seguir conectado`.

- [ ] **Step 2: Run the component test and verify failure**

Run: `npm test -- src/__tests__/control-inactividad-sesion.test.tsx`

Expected: FAIL because the hook and component do not exist.

- [ ] **Step 3: Implement the inactivity hook**

The hook owns timers, event listeners, one-minute client throttling and synchronization. Prefer `BroadcastChannel`; provide a `storage`-event fallback containing only timestamps/reason, never user or form data. Clean up listeners/timers on unmount. Use server timestamps to calculate clock offset.

- [ ] **Step 4: Implement the accessible warning component**

Render a controlled `role="alertdialog"` overlay with the approved Spanish copy, countdown, `Seguir conectado` and `Cerrar sesión`. Do not reuse `SimpleModal` because it requires a trigger and allows dismissal without choosing an action; keep this security dialog non-dismissible except through its two actions.

- [ ] **Step 5: Wire the controller into the protected layout**

Have `AppLayout` call `obtenerContextoSesion()` once, derive `EstadoActividadCliente`, and pass it through `AppSidebarShell` to `ControlInactividadSesion`. Preserve the existing redirect and profile/notification loading behavior.

- [ ] **Step 6: Run component and layout tests**

Run: `npm test -- src/__tests__/control-inactividad-sesion.test.tsx src/__tests__/boton-notificaciones-prestamos.test.tsx`

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/modules/auth/hooks/use-inactividad-sesion.ts src/modules/auth/components/control-inactividad-sesion.tsx src/shared/components/layout/app-layout.tsx src/shared/components/layout/app-sidebar-shell.tsx src/__tests__/control-inactividad-sesion.test.tsx
git commit -m "feat: avisar y cerrar sesiones inactivas"
```

### Task 6: Documentación y verificación integral

**Files:**
- Modify: `docs/specs/spec-autenticacion-google.md`
- Modify as required by failures: files touched in Tasks 1–5 only

**Interfaces:**
- Consumes: complete feature from Tasks 1–5.
- Produces: documented and verified behavior ready for review.

- [ ] **Step 1: Update the authentication specification**

Document the 30-minute inactivity limit, 5/1-minute warnings, significant activity definition, independent persistent sessions, 8-hour absolute maximum, server enforcement, legacy-token relogin and the two login messages.

- [ ] **Step 2: Regenerate Prisma Client and run focused tests**

Run: `npm run db:generate`

Run: `npm test -- src/__tests__/inactividad-sesion-utils.test.ts src/__tests__/sesion-persistente.test.ts src/__tests__/auth-inactividad.test.ts src/__tests__/auth-inactividad-actions.test.ts src/__tests__/mensajes-auth.test.ts src/__tests__/control-inactividad-sesion.test.tsx`

Expected: PASS.

- [ ] **Step 3: Run the complete test suite**

Run: `npm test`

Expected: all tests PASS; fix only regressions caused by this feature.

- [ ] **Step 4: Run static and production checks**

Run: `npm run lint`

Run: `npm run build`

Expected: both exit successfully with no TypeScript or lint errors.

- [ ] **Step 5: Inspect migration and worktree diff**

Run: `git diff --check`

Run: `git status --short`

Expected: no whitespace errors, no generated secrets or unrelated files, and one versioned migration for the schema change.

- [ ] **Step 6: Commit**

```bash
git add docs/specs/spec-autenticacion-google.md
git commit -m "docs: documentar cierre por inactividad"
```
