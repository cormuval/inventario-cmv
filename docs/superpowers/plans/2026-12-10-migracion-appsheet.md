# Migración AppSheet: ajuste a las decisiones del 2026-12-10 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Llevar el script existente `prisma/scripts/migracion-appsheet/` (PR #19) a las reglas R1–R13 del nuevo spec y ensayar la migración en `inventario_cmv_ensayo` en el servidor de la app.

**Architecture:** Se conserva la estructura actual (reglas puras por tema + `transformar.ts` + `migrar.ts` con conexiones de origen y destino, `createMany({ skipDuplicates })` con IDs originales). Cada tarea cambia un tema de reglas con TDD; la penúltima ajusta el orquestador y la última es operativa (ensayo en el servidor de la app).

**Tech Stack:** TypeScript strict, Prisma 6.19, MySQL 8.4, Vitest, tsx.

**Spec:** `docs/superpowers/specs/2026-12-10-migracion-appsheet-design.md` (reemplaza a `2026-10-29-migracion-appsheet-design.md` donde difieran). Análisis de brechas previo: el script hoy contradice R1, R3, R4, R5 (centinela), R9 (StockMinimo), R11 (Categoria) y el orden del seed.

## Global Constraints

- La base de origen `inventario` (servidor de origen) es solo lectura; el script nunca escribe en ella.
- Por defecto el script **simula**. Escribir exige `--ejecutar --base=<nombre>` con `<nombre>` igual a la base de `DESTINO_DATABASE_URL`; `--vaciar=<nombre>` exige además `--ejecutar` y el mismo nombre.
- Criterio de cuadratura en todas las tablas: **leídos = migrados + rechazados** (los lotes consolidados cuentan como rechazo `stock_consolidado`).
- Centinela de caducidad: `2099-12-31` (UTC), igual en entradas, salidas y stock.
- Fechas `DATE` se copian tal cual; `DATETIME` se interpretan en `America/Santiago`.
- Reportes fuera del repo (`migracion-appsheet-*/` ya está en `.gitignore`); contienen datos de personas.
- Repo público: sin IPs, URLs de conexión, credenciales ni datos personales en código, tests o commits.
- Idioma español, indentación de 4 espacios, imports con comentarios de categoría (ver `AGENTS.md`).
- Commits terminan con `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Tests: `npx vitest run src/__tests__/migracion-appsheet` (hoy 49 en verde, 6 archivos); al final `npx tsc --noEmit` y `npm test` completos en verde.

## Review Focus

1. **Re-ejecución sobre una base ya cargada** debe insertar 0 filas y seguir cuadrando (idempotencia con IDs conservados) — verificado en la Tarea 8, paso de re-ejecución.
2. **Lote con distinta capitalización o espacios** (`"l1 "` vs `"L1"`) debe recuperar la caducidad y consolidar stock igual — test en Tareas 5 y 6.
3. **Salida «A Otros Centros» cuyo `Destino` no coincide con ninguna bodega del centro destino** debe rechazarse con `bodega_destino_inexistente`, no cargarse con destino nulo — test en Tarea 4.
4. **`--vaciar` sobre una base con datos de pedidos** (la actual `inventario_cmv` tiene datos de prueba con pedidos) no debe fallar por FK — Tarea 8.
5. **Caducidad con año imposible (8356)** no debe abortar la carga — test en Tarea 5.

---

### Task 1: Opciones `--base` y `--limite`

**Files:**
- Modify: `prisma/scripts/migracion-appsheet/opciones.ts`
- Test: `src/__tests__/migracion-appsheet-opciones.test.ts` (nuevo)

**Interfaces:**
- Produces: `interface Opciones { ejecutar: boolean; vaciar: string | null; base: string | null; limite: number | null; salida: string; origenEnv: string | null }`; `leerOpciones(args: string[], marca: string): Opciones`; `validarOpciones(opciones: Opciones, baseDestino: string): void` (lanza `Error`).

- [ ] **Step 1: Tests que fallan**
  - `leerOpciones([], "m")` → `ejecutar:false, base:null, limite:null`.
  - `leerOpciones(["--limite=3"], "m").limite === 3`; `["--limite=0"]` y `["--limite=a"]` lanzan.
  - `validarOpciones(leer(["--ejecutar"]), "x")` lanza con mensaje que contiene `--base=x`.
  - `validarOpciones(leer(["--ejecutar","--base=x"]), "x")` no lanza; con base `y` lanza.
  - `validarOpciones(leer(["--vaciar=x","--ejecutar","--base=y"]), "x")` lanza; `["--vaciar=x"]` sin `--ejecutar` lanza.
- [ ] **Step 2:** `npx vitest run src/__tests__/migracion-appsheet-opciones.test.ts` → FAIL.
- [ ] **Step 3:** Implementar en `opciones.ts` (conservar `--salida` y `--origen-env`).
- [ ] **Step 4:** Test → PASS; suite de migración en verde.
- [ ] **Step 5:** Commit `feat(migracion): exigir --base al ejecutar y agregar --limite`.

### Task 2: Normalización y limpieza (R5 centinela, R6, R11, DATETIME)

**Files:**
- Modify: `prisma/scripts/migracion-appsheet/tipos.ts`, `prisma/scripts/migracion-appsheet/normalizar.ts`
- Test: `src/__tests__/migracion-appsheet-normalizar.test.ts`

**Interfaces:**
- Produces: `CADUCIDAD_SIN_FECHA = new Date(Date.UTC(9999, 11, 31))`; `texto()` trata `''` y `'null'` (cualquier caso, con espacios) como `null`; `limpiarCodigo(valor: Valor | undefined): string | null`; `normalizarTipoSalida(valor: string): string`; `fechaHoraSantiago(valor: Date): Date`.

- [ ] **Step 1: Tests que fallan**
  - `texto("null")`, `texto(" NULL ")`, `texto("")` → `null`.
  - `limpiarCodigo` → `null` para `"NO APLICA"`, `"no aplica"`, `"0000"`, `"1111"`, `"1234"`, `"a@cmvalparaiso.cl"`, `"CÓDIGO_PREDETERMINADO"`; `"a1b2c3d4"` → `"a1b2c3d4"`; `"0012"` → `"0012"`.
  - `normalizarTipoSalida("Consumo") === "Consumo Interno"`; `("A Otra Bodega") === "A otra bodega"`; `("Merma") === "Merma"`; `("A Otros Centros") === "A Otros Centros"`.
  - `fechaHoraSantiago(new Date("2026-07-01T00:00:00Z")).toISOString() === "2026-07-01T04:00:00.000Z"`; con `2026-01-15T00:00:00Z` → `"2026-01-15T03:00:00.000Z"` (horario de verano).
  - `CADUCIDAD_SIN_FECHA.toISOString().startsWith("2099-12-31")`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implementar. `fechaHoraSantiago` toma los componentes UTC de la fecha leída (MySQL entrega la hora local como si fuera UTC) y devuelve el instante real en `America/Santiago` usando `Intl.DateTimeFormat` para obtener el offset (sin dependencias nuevas).
- [ ] **Step 4:** Run → PASS (ajustar tests existentes que esperaban 2099).
- [ ] **Step 5:** Commit `feat(migracion): limpieza de códigos, tipos de salida y centinela 2099-12-31`.

### Task 3: Usuarios (R1, R2, R3, R4)

**Files:**
- Modify: `prisma/scripts/migracion-appsheet/reglas-usuarios.ts`, `prisma/scripts/migracion-appsheet/tipos.ts` (eliminar `USUARIO_TECNICO_ID`, `USUARIO_TECNICO_EMAIL`)
- Test: `src/__tests__/migracion-appsheet-usuarios.test.ts`

**Interfaces:**
- Consumes: bodegas transformadas con `tipo: "ASEO" | "CLINICA"` (ya existe en `reglas-maestros.ts`).
- Produces: `transformarUsuarios(filas, contexto)` sin usuario técnico; `crearResolverUsuario(usuarios): (id: string) => string | null` (sin reasignación por email del destino).

- [ ] **Step 1: Tests que fallan**
  - ADMIN ASEO (`ROL_ADMIN_ASEO_ID`) en centro `C` con una sola bodega ASEO `B9` → aceptado `{ rolId: "R03", bodegaId: "B9" }`; con 0 o 2 bodegas ASEO → rechazo `admin_aseo_sin_bodega`.
  - VISUALIZADOR (`R04`) → `rolId: "R02"`.
  - Email `x@gmail.com` → rechazo `email_externo`.
  - Usuario del centro `CENTRO_PRUEBA_ID` → rechazo `centro_prueba`.
  - Mismo email en `u1` (3 órdenes) y `u2` (0) → aceptado solo `u1`; `u2` rechazo `email_duplicado`; con 2 leídos: `aceptados.length + rechazos.length === 2`.
  - Con 2 filas válidas, `aceptados.length === 2` (sin usuario técnico).
  - `crearResolverUsuario(...)("zzz") === null`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implementar; quitar la reasignación a usuario técnico y a usuarios del destino.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(migracion): reglas de usuarios R1-R4 sin usuario técnico`.

