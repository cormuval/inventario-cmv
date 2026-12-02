# Fecha y blanqueo de salida Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Limitar las fechas de salida al intervalo inclusivo de hoy a siete días atrás y reiniciar de forma segura el formulario tras un registro exitoso, conservando la descarga del PDF.

**Architecture:** Se mantiene `validarFechaSalida` como protección del servidor y se reflejan sus límites en el `input` de fecha. `OrdenSalidaForm` centraliza el reinicio posterior al éxito, usando estado controlado, reinicio del formulario y la clave del componente de detalles, sin eliminar el `ActionState` que contiene el identificador del comprobante.

**Tech Stack:** Next.js 15, React 19, TypeScript, Zod, Vitest y Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-02-fecha-y-blanqueo-salida-design.md`

## Global Constraints

- La fecha mínima es hoy menos siete días calendario y la máxima es hoy, ambas inclusive.
- La validación del servidor sigue siendo obligatoria aunque el navegador limite el calendario.
- Los valores de fecha del formulario representan el día local operativo, sin desplazamientos por UTC.
- Un resultado exitoso conserva su `id` para descargar el PDF; un resultado fallido no limpia campos.
- No se cambia el PDF, el historial, el descuento de stock ni el correo.

## Review Focus

- Cambio de día local frente a UTC: los límites del calendario deben corresponder al día visible en Chile.
- Respuesta exitosa repetida con un nuevo `id`: el efecto debe limpiar cada operación, no solo la primera.
- Respuesta fallida después de completar datos: ningún campo debe borrarse.
- Bodega asignada inexistente o sin bodegas disponibles: el reinicio debe dejar un valor vacío válido sin romper la carga de lotes.
- Salida intercentros exitosa: código de recepción y PDF deben seguir visibles aunque destinos y confirmación sanitaria se limpien.

---

### Task 1: Límites de fecha coherentes en interfaz y servidor

**Files:**
- Modify: `src/modules/orden-salida/components/orden-salida-form.tsx`
- Modify: `src/__tests__/orden-salida-form-reset.test.tsx`
- Modify: `src/__tests__/movimientos.test.ts`

**Interfaces:**
- Consumes: `toDateInputValue(value?: Date): string` y `validarFechaSalida(fecha: Date, hoy?: Date): boolean`.
- Produces: atributos `min` y `max` del campo `Fecha`, equivalentes a hoy menos siete días y hoy.

- [ ] **Step 1: Escribir pruebas fallidas para los límites visibles**

En `orden-salida-form-reset.test.tsx`, fijar el reloj con `vi.setSystemTime`, renderizar el formulario y comprobar:

```tsx
expect(screen.getByLabelText(/^Fecha$/i)).toHaveAttribute("min", "2026-11-25");
expect(screen.getByLabelText(/^Fecha$/i)).toHaveAttribute("max", "2026-12-02");
```

Incluir un caso cerca del cambio de día que confirme que los límites usan la fecha local y restaurar temporizadores en `afterEach`.

- [ ] **Step 2: Ejecutar las pruebas de fecha y confirmar el fallo nuevo**

Run: `npm test -- --run src/__tests__/orden-salida-form-reset.test.tsx src/__tests__/movimientos.test.ts`

Expected: FAIL porque el campo `Fecha` todavía no tiene `min` ni `max`; las pruebas existentes de backend siguen pasando.

- [ ] **Step 3: Implementar los límites del campo de fecha**

En `orden-salida-form.tsx`, calcular la fecha máxima con `toDateInputValue()` y la mínima restando siete días con `Date#setDate`; asignarlas a `max` y `min` del `Input`. Mantener la validación de Zod basada en `validarFechaSalida`.

- [ ] **Step 4: Verificar límites inclusivos y rechazo fuera de rango**

En `movimientos.test.ts`, conservar o ampliar el caso para afirmar explícitamente: hoy y hace siete días son válidos; mañana y hace ocho días son inválidos.

Run: `npm test -- --run src/__tests__/orden-salida-form-reset.test.tsx src/__tests__/movimientos.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/modules/orden-salida/components/orden-salida-form.tsx src/__tests__/orden-salida-form-reset.test.tsx src/__tests__/movimientos.test.ts
git commit -m "feat: limitar fecha de salidas a siete dias"
```

