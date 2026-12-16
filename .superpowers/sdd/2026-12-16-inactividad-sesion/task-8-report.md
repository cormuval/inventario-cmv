# Informe de Tarea 8: cierre automático confirmado, difundido y con motivo consistente

## Alcance

Se corrigió el cierre automático de sesión en el máximo absoluto y por
inactividad sin ampliar la autorización de negocio:

- Auth.js conserva, al vencer la marca absoluta, una identidad JWT mínima
  (`idUser`, `sesionId`, `sesionExpiraEnMs` y `cierrePendiente`). La sesión
  limitada no expone correo, rol ni datos operativos; el middleware y
  `obtenerContextoSesion` la rechazan para rutas y operaciones de negocio.
- `cerrarSesionPorExpiracion` confirma el estado persistente, revoca con una
  guarda atómica y llama `signOut({ redirect: false })`. Devuelve un resultado
  tipado; la navegación queda en el cliente.
- `Sesion_Usuario` conserva `Motivo_Revocacion`. Las expiraciones persisten
  `inactividad` o `duracion_maxima`; el logout manual escribe `NULL`.
  Una pestaña receptora puede recuperar el motivo confirmado después de que
  otra pestaña ya revocó la fila, sin presentar una revocación manual como
  expiración.
- El controlador difunde únicamente después de recibir la confirmación
  server-side, navega después de difundir y mantiene la intención de difusión
  durante los retries sin duplicar mensajes.

No se modificó `progress.md` ni se creó configuración ESLint.

## Semántica de Auth.js verificada

La instalación efectiva es `next-auth 5.0.0-beta.32` con `@auth/core 0.41.3`.
Se revisó el código instalado: la lectura de sesión JWT decodifica el token,
ejecuta `callbacks.jwt`, vuelve a ejecutar `callbacks.session` y re-encoda el
JWT con `session.maxAge`; `signOut` limpia cookies y solo redirige cuando
`redirect` queda en `true`. Por eso el cierre por expiración conserva una
identidad limitada y usa `redirect: false`, dejando la navegación para el
cliente.

## TDD RED/GREEN

### RED inicial

```text
npm.cmd test -- src/__tests__/auth-config-sesion.test.ts src/__tests__/auth-inactividad.test.ts src/__tests__/auth-inactividad-actions.test.ts src/__tests__/control-inactividad-sesion.test.tsx
FALLA: 7 pruebas; 65 ejecutadas. Fallaron la identidad limitada al máximo,
la barrera de rutas, el cierre exacto sin redirect, el motivo post-revocación,
el orden difusión/navegación y la difusión conservada en retry.
```

La regresión específica de seguridad también se observó antes del guard
explícito:

```text
npm.cmd test -- src/__tests__/auth-inactividad.test.ts
FALLA: 1 prueba; 19 ejecutadas. Una identidad marcada como cierre pendiente
todavía obtenía contexto de negocio.
```

### GREEN enfocado

```text
npm.cmd test -- src/__tests__/auth-config-sesion.test.ts src/__tests__/auth-inactividad.test.ts src/__tests__/auth-inactividad-actions.test.ts src/__tests__/control-inactividad-sesion.test.tsx src/__tests__/sesion-persistente.test.ts src/__tests__/ruta-protegida-sesion.test.ts
PASS: 6 archivos, 85 pruebas.
```

## Verificaciones

| Comando | Resultado |
| --- | --- |
| `npm.cmd test -- --reporter=dot` | PASS: 100 archivos, 767 pruebas. |
| `npx.cmd tsc --noEmit --incremental false` | PASS, sin errores TypeScript. |
| `npm.cmd run build` | PASS: compilación, tipos, páginas estáticas y trazas. |
| `npx.cmd prisma validate` | PASS: schema válido. |
| `git diff --check` | PASS, sin errores de espacios. |
| `npm.cmd run lint` | Limitación preexistente: `next lint` está deprecado y abre el asistente interactivo porque el repositorio no tiene configuración ESLint. No se creó configuración. |

La suite mantiene únicamente sus avisos conocidos de Vite CJS, navegación no
implementada de jsdom en `descargar-base64.test.ts` y `act(...)` en una prueba
existente del menú.

## Commit

`corregir cierre automático confirmado y difundido`.

## Correcciones de revisión: concurrencia y ventana técnica

