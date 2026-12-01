is denied.
denied.
denied.
# Validación de cabecera en salidas intercentros — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Impedir que se agreguen productos a una salida “A otros centros” hasta seleccionar el centro y la bodega receptores, y limitar el detalle a stock compatible con esa bodega.

**Architecture:** `OrdenSalidaForm` administrará la habilitación progresiva y resolverá la bodega receptora seleccionada antes de montar el detalle. `OrdenSalidaDetallesField` recibirá opcionalmente el tipo de bodega destino, reutilizará la utilidad compartida de compatibilidad para filtrar lotes y reiniciará sus líneas cuando cambie ese contexto.

**Tech Stack:** Next.js 15, React 19, TypeScript strict, Prisma types, Testing Library y Vitest.

**Spec:** `docs/superpowers/specs/2026-12-01-validacion-cabecera-salidas-design.md`

## Global Constraints

- El bloqueo nuevo aplica al tipo de salida exacto **A otros centros**.
- Antes de habilitar el detalle deben existir fecha, tipo de salida, centro receptor y bodega receptora; centro y bodega de origen también deben ser válidos para cargar stock.
- La lista de bodegas receptoras intercentros depende del centro receptor y del estado activo, no de productos ya seleccionados.
- Los productos mostrados deben ser compatibles con el tipo de la bodega receptora mediante `esProductoCompatibleConBodega`; no se duplicarán reglas de compatibilidad.
- Los flujos Consumo Interno, Merma y A otra bodega conservarán su comportamiento actual.
- No se modificarán Prisma, permisos, reglas sanitarias, recepción de préstamos ni modelo de datos.
- La interfaz, comentarios y commits se escribirán en español, con indentación de cuatro espacios y tipos explícitos.

## Review Focus

- Una fecha vacía o un centro receptor sin bodegas activas debe dejar el detalle bloqueado y mostrar orientación; lo cubren las pruebas de cabecera incompleta de la Task 2.
- Una bodega receptora ASEO no debe ofrecer lotes clínicos y una CLINICA no debe ofrecer lotes ASEO; lo cubren las pruebas parametrizadas de compatibilidad de la Task 1.
- Cambiar la bodega receptora entre tipos distintos no debe conservar productos ocultos ni campos `productoId`; lo cubre la prueba de reinicio de la Task 1 y la integración de la Task 2.
- Cambiar la bodega de origen durante una salida intercentros no debe conservar lotes del origen anterior; lo cubre la prueba de recarga y reinicio de la Task 2.
- Volver desde “A otros centros” a otro tipo y regresar no debe restaurar una bodega receptora obsoleta; lo cubre la prueba de cambio de tipo de la Task 2.

---

### Task 1: Filtrado del detalle por tipo de bodega receptora

**Files:**
- Modify: `src/modules/orden-salida/components/orden-salida-detalles-field.tsx`
- Test: `src/__tests__/orden-salida-lotes.test.tsx`

**Interfaces:**
- Consumes: `esProductoCompatibleConBodega(tipoBodega: TipoBodega, lineaProducto: string): boolean` desde `src/shared/utils/compatibilidad-bodega-producto.ts`.
- Produces: propiedad opcional `tipoBodegaDestino?: TipoBodega` en `OrdenSalidaDetallesFieldProps`; cuando existe, filtra opciones por compatibilidad y forma parte del contexto que reinicia el detalle.

- [ ] **Step 1: Escribir pruebas fallidas de filtrado por bodega receptora**

Agregar en `src/__tests__/orden-salida-lotes.test.tsx`, dentro de `OrdenSalidaDetallesField — líneas seleccionadas`, pruebas parametrizadas con estos casos y aserciones:

- `tipoBodegaDestino="ASEO"`: aparece `ASEO-1` y no aparece `CLINICO-1`.
- `tipoBodegaDestino="CLINICA"`: aparece `CLINICO-1` y no aparece `ASEO-1`.
- Sin `tipoBodegaDestino`: ambos lotes siguen disponibles, preservando el comportamiento anterior.

En cada caso, abrir el combobox y consultar las opciones por el texto del lote.

- [ ] **Step 2: Ejecutar las pruebas nuevas y comprobar el fallo**

Run: `npx vitest run src/__tests__/orden-salida-lotes.test.tsx`

Expected: FAIL porque `OrdenSalidaDetallesFieldProps` todavía no acepta `tipoBodegaDestino` o porque los lotes incompatibles continúan visibles.

- [ ] **Step 3: Implementar el filtro compatible mínimo**

En `src/modules/orden-salida/components/orden-salida-detalles-field.tsx`:

