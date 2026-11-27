# Task 2 — Reclasificación segura de bodegas

## Resultado

`editarBodega` ahora coordina toda reclasificación de tipo dentro de una transacción: bloquea la fila de bodega mediante `bloquearBodegasPorId`, relee el stock positivo con su `producto.linea`, valida ese stock contra el tipo solicitado y solo actualiza si es compatible. Las ediciones que no cambian el tipo conservan su actualización existente fuera de esta transacción.

## Archivos modificados

- `src/modules/mantenedores/actions/mantenedores.action.ts`
  - Importa el helper transaccional y las utilidades de compatibilidad existentes.
  - Para un cambio de tipo, ejecuta en este orden dentro de `prisma.$transaction`: bloqueo, `stock.findMany` con `cantidadDisponible > 0` e `include` de `producto.linea`, validación y `tx.bodega.update`.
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
