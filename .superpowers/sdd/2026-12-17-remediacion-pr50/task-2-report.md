# Informe Task 2 — canal de cierre limitado y bloqueo offline

## Commit

- `ab2cf8c` — `Task-2-cierre-limitado-bloqueo-offline`

## Cambios

- El middleware reconoce el mecanismo real de Next.js para Server Actions: POST con encabezado `next-action`. Una sesión con `cierrePendiente` solo atraviesa ese canal; los POST ordinarios y las rutas de negocio continúan redirigiendo al login.
- La acción de expiración conserva la identidad JWT limitada y el cierre directo validado por `sesionId`/usuario. `obtenerContextoSesion` y `requireSessionUser` siguen rechazando `cierrePendiente`; se añadió una prueba explícita de que la identidad limitada no consulta contexto de negocio.
- El hook expone `bloqueada`, desmonta el contenido protegido al vencimiento y escucha `online` para reintentar el cierre y navegar después de la confirmación del servidor.
- El shell retira completamente el contenido protegido mientras está bloqueado. El diálogo conserva foco seguro, accesibilidad y usa el `Button` compartido (con soporte de `ref`).
- Se añadieron pruebas RED/GREEN para el canal limitado, el rechazo de POST no-Server-Action, el aislamiento de la acción de cierre y el flujo vencido → offline → `online`.

## Evidencia

- Pruebas enfocadas: 3 archivos, 55 pruebas, todas verdes.
- Suite completa: 107 archivos, 829 pruebas, todas verdes.
- `npx tsc --noEmit`: correcto.
- `npm run build`: correcto; compilación, tipos, páginas estáticas y middleware generados.
- `git diff --check`: correcto.

No se hizo push ni se respondió el PR.