### Task 4: Órdenes (R4, R6, R7, R8, R11)

**Files:**
- Modify: `prisma/scripts/migracion-appsheet/reglas-ordenes.ts`, `prisma/scripts/migracion-appsheet/transformar.ts`
- Test: `src/__tests__/migracion-appsheet-ordenes.test.ts`

**Interfaces:**
- Consumes: `limpiarCodigo`, `normalizarTipoSalida` (Task 2); resolver de usuario que devuelve `null` (Task 3).
- Produces: `OrdenSalidaDestino` con `centroId`, `centroDestinoId`, `bodegaDestinoId`, `estadoPrestamo: "RECEPCIONADO" | null`, `codigoRecepcion: null`; detalles de entrada con `categoria` = línea del producto; `transformarTodo` rechaza cabeceras sin detalles aceptados (`sin_detalle`).

- [ ] **Step 1: Tests que fallan**
  - Entrada con `ID_User` inexistente → rechazo `usuario_inexistente`; con `ID_Bodega` inexistente → `bodega_inexistente`.
  - Salida `{ Tipo_Salida: "A Otros Centros", ID_Bodega: "bA" (centro c1), ID_Centro: "c2", Destino: "Bodega Central" }` con bodega `bC` nombre `"bodega central "` en `c2` → `{ centroId: "c1", centroDestinoId: "c2", bodegaDestinoId: "bC", destino: "Bodega Central", estadoPrestamo: "RECEPCIONADO", tipoSalida: "A Otros Centros", codigoRecepcion: null }`.
  - Mismo caso sin bodega coincidente en `c2` → rechazo `bodega_destino_inexistente`.
  - `"A Otra Bodega"` → `tipoSalida: "A otra bodega"`, `centroDestinoId === centroId`, `estadoPrestamo: null`.
  - `"Consumo"` → `"Consumo Interno"`, `estadoPrestamo: null`.
  - `Codigo_Salida: "CÓDIGO_PREDETERMINADO"` → `codigoSalida: null`; `Codigo_Recepcion: "NO APLICA"` → `null`.
  - `Enviar_Correo: "1"` → `enviarCorreo: true`, `fechaEnvioCorreo: null`; `null` → `false`.
  - Detalle de entrada `Categoria: "CLINICO"` de producto con línea `"ASEO"` → `categoria: "ASEO"`.
  - Detalle cuya orden no existe → rechazo `orden_inexistente`.
  - Cabecera sin detalles aceptados → rechazo `sin_detalle`; en `transformarTodo`, por tabla `leidos === aceptados + rechazos`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implementar. La bodega destino se busca con `claveComparable(Destino)` entre las bodegas del centro destino (mismo centro para «A otra bodega»). Quitar el sufijo de centro que hoy se agrega a `destino`.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(migracion): salidas con centro y bodega destino, estado de préstamo y limpieza`.

### Task 5: Recuperación de caducidad (R5)

**Files:**
- Create: `prisma/scripts/migracion-appsheet/caducidad.ts`
- Modify: `prisma/scripts/migracion-appsheet/transformar.ts` (aplicarla a detalles de entrada, detalles de salida y stock)
- Test: `src/__tests__/migracion-appsheet-caducidad.test.ts` (nuevo)

**Interfaces:**
- Produces: `type IndiceCaducidad = Map<string, Date>`; `claveLote(productoId: number, bodegaId: string, lote: string): string` (usa `claveComparable` en el lote); `construirIndiceCaducidad(stock: StockOrigen[], detallesEntrada: OrdenEntradaDetalleOrigen[], bodegaDeOrden: Map<string, string>): IndiceCaducidad` (prioridad Stock; solo fechas ≥ 2000 y ≤ 2040; si hay varias, la más frecuente); `resolverCaducidad(valor: Date | null, clave: string, indice: IndiceCaducidad): { fecha: Date; advertencia: "caducidad_recuperada" | "caducidad_sin_fecha" | "caducidad_lejana" | null }`.

- [ ] **Step 1: Tests que fallan**
  - Índice con `claveLote(1,"b1","L1") → 2027-03-31`: valor `1969-12-29` y lote `"l1 "` → `2027-03-31`, `caducidad_recuperada`.
  - Valor `null` sin coincidencia → `2099-12-31`, `caducidad_sin_fecha`.
  - Valor `1999-05-01` (año < 2000) sin coincidencia → `2099-12-31`, `caducidad_sin_fecha`.
  - Valor `8356-01-01` → se conserva, `caducidad_lejana` (no lanza).
  - Valor `2026-05-01` → sin cambios, `advertencia: null`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implementar y conectar en `transformar.ts` antes de las reglas de stock (la consolidación de la Task 6 usa la caducidad ya resuelta).
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(migracion): recuperar caducidades nulas o inválidas por lote`.

