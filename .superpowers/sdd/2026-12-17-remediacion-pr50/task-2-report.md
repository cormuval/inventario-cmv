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

## Fix round 1

### Hallazgos

- CRITICAL: permitir cualquier POST Server Action con `next-action` dejaba expuesta `listarStock`, que consultaba Prisma sin exigir sesión.
- IMPORTANT: el shell dejaba el contenido protegido fuera de `ControlInactividadSesion` y dependía de un efecto pasivo para ocultarlo, permitiendo un primer render protegido.

### Solución

- `listarStock` exige `requireSessionUser()` antes de consultar Prisma. Se añadió una regresión con JWT `cierrePendiente` que verifica el rechazo y que no se ejecuta `findMany`.
- El shell entrega todo el contenido protegido como `children` de `ControlInactividadSesion`, cuyo gate renderiza `null` para esos children mientras `bloqueada` está activa. Se añadió una prueba de integración que simula el Control bloqueado y confirma que el shell no monta el contenido.

### Verificación

- RED autorización stock: `auth-inactividad.test.ts` falló porque `listarStock()` resolvía en vez de rechazar.
- RED gate shell: `app-sidebar-shell-offline.test.tsx` falló porque el contenido aparecía fuera del Control bloqueado.
- GREEN enfocado: 4 archivos, 59 pruebas verdes.
- Suite completa: 108 archivos, 831 pruebas verdes.
- `npx tsc --noEmit`: correcto.
- `npm run build`: correcto.
- `git diff --check`: correcto.

### Hash

- `ece3be3` — `Fix-1-autorizacion-stock-gate-shell`
