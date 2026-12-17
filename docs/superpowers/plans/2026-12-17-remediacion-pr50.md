# Remediación PR #50 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Resolver todos los hallazgos bloqueantes e importantes del PR #50 y actualizarlo sobre el `main` vigente.

**Architecture:** La rama se rebasa sobre `origin/main`; el cierre vencido usa una identidad limitada y específica, mientras las operaciones siguen protegidas. Cliente y servidor comparten identidad de sesión, el shell puede retirar contenido offline y las transiciones persistentes generan auditoría idempotente.

**Tech Stack:** Next.js 15, React 19, TypeScript strict, Auth.js v5, Prisma/MySQL, Vitest/Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-17-remediacion-pr50-design.md`

## Global Constraints

- Cierre tras 30 minutos sin actividad; avisos a 5 y 1 minuto; máximo absoluto de 8 horas.
- El servidor es la autoridad y una identidad de cierre pendiente no autoriza operaciones de negocio.
- No exponer correo, token, cookie ni clave idempotente en auditoría.
- Toda modificación de Prisma incluye migración versionada; no usar `db:push`.
- Mantener perfil de usuario, imagen y modo oscuro incorporados en `main`.
- UI, comentarios y commits en español; TypeScript strict e indentación de 4 espacios.

## Review Focus

- POST de cierre al cumplir 8 horas atraviesa middleware, pero otro Server Action sigue bloqueado.
- Sin red, el contenido protegido deja de ser visible/interactivo y se limpia al volver online.
- Un mensaje de una sesión anterior nunca revoca ni cierra la sesión nueva.
- Cambiar el correo invalida inmediatamente la cuenta Google anterior.
- Reintentos concurrentes producen una sola auditoría de cierre.

---

### Task 1: Rebase e integración con perfil y tema

**Files:**
- Modify: `src/shared/components/layout/app-sidebar-shell.tsx`
- Modify: `src/shared/components/layout/app-layout.tsx`
- Modify: `src/shared/lib/auth.ts`
- Modify: `src/__tests__/menu-lateral.test.tsx`
- Delete: `.superpowers/sdd/2026-12-16-inactividad-sesion/**`
- Add: design and plan from this remediation

**Interfaces:**
- Produces: shell vigente con `ControlInactividadSesion`, `estadoActividad`, `UserProfileMenu`, imagen y tema.

- [ ] Rebasar `a5eb6ff..HEAD` sobre `origin/main`, omitiendo commits anteriores ajenos.
- [ ] Resolver conflictos conservando perfil/tema y la integración de inactividad.
- [ ] Añadir pruebas de perfil, modo oscuro y cierre manual coordinado en el shell integrado.
- [ ] Retirar artefactos `.superpowers/sdd` versionados.
- [ ] Ejecutar pruebas enfocadas, suite completa, TypeScript y build.
- [ ] Commit de integración si la resolución deja cambios sin commit.

### Task 2: Canal de cierre limitado y pantalla bloqueada offline

**Files:**
- Modify: `src/auth.config.ts`
- Modify: `src/modules/auth/actions/auth.action.ts`
- Modify: `src/modules/auth/hooks/use-inactividad-sesion.ts`
- Modify: `src/modules/auth/components/control-inactividad-sesion.tsx`
- Modify: `src/shared/components/layout/app-sidebar-shell.tsx`
- Test: `src/__tests__/auth-config-sesion.test.ts`
- Test: `src/__tests__/auth-inactividad-actions.test.ts`
- Test: `src/__tests__/control-inactividad-sesion.test.tsx`

**Interfaces:**
- Produces: cierre pendiente autorizado solo para completar cierre; estado `bloqueada` que oculta el contenido protegido y reintenta al evento `online`.

- [ ] RED: middleware permite el cierre pendiente, pero una acción de negocio continúa sin contexto válido.
- [ ] RED: al vencer offline se oculta/desmonta el contenido; al volver online se reintenta y navega.
- [ ] Implementar la entrada limitada sin ampliar autorización de negocio.
- [ ] Implementar pantalla opaca, foco seguro y recuperación de conectividad.
- [ ] Usar `Button` compartido para las acciones del diálogo.
- [ ] Ejecutar pruebas enfocadas, suite, TypeScript y build; commit.

### Task 3: Aislamiento por identidad de sesión en cliente y servidor

**Files:**
- Modify: `src/modules/auth/actions/auth.action.ts`
- Modify: `src/modules/auth/hooks/use-inactividad-sesion.ts`
- Modify: `src/modules/auth/utils/sincronizacion.ts`
- Modify: `src/shared/components/layout/app-layout.tsx`
- Modify: session client types as required
- Test: `src/__tests__/control-inactividad-sesion.test.tsx`
- Test: `src/__tests__/sincronizacion-sesion.test.ts`
- Test: `src/__tests__/auth-inactividad-actions.test.ts`

**Interfaces:**
- Produces: `sesionId` obligatorio en estado/mensajes y `sesionIdEsperada` validada antes de revocar o limpiar cookie.

- [ ] RED: evento tardío de sesión A no afecta sesión B.
- [ ] RED: acción con sesión esperada distinta no revoca ni ejecuta `signOut`.
- [ ] Añadir identidad a renovaciones, cierres manuales y automáticos.
- [ ] Ignorar mensajes de otra sesión y devolver resultado obsoleto tipado.
- [ ] Verificar concurrencia/idempotencia existente, suite, TypeScript y build; commit.

### Task 4: Coherencia de correo e invalidación administrativa

**Files:**
- Modify: `src/shared/lib/auth.ts`
- Modify: `src/modules/mantenedores/actions/mantenedores.action.ts`
- Modify: `src/modules/auth/lib/sesion-persistente.ts` if required
- Test: `src/__tests__/auth-inactividad.test.ts`
- Test: `src/__tests__/mantenedores-crud.action.test.ts`

**Interfaces:**
- Produces: comparación normalizada JWT↔Usuario y revocación de sesiones activas al cambiar correo.

- [ ] RED: JWT con correo anterior no obtiene contexto aunque el usuario siga activo.
- [ ] RED: editar correo revoca todas las sesiones activas dentro de la operación administrativa.
- [ ] Implementar ambas defensas sin revocar al editar otros campos.
- [ ] Ejecutar pruebas enfocadas, suite, TypeScript y build; commit.

### Task 5: Auditoría idempotente y verificación de integración

**Files:**
- Modify: `src/auth.ts`
- Modify: `src/modules/auth/lib/sesion-persistente.ts`
- Modify: `src/modules/auth/actions/auth.action.ts`
- Modify: `docs/specs/spec-autenticacion-google.md`
- Test: auth/session/audit tests as required

**Interfaces:**
- Produces: eventos de inicio y primera revocación con entidad/ID/motivo, sin datos sensibles ni duplicados.

- [ ] RED: crear sesión registra un inicio; reintentar cierre registra una sola revocación.
- [ ] Implementar auditoría ligada a la transición persistente efectiva.
- [ ] Actualizar documentación con aislamiento de sesión, offline y auditoría.
- [ ] Ejecutar Prisma validate/generate y migraciones en prueba desechable si está disponible.
- [ ] Ejecutar suite completa, integración stock, TypeScript, build y `git diff --check`; commit.
- [ ] Confirmar que el diff contra `origin/main` contiene solo la funcionalidad y documentación del PR.