### Task 6: Stock (R9, R10) y descuadre

**Files:**
- Modify: `prisma/scripts/migracion-appsheet/reglas-stock.ts`, `prisma/scripts/migracion-appsheet/reporte.ts`
- Test: `src/__tests__/migracion-appsheet-stock.test.ts`

**Interfaces:**
- Produces: `transformarStock(filas, contexto)` con `stockMinimo: 0`, `cantidadDisponible` NULL → 0, `fechaUltimaActualizacion` vía `fechaHoraSantiago`; `interface FilaDescuadre { productoId: number; bodegaId: string; lote: string; caducidad: string; calculado: number; saldo: number; diferencia: number }`; `calcularDescuadreStock(migracion: MigracionTransformada): FilaDescuadre[]` (calculado = Σ detalles de entrada aceptados − Σ detalles de salida aceptados de la bodega origen + Σ recibido como destino; `diferencia = saldo − calculado`).

- [ ] **Step 1: Tests que fallan**
  - Dos filas misma clave `s1 {cant 5, fecha 2026-01-01}` y `s2 {cant 3, fecha 2026-06-01}` → un aceptado `{ id: "s2", cantidadDisponible: 8, stockMinimo: 0 }`; `s1` rechazo `stock_consolidado`.
  - Cantidad `null` → `0`. Lote vacío → `"SIN LOTE"`.
  - Producto línea `"ENFERMERÍA"` en bodega `tipo: "ASEO"` → aceptado con advertencia `linea_incompatible`; producto `"ASEO"` en bodega ASEO → sin advertencia; producto `"ASEO"` en bodega `CLINICA` → advertencia.
  - Stock de bodega inexistente → rechazo `bodega_inexistente`.
  - `calcularDescuadreStock`: entradas 10 y salidas 4 para `(1,"b1","L1",2027-03-31)` con saldo 5 → 1 fila `{ calculado: 6, saldo: 5, diferencia: -1 }`; con saldo 6 → 0 filas.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implementar; al consolidar gana la fila con `Fecha_Ultima_Actualizacion` más reciente (empate: mayor ID).
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(migracion): stock con mínimo 0, consolidación, línea incompatible y descuadre`.

### Task 7: Resumen y archivos de reporte

**Files:**
- Modify: `prisma/scripts/migracion-appsheet/reporte.ts`
- Test: `src/__tests__/migracion-appsheet-reporte.test.ts`

**Interfaces:**
- Consumes: `calcularDescuadreStock` (Task 6).
- Produces: `interface ResumenTabla { tabla: Tabla; leidos: number; migrados: number; rechazados: number; advertencias: number; insertados: number | null; cuadra: boolean }`; `archivosReporte(...)` incluye `resumen.json`, `rechazos-<tabla>.csv`, `advertencias-<tabla>.csv`, `descuadre-stock.csv`; se elimina `reasignaciones.json`.

- [ ] **Step 1: Tests que fallan**
  - Tabla con leídos 3, migrados 2, rechazados 1 → `cuadra: true`; leídos 3, migrados 1, rechazados 1 → `cuadra: false`.
  - `archivosReporte` contiene la clave `"descuadre-stock.csv"` con cabecera `productoId,bodegaId,lote,caducidad,calculado,saldo,diferencia` y no contiene `"reasignaciones.json"`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(migracion): cuadratura por tabla y reporte de descuadre de stock`.