- Importar `TipoBodega` desde Prisma y `esProductoCompatibleConBodega` desde la utilidad compartida.
- Agregar `tipoBodegaDestino?: TipoBodega` a `OrdenSalidaDetallesFieldProps` y desestructurarla.
- En `stocksFiltrados`, conservar los filtros actuales de bodega origen, cantidad y caducidad, y rechazar el stock cuando exista `tipoBodegaDestino` y su `producto.linea` sea incompatible.
- Agregar `tipoBodegaDestino` a las dependencias del `useMemo`.
- Cuando el filtro deje la lista vacía con destino definido, mostrar `No hay stock compatible con la bodega de destino seleccionada.`; conservar el mensaje actual cuando no exista destino.

- [ ] **Step 4: Ejecutar las pruebas y comprobar que pasan**

Run: `npx vitest run src/__tests__/orden-salida-lotes.test.tsx`

Expected: PASS en todos los casos del archivo.

- [ ] **Step 5: Escribir la prueba fallida de reinicio por cambio de destino**

Agregar una prueba que renderice con `tipoBodegaDestino="CLINICA"`, seleccione `CLINICO-1`, compruebe que `input[name='productoId']` vale `20`, vuelva a renderizar con `tipoBodegaDestino="ASEO"` y compruebe:

- `input[name='productoId']` vale `""`.
- El combobox vuelve a mostrar `Seleccione stock disponible...`.
- `onLineasSeleccionadasChange` termina recibiendo `[]`.

- [ ] **Step 6: Ejecutar la prueba de reinicio y comprobar el fallo**

Run: `npx vitest run src/__tests__/orden-salida-lotes.test.tsx -t "reinicia el detalle al cambiar el tipo de bodega receptora"`

Expected: FAIL porque el efecto de reinicio todavía no depende de `tipoBodegaDestino`.

- [ ] **Step 7: Incorporar el destino al contexto de reinicio**

Agregar `tipoBodegaDestino` a las dependencias del efecto que restablece `nextId` y `detalles`. No crear un segundo efecto de limpieza.

- [ ] **Step 8: Ejecutar la prueba del componente completa**

Run: `npx vitest run src/__tests__/orden-salida-lotes.test.tsx`

Expected: PASS.

- [ ] **Step 9: Registrar el cambio del componente**

```bash
git add src/modules/orden-salida/components/orden-salida-detalles-field.tsx src/__tests__/orden-salida-lotes.test.tsx
git commit -m "feat(salidas): filtrar detalle por bodega receptora"
```

### Task 2: Habilitación progresiva del formulario intercentros

**Files:**
- Modify: `src/modules/orden-salida/components/orden-salida-form.tsx`
- Test: `src/__tests__/traspaso-bodega-form.test.tsx`
- Test: `src/__tests__/orden-salida-lotes.test.tsx`

**Interfaces:**
- Consumes: `OrdenSalidaDetallesField` con `tipoBodegaDestino?: TipoBodega`, producido por la Task 1.
- Produces: flujo “A otros centros” con bodegas receptoras seleccionables antes del detalle, estado `fecha` controlado, cálculo `detalleHabilitado` y reinicio mediante una clave de contexto.

- [ ] **Step 1: Sustituir la prueba que expresa la dependencia circular actual**

En `src/__tests__/traspaso-bodega-form.test.tsx`, reemplazar `filtra las bodegas incompatibles del centro receptor en préstamos intercentros` por `ofrece las bodegas activas del centro receptor antes de agregar productos`.

La prueba debe cambiar a **A Otros Centros** sin seleccionar lotes y comprobar que el selector `Bodega destino (Centro receptor)`:

- Incluye `Farmacia Puerto` y `Aseo Puerto`, porque aún no corresponde filtrar por producto.
- Excluye una bodega inactiva agregada al fixture.
- Mantiene el detalle oculto y muestra `Complete fecha, tipo de salida, centro de destino y bodega de destino para agregar productos.`

- [ ] **Step 2: Escribir pruebas fallidas para la habilitación y compatibilidad integradas**

Agregar pruebas con los siguientes nombres y aserciones:

- `habilita el detalle al seleccionar centro y bodega receptores`: seleccionar una bodega CLINICA; desaparece el aviso, aparece el combobox de producto, `LOTE-CLINICO` está disponible y `LOTE-ASEO` no.
- `vuelve a bloquear el detalle cuando se elimina la fecha`: habilitar el flujo intercentros, vaciar el campo Fecha y comprobar que desaparece el combobox de producto y reaparece el aviso.
- `mantiene bloqueado el detalle cuando el centro receptor no tiene bodegas activas`: seleccionar ese centro; la opción informa que no hay bodegas disponibles, no existe combobox de producto y permanece el aviso.
- `vuelve a bloquear y limpia el detalle al cambiar el centro receptor`: seleccionar destino y lote, cambiar centro; la bodega destino queda vacía, aparece el aviso y no existe `input[name='productoId']`.
- `reinicia el detalle al cambiar la bodega receptora`: seleccionar destino CLINICA y lote clínico, cambiar a destino ASEO; el nuevo combobox no conserva producto y solo ofrece `LOTE-ASEO`.

