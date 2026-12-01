# Centros y Bodegas Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Integrar la administración de bodegas en el detalle de cada centro de salud y retirar el tab independiente de Bodegas.

**Architecture:** `MantenedoresTabs` delegará el tab Centros a `CentrosMantenedor`, responsable de interpretar `centroId` y alternar lista/detalle. `CentroDetalle` compondrá las acciones del centro y una `BodegasTabla` contextual; las Server Actions reforzarán que el centro sea inmutable y esté activo antes de crear o activar bodegas.

**Tech Stack:** Next.js 15 App Router, React 19, TypeScript strict, Prisma/MySQL, Server Actions, Zod, Tailwind/shadcn, Vitest y Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-01-centros-bodegas-design.md`

## Global Constraints

- Solo administradores pueden acceder a estas operaciones.
- No modificar `prisma/schema.prisma` ni crear migraciones.
- Mantener Server Actions, Zod, `AuditLogger` y `revalidatePath("/mantenedores")`.
- No desactivar centros, bodegas o usuarios en cascada.
- Conservar los bloqueos de bodegas con stock positivo y centros con bodegas o usuarios activos.
- UI, comentarios y commits en español; indentación de cuatro espacios y TypeScript strict.

## Review Focus

- Un `centroId` inexistente debe volver a la lista, limpiar el parámetro e informar el error; cubierto en Task 2.
- Una URL antigua con `tab=bodegas` debe normalizarse a `tab=centros`; cubierto en Task 2.
- Una llamada directa no debe crear ni activar una bodega bajo un centro inactivo; cubierto en Task 1.
- Una edición manipulada no debe trasladar una bodega a otro centro; cubierto en Task 1.
- Un centro inactivo debe permitir editar una bodega mientras permanezca inactiva, pero no crearla o activarla; cubierto en Tasks 1 y 2.

---

### Task 1: Reforzar las reglas de centro en las Server Actions de bodegas

**Files:**
- Modify: `src/modules/mantenedores/actions/mantenedores.action.ts`
- Test: `src/__tests__/mantenedores-crud.action.test.ts`

**Interfaces:**
- Consumes: `crearBodega`, `editarBodega`, `toggleEstadoBodega`, `prisma.centro.findUnique` y el `centroId` persistido.
- Produces: `validarCentroActivo(centroId: string): Promise<void>` privada; `ActionState` legible para centro inexistente/inactivo; `editarBodega` rechaza cambios de centro.

- [ ] **Step 1: Escribir pruebas fallidas de creación bajo centro inválido**

Agregar casos con `prisma.centro.findUnique` en `null` y `{ estado: false }`. Verificar `ok === false`, mensajes exactos `"El centro de salud no existe."` y `"No se puede crear ni activar una bodega mientras el centro de salud esté inactivo."`, y que `bodega.create` no se invoque.

- [ ] **Step 2: Escribir la prueba fallida de inmutabilidad**

Devolver bodega previa con `centroId: "c-1"`, enviar `centroId: "c-2"` y comprobar `"No se puede cambiar una bodega a otro centro de salud."`, sin transacción ni actualización.

- [ ] **Step 3: Escribir pruebas fallidas de activación bajo centro inactivo**

Cubrir `editarBodega` con estado final activo y `toggleEstadoBodega` con `estado=true`; verificar rechazo antes de actualizar. Cubrir también editar una bodega inactiva manteniéndola inactiva sin exigir centro activo.

- [ ] **Step 4: Confirmar los fallos esperados**

Run: `npm test -- src/__tests__/mantenedores-crud.action.test.ts`

Expected: FAIL exclusivamente en los casos nuevos.

- [ ] **Step 5: Implementar la validación**

Crear `validarCentroActivo(centroId: string): Promise<void>` usando `prisma.centro.findUnique({ where: { id: centroId }, select: { estado: true } })` y los mensajes exactos de Step 1.

- [ ] **Step 6: Aplicar validación e inmutabilidad**

Validar siempre antes de crear; al editar, rechazar primero el cambio de `centroId` y validar el centro persistido solo si el estado final es activo; al alternar, validar `previo.centroId` solo al activar. Mantener auditoría, stock y compatibilidad transaccional.

- [ ] **Step 7: Ajustar mocks exitosos y verificar**

Configurar centro activo en los casos existentes que crean o activan bodegas.

Run: `npm test -- src/__tests__/mantenedores-crud.action.test.ts src/__tests__/perfil-visualizador-drogueria.test.ts`

Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add src/modules/mantenedores/actions/mantenedores.action.ts src/__tests__/mantenedores-crud.action.test.ts
git commit -m "feat: validar centro al administrar bodegas"
```