### Task 8: Orquestador y seed

**Files:**
- Modify: `prisma/scripts/migracion-appsheet/migrar.ts`, `prisma/scripts/migracion-appsheet/transformar.ts`, `prisma/seed.ts`
- Test: `src/__tests__/migracion-appsheet-transformar.test.ts` (nuevo, solo `--limite`); verificación manual con Docker local.

**Interfaces:**
- Consumes: todo lo anterior.
- Produces: `transformarTodo(origen: DatosOrigen, contexto: { ahora: Date; limite: number | null }): MigracionTransformada`.

- [ ] **Step 1: Test que falla:** con 5 entradas y 5 salidas, `limite: 3` → 3 cabeceras de cada tipo y solo sus detalles; stock completo.
- [ ] **Step 2:** Run → FAIL; implementar el límite en `transformarTodo`; Run → PASS.
- [ ] **Step 3:** En `migrar.ts`:
  - `validarOpciones` (Task 1) antes de abrir conexiones de escritura.
  - `vaciarDestino` borra en orden: `pedidoDetalle`, `pedido`, `pedidoPlantillaAseo`, `log`, `encargadosBodega`, `stock`, detalles y órdenes de salida y entrada, `producto`, `unidad`, `usuario`, `bodega`, `centro` (conserva `rol`).
  - Ya no exige el seed antes; solo verifica que existan los roles R01–R08.
  - Orden: Centro → Bodega → Usuario → Unidad → Producto → OE → OED → OS → OSD → Stock → `ALTER TABLE Producto AUTO_INCREMENT = <max(id)+1>` → seed de administradores ejecutando `prisma/seed.ts` con `SEED_DEMO=false`.