### Task 2: Limpieza completa tras éxito con PDF persistente

**Files:**
- Modify: `src/modules/orden-salida/components/orden-salida-form.tsx`
- Modify: `src/__tests__/orden-salida-form-reset.test.tsx`

**Interfaces:**
- Consumes: `ActionState` con `ok`, `id`, `codigoRecepcion` y `advertencia`; `BotonDescargarComprobante({ ordenId })`; `listarLotesDisponibles(bodegaId)`.
- Produces: reinicio posterior al éxito que restablece fecha, centro, bodega, tipo y destinos; limpia controles no controlados y remonta `OrdenSalidaDetallesField`, preservando el `ActionState` exitoso.

- [ ] **Step 1: Escribir pruebas fallidas del blanqueo exitoso**

Extender `orden-salida-form-reset.test.tsx` con datos suficientes para completar una salida. Antes de simular éxito, cambiar fecha, tipo, destino, bodega, correo, confirmación y detalle. Después del nuevo `ActionState { ok: true, id: "sal-1" }`, afirmar:

```tsx
expect(screen.getByLabelText(/^Fecha$/i)).toHaveValue(toDateInputValue());
expect(screen.getByLabelText(/Tipo salida/i)).toHaveValue("Consumo Interno");
expect(screen.getByLabelText(/^Bodega$/i)).toHaveValue("b1");
expect(screen.getByLabelText(/Correo destino/i)).toHaveValue("");
expect(screen.queryByDisplayValue("10")).not.toBeInTheDocument();
expect(screen.getByText(/Salida registrada con éxito/i)).toBeInTheDocument();
expect(screen.getByRole("button", { name: /Descargar Comprobante PDF/i })).toBeInTheDocument();
```

Agregar casos para error sin limpieza, segundo éxito con otro `id`, ausencia de bodegas e intercentros conservando código/PDF pero limpiando destinos y checkbox.

- [ ] **Step 2: Ejecutar la prueba y confirmar el fallo del estado actual**

Run: `npm test -- --run src/__tests__/orden-salida-form-reset.test.tsx`

Expected: FAIL porque hoy solo se restablece la fecha y se recargan lotes.

- [ ] **Step 3: Implementar el reinicio posterior al éxito**

En `OrdenSalidaForm`, añadir una referencia `useRef<HTMLFormElement>` al formulario y una función interna `reiniciarFormularioTrasExito(): void`. La función debe:

- calcular centro y bodega iniciales desde las props vigentes;
- restaurar fecha, centro, bodega, `tipoSalida`, destinos y `lineasSeleccionadas`;
- ejecutar `formRef.current?.reset()` para correo, selects no controlados y checkbox;
- incrementar `resetKey` para eliminar filas de detalle;
- incrementar `recargas` para obtener stock actualizado.

Invocarla únicamente cuando `state.ok` sea verdadero. No modificar ni reemplazar `state`, para que `state.id`, `state.codigoRecepcion` y el botón PDF permanezcan renderizados.

- [ ] **Step 4: Verificar el flujo de blanqueo completo**

Run: `npm test -- --run src/__tests__/orden-salida-form-reset.test.tsx src/__tests__/traspaso-bodega-form.test.tsx`

Expected: PASS, incluida la conservación de datos ante error y del PDF ante éxito.

- [ ] **Step 5: Ejecutar verificaciones del módulo y proyecto**

Run: `npm test -- --run src/__tests__/orden-salida-form-reset.test.tsx src/__tests__/orden-salida-schema.test.ts src/__tests__/movimientos.test.ts src/__tests__/traspaso-bodega-form.test.tsx`

Expected: PASS.

Run: `npm run lint`

Expected: salida sin errores.

- [ ] **Step 6: Commit**

```bash
git add src/modules/orden-salida/components/orden-salida-form.tsx src/__tests__/orden-salida-form-reset.test.tsx
git commit -m "feat: limpiar formulario despues de registrar salida"
```