### Task 2: Implementar la experiencia unificada de Centros y Bodegas

**Files:**
- Create: `src/modules/mantenedores/components/centros/centros-mantenedor.tsx`
- Create: `src/modules/mantenedores/components/centros/centro-detalle.tsx`
- Modify: `src/modules/mantenedores/components/centros/centros-tabla.tsx`
- Modify: `src/modules/mantenedores/components/bodegas/bodega-form-modal.tsx`
- Modify: `src/modules/mantenedores/components/bodegas/bodegas-tabla.tsx`
- Modify: `src/modules/mantenedores/components/mantenedores-tabs.tsx`
- Test: `src/__tests__/mantenedores-crud-ui.test.tsx`

**Interfaces:**
- Consumes: `Centro[]`, `BodegaConCentro[]`, `useRouter`, `useSearchParams` y acciones existentes.
- Produces: `CentrosMantenedor({ centros, bodegas })`; `CentroDetalle({ centro, bodegas, onVolver })`; `CentrosTabla({ centros, bodegas, onAdministrar })`; `BodegasTabla({ bodegas, centro })`; `BodegaFormModal({ bodega, centro, isOpen, onClose })`; `TabKey = "usuarios" | "centros" | "unidades"`.

- [ ] **Step 1: Preparar mocks configurables de navegación**

Definir `replaceMock` y `searchParamsMock` a nivel del test; devolverlos desde `useRouter`/`useSearchParams` y reiniciarlos en `beforeEach`.

- [ ] **Step 2: Escribir pruebas fallidas de tabs y URLs**

Esperar tres tabs. Con `tab=bodegas`, comprobar Centros y `replaceMock("/mantenedores?tab=centros", { scroll: false })`. Desde `tab=centros&centroId=c-1`, pulsar Usuarios y esperar `/mantenedores?tab=usuarios`.

- [ ] **Step 3: Escribir pruebas fallidas de lista y acceso al detalle**

Verificar conteo por centro; pulsar **Administrar CESFAM Barón** y esperar `/mantenedores?tab=centros&centroId=c-1`. Mantener búsqueda, filtro, creación y edición actuales.

- [ ] **Step 4: Escribir pruebas fallidas de detalle y regreso seguro**

Con `centroId=c-1`, verificar encabezado, estado, cantidad y solo sus bodegas; **Volver a centros** produce `/mantenedores?tab=centros`. Con id inexistente, esperar lista, `toast.error("El centro de salud seleccionado no fue encontrado.")` una vez y URL limpia.

- [ ] **Step 5: Escribir pruebas fallidas de bodegas contextuales**

Al crear, esperar `<input type="hidden" name="centroId" value="c-1">`, ausencia del selector Centro y tipo `CLINICA`. Verificar búsqueda/estado, ausencia de columna Centro y mensajes `"Este centro aún no tiene bodegas."` y `"No se encontraron bodegas con los filtros aplicados."`.

- [ ] **Step 6: Escribir pruebas fallidas para centro inactivo**

Esperar aviso, **Nueva bodega** y Activar deshabilitados, Editar disponible y control de estado deshabilitado en el modal.

- [ ] **Step 7: Confirmar los fallos esperados**

Run: `npm test -- src/__tests__/mantenedores-crud-ui.test.tsx`

Expected: FAIL por ausencia del detalle, contratos contextuales y normalización.

- [ ] **Step 8: Implementar formulario y tabla contextuales**

Cambiar formulario de `centros` a `centro`, enviar id oculto y mostrar nombre. Cambiar tabla a `{ bodegas, centro }`, eliminar filtro/columna Centro y conservar búsqueda, estado, tipo y acciones. Aplicar mensajes exactos y restricciones de centro inactivo.

- [ ] **Step 9: Adaptar la lista de centros**

Añadir `bodegas` y `onAdministrar`; mostrar total por `centroId` y botón `aria-label="Administrar <nombre>"`. Conservar operaciones existentes.

- [ ] **Step 10: Implementar `CentroDetalle`**

Mostrar regreso, nombre, estado, conteo y acciones de editar/activar/desactivar con confirmaciones actuales. Renderizar `BodegasTabla` filtrada. Extraer helper compartido solo si evita duplicación real.

- [ ] **Step 11: Implementar `CentrosMantenedor`**

Leer `centroId`: válido muestra detalle filtrado; ausente muestra lista; inválido limpia con `router.replace`, emite toast una sola vez desde un efecto y muestra lista.

- [ ] **Step 12: Simplificar `MantenedoresTabs`**

