# Task 2 — Reclasificación segura de bodegas

## Resultado

`editarBodega` ahora coordina toda actualización que escriba el tipo dentro de una transacción: bloquea la fila de bodega mediante `bloquearBodegasPorId`, compara el tipo solicitado con el tipo bloqueado, relee el stock positivo con su `producto.linea` solo si existe una reclasificación efectiva, y actualiza si es compatible.

## Archivos modificados

- `src/modules/mantenedores/actions/mantenedores.action.ts`
  - Importa el helper transaccional y las utilidades de compatibilidad existentes.
  - Ejecuta dentro de `prisma.$transaction`: bloqueo, comparación con el tipo actual bloqueado, y para una reclasificación efectiva `stock.findMany` con `cantidadDisponible > 0` e `include` de `producto.linea`, validación y `tx.bodega.update`.
  - Conserva autenticación, Zod, auditoría, mensajes existentes y la regla de desactivación R-03.
- `src/__tests__/mantenedores-crud.action.test.ts`
  - Agrega cobertura para ambos rechazos incompatibles, bodega sin stock positivo, stock compatible y orden/callback transaccional.

## Evidencia TDD

### RED

Comando: `npm test -- src/__tests__/mantenedores-crud.action.test.ts`

Antes de producción, el archivo falló en 4 pruebas nuevas: no se invocaba `$transaction`, ambos cambios incompatibles devolvían éxito y la secuencia de bloqueo/lectura/actualización no ocurría. El primer intento fue bloqueado por `EPERM` del sandbox al iniciar esbuild; al repetir con el permiso requerido se obtuvo el RED funcional descrito.

### GREEN

El mismo comando terminó con `20 passed` después de la implementación mínima.

## Verificación final

- `npm test`: 85 archivos y 552 pruebas aprobadas.
- `npx tsc --noEmit`: terminó con código 0.
- `git diff --check`: sin errores de espacios.

## Auto-revisión

- La validación usa las reglas puras ya existentes; no las modifica.
- El bloqueo, la lectura de líneas positivas y la escritura comparten el mismo `tx` y el orden está protegido por una prueba específica.
- Un rechazo lanza antes de `tx.bodega.update`, por lo que la transacción revierte de forma atómica y no se audita ni revalida como éxito.
- No se cambiaron movimientos de entrada/salida, UI, datos ni migraciones.

## Preocupaciones

- El helper compartido rechaza bodegas inactivas durante una reclasificación, comportamiento propio del protocolo solicitado; no se alteró.
- La suite conserva dos avisos preexistentes/no bloqueantes: deprecación CJS de Vite y `jsdom` sin navegación implementada en `descargar-base64.test.ts`.
- `tsconfig.tsbuildinfo` ya estaba modificado en el espacio compartido y se dejó fuera del cambio y del commit.

## Fix round 1 — Tipo obsoleto tras esperar el bloqueo

### Causa

La versión inicial decidía abrir la transacción a partir de `previo.tipo`, leído antes de tomar el bloqueo. Una edición que originalmente no cambiaba el tipo podía esperar mientras otra reclasificaba la bodega e ingresaba stock compatible con el nuevo tipo, y luego escribir el tipo obsoleto directamente.

### Archivos

- `src/modules/mantenedores/actions/mantenedores.action.ts`
  - Todas las actualizaciones de bodega pasan por la misma transacción y bloqueo.
  - La decisión de releer y validar stock compara el tipo solicitado con el tipo devuelto por `bloquearBodegasPorId` dentro de la transacción.
- `src/__tests__/mantenedores-crud.action.test.ts`
  - Añade el intercalado: lectura inicial `CLINICA`, fila bloqueada ya `ASEO`, stock `ASEO` y formulario obsoleto `CLINICA`.

### TDD

- RED: `npm test -- src/__tests__/mantenedores-crud.action.test.ts` falló 1 de 21. La acción devolvió `Bodega actualizada exitosamente.` donde se esperaba el rechazo de compatibilidad.
- GREEN: el mismo comando terminó con `21 passed` después de coordinar la escritura bajo el bloqueo y decidir con el tipo bloqueado.
- Tipos: `npx tsc --noEmit` terminó con código 0.

### Auto-revisión

- Ninguna rama vuelve a ejecutar `bodega.update` fuera de la transacción, por lo que un formulario con tipo obsoleto no puede sobrescribir un cambio concurrido sin la validación de stock.
- La regla R-03, autenticación, Zod y auditoría permanecen en su flujo existente; no se modificaron movimientos ni UI.
- No se repitió la suite global en este round: el solicitante indicó que la focalizada y TypeScript cubrían la corrección.

## Fix round 2 — Edición de bodegas inactivas

### Causa

El bloqueo de todas las actualizaciones de bodega introducido en el round 1 usaba el comportamiento predeterminado del helper, que rechaza filas inactivas. Esto impedía editar los datos administrativos o reactivar una bodega inactiva.

### Archivos

- `src/shared/lib/compatibilidad-stock-transaccional.ts`
  - Amplía `bloquearBodegasPorId` con la opción explícita `permitirInactivas`, que por defecto es falsa y conserva el rechazo existente.
- `src/modules/mantenedores/actions/mantenedores.action.ts`
  - `editarBodega` es el único consumidor que solicita `permitirInactivas: true`; conserva el mismo helper y el mismo `FOR UPDATE`.
- `src/__tests__/compatibilidad-stock-transaccional.test.ts`
  - Conserva y nombra explícitamente la cobertura del rechazo predeterminado, y añade la aceptación con la opción explícita.
- `src/__tests__/mantenedores-crud.action.test.ts`
  - Añade edición de nombre y reactivación de una bodega inactiva bajo el bloqueo.

### TDD

- RED: `npm test -- src/__tests__/mantenedores-crud.action.test.ts src/__tests__/compatibilidad-stock-transaccional.test.ts` falló 3 de 29: el helper rechazó aun con la opción y ambas ediciones inactivas devolvieron error.
- GREEN: el mismo comando terminó con 2 archivos y `29 passed`.
- Tipos: `npx tsc --noEmit` terminó con código 0.

### Auto-revisión

- El valor predeterminado del helper mantiene bloqueados los movimientos y `bloquearYValidarAcreditaciones` frente a una bodega inactiva; esos consumidores no pasan la nueva opción.
- Solo `editarBodega` permite tomar el bloqueo de una bodega inactiva, sin duplicar la consulta SQL ni debilitar la validación de compatibilidad tras el bloqueo.
- No se ejecutó la suite global en este round, conforme al alcance indicado; se ejecutaron ambas pruebas focalizadas y TypeScript.