- El resultado cerrado de `cerrarSesionPorExpiracion` ahora distingue
  `revocacion: "propia"` (esta solicitud ganó la guarda atómica) de
  `revocacion: "previa"` (la expiración ya estaba confirmada). El controlador
  solo difunde cuando la confirmación es propia; una segunda pestaña conserva
  el motivo, cierra y navega sin publicar un duplicado.
- Se agregó una prueba con dos pestañas concurrentes: la primera recibe una
  confirmación propia, la segunda una respuesta cerrada previa y el canal
  recibe exactamente una difusión. El retry conserva la intención y sigue
  cerrando cuando vuelve a obtener una confirmación propia.
- Auth.js conserva el JWT criptográfico durante una ventana técnica de cinco
  minutos (`session.maxAge = 8h + 5m`). El plazo de negocio sigue siendo
  exactamente ocho horas mediante `sesionExpiraEnMs`; después del máximo solo
  se conserva la identidad mínima de cierre y fuera de la ventana el callback
  devuelve `null`. El middleware redirige una identidad pendiente al login con
  `sesion_duracion_maxima`. La prueba usa el `encode/decode` real de
  `@auth/core/jwt` y verifica aceptación dentro de la ventana y rechazo fuera.

### TDD de la corrección

```text
RED: 8 fallas en las pruebas enfocadas; la acción no distinguía la revocación
propia, ambas pestañas difundían, el JWT estándar expiraba justo a las 8 horas
y authorized devolvía false sin el motivo de duración máxima.
GREEN: 4 archivos, 69 pruebas PASS.
```

## Verificación de la corrección

| Comando | Resultado |
| --- | --- |
| `npx.cmd vitest run src/__tests__/auth-inactividad-actions.test.ts src/__tests__/control-inactividad-sesion.test.tsx src/__tests__/auth-config-sesion.test.ts src/__tests__/auth-inactividad.test.ts` | PASS: 4 archivos, 69 pruebas. |
| `npm.cmd test` | PASS: 100 archivos, 770 pruebas. |
| `npx.cmd tsc --noEmit --incremental false` | PASS, sin errores TypeScript. |
| `npm.cmd run build` | PASS: compilación, tipos, páginas estáticas y trazas. |
| `git diff --check` | PASS, sin errores de espacios. |

## Commit de la corrección

`corregir-concurrencia-y-ventana-tecnica-del-cierre`.

## Corrección de revisión: idempotencia del cierre automático

- `Sesion_Usuario` ahora persiste `Clave_Cierre`, con la migración
  `20261216173000_clave_cierre_sesion`. El controlador genera una clave
  aleatoria estable durante su ciclo de vida y la reutiliza en los reintentos.
- La revocación atómica guarda la clave junto con el motivo. Si la primera
  respuesta se pierde después de confirmar la fila, el mismo emisor recupera
  `revocacion: "propia"` al reintentar y puede completar la difusión una sola
  vez. Otra pestaña, con una clave diferente, recibe `revocacion: "previa"`,
  conserva el motivo y cierra sin difundir.
- La revocación manual limpia `Clave_Cierre`, manteniendo la operación manual
  genérica y evitando que una clave antigua pueda reclamar propiedad.

### TDD de la corrección

```text
RED: las pruebas demostraron que una respuesta perdida después de revocar no
podía recuperar la propiedad; además, los reintentos no conservaban clave y
las pestañas concurrentes no distinguían al ganador.
GREEN: la misma clave recupera la propiedad tras la respuesta perdida; una
clave distinta queda como previa y la difusión se ejecuta exactamente una vez.
```

## Verificación de esta ronda

| Comando | Resultado |
| --- | --- |
| `npx.cmd vitest run src/__tests__/sesion-persistente.test.ts src/__tests__/auth-inactividad-actions.test.ts src/__tests__/control-inactividad-sesion.test.tsx` | PASS: 3 archivos, 63 pruebas. |
| `npx.cmd prisma validate` | PASS. |
| `npx.cmd prisma generate` | PASS. |
| `npx.cmd tsc --noEmit --incremental false` | PASS, sin errores TypeScript. |
| `npm.cmd test` | PASS: 100 archivos, 773 pruebas. |
| `npm.cmd run build` | PASS: compilación, tipos, páginas estáticas y trazas. |
| `git diff --check` | PASS, sin errores de espacios. |

## Commit de esta ronda

`corregir-idempotencia-del-cierre-automatico`.