Eliminar el tab Bodegas y renderizar `CentrosMantenedor`. Mapear `tab=bodegas` a Centros desde un efecto y borrar `centroId` al cambiar de tab.

- [ ] **Step 13: Verificar la suite UI**

Run: `npm test -- src/__tests__/mantenedores-crud-ui.test.tsx src/__tests__/mantenedores-ui.test.tsx`

Expected: PASS.

- [ ] **Step 14: Commit**

```bash
git add src/modules/mantenedores/components/centros src/modules/mantenedores/components/bodegas/bodega-form-modal.tsx src/modules/mantenedores/components/bodegas/bodegas-tabla.tsx src/modules/mantenedores/components/mantenedores-tabs.tsx src/__tests__/mantenedores-crud-ui.test.tsx
git commit -m "feat: administrar bodegas desde centros de salud"
```

### Task 3: Verificación integral

**Files:**
- Modify if required by failures: files changed in Tasks 1-2 only
- Verify: `docs/superpowers/specs/2026-12-01-centros-bodegas-design.md`

**Interfaces:**
- Consumes: Tasks 1-2.
- Produces: funcionalidad verificada, sin cambios ajenos.

- [ ] **Step 1: Ejecutar todas las pruebas**

Run: `npm test`

Expected: PASS.

- [ ] **Step 2: Ejecutar lint**

Run: `npm run lint`

Expected: exit 0. Si Next.js 15 no reconoce `next lint`, registrar la limitación y usar el mecanismo ya adoptado, sin cambiar dependencias.

- [ ] **Step 3: Ejecutar build**

Run: `npm run build`

Expected: exit 0 y TypeScript satisfactorio.

- [ ] **Step 4: Verificar manualmente**

Con `npm run dev`, comprobar tres tabs; lista/detalle/regreso/recarga; centro fijo al crear/editar bodega; bloqueos de centro inactivo y stock; adaptación móvil; URL antigua.

- [ ] **Step 5: Revisar el diff**

Run: `git diff --check` y `git status --short`

Expected: sin errores de whitespace ni archivos ajenos.

- [ ] **Step 6: Commit solo si hubo ajustes**

```bash
git add <archivos-ajustados>
git commit -m "test: verificar flujo de centros y bodegas"
```

### Task 4: Unificar el orden de bloqueo y cubrir el intercalado simultáneo

**Files:**
- Modify: `src/modules/mantenedores/utils/bodega-transaccional.ts`
- Modify: `src/__tests__/integration/compatibilidad-stock-concurrencia.integration.test.ts`
- Test: `src/__tests__/mantenedores-crud.action.test.ts`

**Interfaces:**
- Consumes: `bloquearBodegasPorId`, `bloquearCentroPorId`, `actualizarBodegaTransaccional`.
- Produces: orden único `Bodega → Centro` para bodegas existentes y escenario MySQL simultáneo sin interbloqueo.

- [ ] **Step 1:** Añadir un escenario MySQL que inicie entrada y edición desde la misma barrera; comprobar espera observable, ausencia de error de interbloqueo y resultado de negocio coherente.
- [ ] **Step 2:** Ejecutar `npm run test:integration:stock:runner` y confirmar el fallo con el orden actual `Centro → Bodega`.
- [ ] **Step 3:** Mover `bloquearCentroPorId` después de `bloquearBodegasPorId` en `actualizarBodegaTransaccional`, validando el centro solo cuando el estado final sea activo.
- [ ] **Step 4:** Ejecutar la integración y las pruebas de acciones; esperado: PASS.
- [ ] **Step 5:** Commit `fix: ordenar bloqueos de bodegas y centros`.

### Task 5: Hacer atómica la desactivación de bodegas y centros

**Files:**
- Create: `src/modules/mantenedores/utils/centro-transaccional.ts`
- Modify: `src/modules/mantenedores/utils/bodega-transaccional.ts`
- Modify: `src/modules/mantenedores/actions/mantenedores.action.ts`
- Modify: `src/__tests__/mantenedores-crud.action.test.ts`
- Modify: `src/__tests__/integration/compatibilidad-stock-concurrencia.integration.test.ts`

**Interfaces:**
- Produces: `crearBodegaTransaccional(tx, input)`, `cambiarEstadoCentroTransaccional(tx, input)` y validación de stock bajo el bloqueo de `actualizarBodegaTransaccional`.

