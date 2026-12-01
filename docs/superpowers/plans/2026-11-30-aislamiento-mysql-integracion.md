# Aislamiento de MySQL para pruebas de integración Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hacer que cada ejecución de la suite MySQL use recursos exclusivos y espere disponibilidad TCP real.

**Architecture:** El runner crea un identificador Compose único, inicia MySQL con publicación efímera en loopback, descubre el puerto asignado y construye la URL validada antes de migrar. El mismo identificador acompaña al arranque, consulta y limpieza para impedir interferencias entre ejecuciones.

**Tech Stack:** Node.js/TypeScript, Docker Compose, MySQL 8.4, Prisma y Vitest.

**Spec:** `docs/superpowers/specs/2026-11-30-aislamiento-mysql-integracion-design.md`

## Global Constraints

- Healthcheck mediante TCP en `127.0.0.1`.
- Proyecto Compose y puerto exclusivos por ejecución.
- Solo loopback, esquema `inventario_integration`, usuario de integración y URL sin query/hash.
- `prisma migrate deploy`; nunca `db push`.
- Limpieza exclusiva en éxito o error; compatible con Windows y Linux.

## Review Focus

- Dos runners simultáneos no comparten proyecto, puerto ni cleanup.
- Un MySQL con socket disponible pero TCP deshabilitado no queda saludable.
- Una salida inesperada de `docker compose port` falla antes de migrar.
- Una URL descubierta fuera de loopback o con parámetros es rechazada.
- Un fallo de migración elimina solo los recursos de su propia ejecución.

---

### Task 1: Contrato aislado del runner y healthcheck TCP

**Files:**
- Modify: `docker-compose.integration.yml`
- Create: `scripts/stock-integration-runtime.ts`
- Create: `src/__tests__/stock-integration-runtime.test.ts`
- Modify: `scripts/stock-integration-database-url.ts`
- Modify: `src/__tests__/stock-integration-database-url.test.ts`

**Interfaces:**
- Produces: `crearProyectoIntegracion(runId?: string): string`.
- Produces: `leerPuertoPublicado(output: string): number`.
- Produces: `crearDatabaseUrlIntegracion(port: number): string`.

- [x] **Step 1: Escribir pruebas fallidas para proyectos únicos, salida IPv4/IPv6 válida, salida inválida, puerto dinámico seguro y rechazo de URL no local.**
- [x] **Step 2: Ejecutar las pruebas focalizadas; esperar fallos por interfaces inexistentes y configuración todavía fija.**
- [x] **Step 3: Implementar las interfaces mínimas, publicación efímera y healthcheck TCP explícito.**
- [x] **Step 4: Repetir pruebas focalizadas; esperar todas aprobadas.**
- [x] **Step 5: Commit `test: aislar runtime mysql de integracion`.**

### Task 2: Ciclo de vida concurrente y limpieza exclusiva

**Files:**
- Modify: `scripts/run-stock-integration-tests.ts`
- Modify: `package.json`
- Create: `src/__tests__/integration/stock-runner-aislamiento.integration.test.ts`
- Modify: `.github/workflows/ci.yml` si el comando CI requiere adaptación.

**Interfaces:**
- Consumes: helpers de Task 1.

- [x] **Step 1: Escribir una prueba fallida que lance dos ciclos Compose simultáneos y compruebe proyectos/puertos distintos y limpieza independiente.**
- [x] **Step 2: Ejecutarla; esperar colisión con el proyecto/puerto compartido actual.**
- [x] **Step 3: Pasar el proyecto único a cada comando Compose, descubrir el puerto antes de migrar y usarlo en `DATABASE_URL`; conservar cleanup en `finally`.**
- [x] **Step 4: Ejecutar dos suites simultáneas; esperar ambas aprobadas y cero recursos residuales.**
- [x] **Step 5: Ejecutar `npm test`, `npm run test:integration:stock`, `npx tsc --noEmit --incremental false`, `npm run build` y `git diff --check`.**
- [x] **Step 6: Solicitar revisión independiente y corregir hallazgos Critical/Important.**
- [x] **Step 7: Commit final y subir `Actualizacion_Entrada_Stock` al PR #42.**