- [ ] **Step 3: Ejecutar las pruebas intercentros y comprobar el fallo**

Run: `npx vitest run src/__tests__/traspaso-bodega-form.test.tsx`

Expected: FAIL porque las bodegas intercentros aún dependen de `hayLineasSeleccionadas` y el detalle siempre está montado.

- [ ] **Step 4: Implementar la selección del destino antes del detalle**

En `src/modules/orden-salida/components/orden-salida-form.tsx`:

- Convertir Fecha en estado controlado `fecha`, inicializado con `toDateInputValue()`, y enlazar `value`/`onChange` al `Input` existente.
- Cambiar `bodegasOtrosCentrosDisponibles` para filtrar solamente por `centroDestinoId` y `estado`; eliminar sus dependencias de `hayLineasSeleccionadas` y `lineasSeleccionadas`.
- Actualizar la opción vacía de la bodega receptora: `No hay bodegas disponibles para el centro seleccionado` cuando la lista esté vacía y `Seleccione la bodega destino` en caso contrario.
- Resolver `bodegaDestinoOtroCentro` desde `bodegasOtrosCentrosDisponibles` y `bodegaDestinoOtroCentroId`.
- Calcular `detalleIntercentrosHabilitado` exigiendo `fecha`, `tipoSalida`, `centroSeleccionado`, `bodegaId`, `centroDestinoId` y `bodegaDestinoOtroCentroId` no vacíos, además de una bodega receptora resuelta.
- En la sección Detalle, para **A otros centros**, montar `OrdenSalidaDetallesField` solo cuando `detalleIntercentrosHabilitado` sea verdadero; en caso contrario mostrar el aviso exacto de la especificación.
- Pasar `tipoBodegaDestino={bodegaDestinoOtroCentro.tipo}` al detalle intercentros. En los demás tipos no pasar la propiedad.
- Mantener `onLineasSeleccionadasChange` para que **A otra bodega** conserve el cálculo de destinos por productos.

- [ ] **Step 5: Ejecutar las pruebas intercentros y comprobar que pasan**

Run: `npx vitest run src/__tests__/traspaso-bodega-form.test.tsx`

Expected: PASS.

- [ ] **Step 6: Escribir pruebas fallidas de limpieza de contextos obsoletos**

Agregar estas pruebas:

- En `src/__tests__/traspaso-bodega-form.test.tsx`, `no restaura la bodega receptora al salir y volver al flujo intercentros`: seleccionar centro y bodega receptores, cambiar a Consumo Interno y regresar a A Otros Centros; el selector de bodega receptora debe valer `""` y el detalle debe estar bloqueado.
- En `src/__tests__/orden-salida-lotes.test.tsx`, ampliar `pide los lotes de la nueva bodega al cambiarla` o agregar `reinicia el detalle al cambiar la bodega de origen`: en un flujo intercentros habilitado, seleccionar un lote, cambiar la bodega de origen, esperar `listarLotesDisponibles("b2")` y comprobar que el producto seleccionado ya no existe.

- [ ] **Step 7: Ejecutar las pruebas de limpieza y comprobar el fallo**

Run: `npx vitest run src/__tests__/traspaso-bodega-form.test.tsx src/__tests__/orden-salida-lotes.test.tsx`

Expected: FAIL en cualquier contexto que aún conserve selección obsoleta.

- [ ] **Step 8: Implementar los reinicios de contexto mínimos**

En `orden-salida-form.tsx`:

- Incorporar un `resetKey` numérico para el detalle.
- Incrementarlo al cambiar la bodega de origen y al cambiar la bodega receptora seleccionada.
- Usarlo como `key` de `OrdenSalidaDetallesField` sin alterar la recarga existente de lotes.
- Al cambiar `tipoSalida` desde **A otros centros** a otro valor, limpiar `bodegaDestinoOtroCentroId`; al volver, exigir una nueva selección explícita.
- Conservar la selección del centro receptor salvo que deje de pertenecer a `otrosCentrosDisponibles`; cambiar de centro siempre debe limpiar la bodega receptora.

- [ ] **Step 9: Ejecutar las pruebas focalizadas del formulario**

Run: `npx vitest run src/__tests__/traspaso-bodega-form.test.tsx src/__tests__/orden-salida-lotes.test.tsx src/__tests__/orden-salida-ui.test.tsx`

Expected: PASS.

- [ ] **Step 10: Ejecutar verificación estática y suite completa**

Run: `npm run lint`

Expected: exit code 0, sin errores.

Run: `npm test -- --run`

Expected: exit code 0, toda la suite PASS.

- [ ] **Step 11: Registrar el formulario y sus pruebas**

```bash
git add src/modules/orden-salida/components/orden-salida-form.tsx src/__tests__/traspaso-bodega-form.test.tsx src/__tests__/orden-salida-lotes.test.tsx
git commit -m "feat(salidas): validar destino antes del detalle"
```