- [ ] **Step 1:** Añadir pruebas fallidas de acciones que exijan bloqueo, consulta de stock y actualización dentro de una misma transacción.
- [ ] **Step 2:** Añadir carreras MySQL: entrada frente a desactivación de bodega; creación y activación de bodega frente a desactivación de centro.
- [ ] **Step 3:** Confirmar RED en pruebas focalizadas.
- [ ] **Step 4:** Extraer callbacks transaccionales y hacer que las Server Actions los consuman sin consultas de saldo previas.
- [ ] **Step 5:** Ejecutar pruebas de acciones e integración; esperado: PASS y estados finales coherentes.
- [ ] **Step 6:** Commit `fix: serializar desactivaciones de mantenedores`.

### Task 6: Restaurar el historial de navegación

**Files:**
- Modify: `src/modules/mantenedores/components/centros/centros-mantenedor.tsx`
- Modify: `src/__tests__/mantenedores-crud-ui.test.tsx`

**Interfaces:**
- Produces: `router.push` al abrir detalle, `router.back` al regresar y `router.replace` solo para normalización.

- [ ] **Step 1:** Ajustar mocks y añadir pruebas fallidas de `push` y `back`.
- [ ] **Step 2:** Confirmar RED con la suite UI focalizada.
- [ ] **Step 3:** Implementar la navegación mínima y conservar el reemplazo de identificadores inválidos.
- [ ] **Step 4:** Ejecutar suite UI; esperado: PASS.
- [ ] **Step 5:** Commit `fix: conservar historial de centros`.

### Task 7: Verificación del complemento y actualización del PR

**Files:**
- Verify: todos los archivos modificados en Tasks 4-6.

- [ ] **Step 1:** Ejecutar `npm run test:integration:stock`; esperado: PASS.
- [ ] **Step 2:** Ejecutar `npm test`; esperado: PASS.
- [ ] **Step 3:** Ejecutar `npm run build`; esperado: PASS.
- [ ] **Step 4:** Ejecutar `git diff --check` y revisar el alcance.
- [ ] **Step 5:** Solicitar revisión final, corregir bloqueantes en una pasada y enviar los commits autorizados al PR #43.

### Task 8: Hacer seguro el regreso desde enlaces directos

**Files:**
- Modify: `src/modules/mantenedores/components/centros/centros-mantenedor.tsx`
- Test: `src/__tests__/mantenedores-crud-ui.test.tsx`

**Interfaces:**
- Consumes: `router.push`, `router.back`, `router.replace`, `centroId`.
- Produces: una referencia booleana local que distingue detalle abierto desde la lista de detalle cargado directamente.

- [ ] **Step 1:** Añadir pruebas fallidas: abrir desde lista y volver llama `back`; renderizar directamente `centroId=c-1` y volver llama `replace("/mantenedores?tab=centros", { scroll: false })` sin llamar `back`.
- [ ] **Step 2:** Ejecutar `npm test -- src/__tests__/mantenedores-crud-ui.test.tsx`; esperado: falla el caso de enlace directo.
- [ ] **Step 3:** Registrar con `useRef(false)` la apertura desde lista, activarlo antes de `router.push` y decidir en `volver` entre `back` y la normalización de lista.
- [ ] **Step 4:** Repetir la suite UI; esperado: PASS.
- [ ] **Step 5:** Commit junto con Task 9 como `fix: asegurar navegación y observación de bloqueos`.

### Task 9: Conservar la dirección de la espera MySQL

**Files:**
- Modify: `src/__tests__/integration/compatibilidad-stock-concurrencia.integration.test.ts`

**Interfaces:**
- Produces: identidad `{ connectionId, threadId }` por transacción; comparación directa de `REQUESTING_THREAD_ID` y `BLOCKING_THREAD_ID`.

- [ ] **Step 1:** Añadir una prueba del comparador que rechace primaria/secundaria invertidas y acepte únicamente secundaria solicitante frente a primaria bloqueante; la variante de barrera sigue aceptando ambos sentidos.
- [ ] **Step 2:** Confirmar RED con la suite de integración focalizada.
- [ ] **Step 3:** Capturar `THREAD_ID` junto a `CONNECTION_ID()` desde `performance_schema.threads`; seleccionar los IDs de hilo directamente desde `data_lock_waits` y eliminar el fallback por IDs de transacción.
- [ ] **Step 4:** Ejecutar `npm run test:integration:stock:runner` varias veces; esperado: 18 pruebas aprobadas y dirección estricta.
- [ ] **Step 5:** Ejecutar `npm test`, `npm run build` y `git diff --check`; esperado: PASS sin archivos ajenos.
- [ ] **Step 6:** Commit junto con Task 8 y solicitar autorización antes de actualizar el PR #43.