- [ ] **Step 4:** En `prisma/seed.ts`, el upsert de administradores pasa de `update: {}` a `update: { rolId: "R01", estado: true }` (sin tocar centro/bodega de usuarios migrados). Ajustar su test si existe.
- [ ] **Step 5: Verificación local** (Docker; apagar al final solo lo que se levantó):
  - `npm run services:up && npx prisma migrate deploy` sobre una base local `inventario_cmv_ensayo`.
  - Origen: `ORIGEN_DATABASE_URL` en `.env.migracion` (ya ignorado), con el usuario de solo lectura; nunca imprimirlo.
  - Simular → todas las tablas `cuadra: true`.
  - `--ejecutar --base=inventario_cmv_ensayo --limite=3` → OK.
  - `--vaciar=inventario_cmv_ensayo --ejecutar --base=inventario_cmv_ensayo` completo → `insertados` = `migrados`.
  - Re-ejecutar sin `--vaciar` → `insertados` 0 en todas las tablas.
  - `npm run services:down`.
- [ ] **Step 6:** `npx tsc --noEmit && npm test` → verde.
- [ ] **Step 7:** Commit `feat(migracion): orquestador con límite, vaciado completo y seed al final`.

### Task 9: Ensayo en el servidor de la app (operativa, sesión principal con Renzo)

Sin código. Cada paso con escritura en el servidor de la app o GitHub se anuncia antes de ejecutarlo (autorizado por Renzo el 2026-12-10).

- [ ] **Step 1:** PR de la rama `migracion-appsheet` contra `main`; CI verde; Renzo acepta (deploy normal).
- [ ] **Step 2:** En el servidor de la app crear la base `inventario_cmv_ensayo` y otorgar al usuario de la app los mismos permisos que tiene sobre `inventario_cmv`. Las credenciales de administrador las usa el propio servidor; no se imprimen.
- [ ] **Step 3:** Actualizar el secret `ENV_PRODUCTION` (environment `produccion`) cambiando solo el nombre de base en `DATABASE_URL` a `inventario_cmv_ensayo`; redesplegar (`workflow_dispatch` de `deploy.yml`) → `prisma migrate deploy` aplica el esquema.
- [ ] **Step 4:** En el servidor de la app, desde el directorio de la app, correr la secuencia: simular → `--limite=3` → completo → re-ejecución. Origen en el servidor de origen con el usuario de solo lectura. Reportes en un directorio fuera del repo; revisar `resumen.json` (todo `cuadra: true`).
- [ ] **Step 5:** Revisión en https://inventario.cmvalparaiso.cl con Renzo: stock por bodega, préstamos (ninguno en tránsito), caducados, reportes, alcance por rol (R02 de Esperanza solo ve su centro).
- [ ] **Step 6:** Entregar a Renzo el `descuadre-stock.csv` y los rechazos por tabla (conteos en el chat; detalle solo en el servidor). Borrar reportes al cerrar el ensayo.
