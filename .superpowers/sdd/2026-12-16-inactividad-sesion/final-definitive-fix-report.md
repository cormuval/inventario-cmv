# Informe de corrección definitiva: inactividad de sesión

Base revisada: `561593f`  
Rama: `inactividad-Sesion`

## Verificación técnica previa

Se verificó el código local antes de implementar cada corrección. El `package.json` declara `next-auth: ^5.0.0-beta.25`, mientras que la instalación efectiva del workspace es:

- `next-auth 5.0.0-beta.32`.
- `@auth/core 0.41.3`.

En `@auth/core` instalado, `lib/actions/session.js` decodifica el JWT y, en cada lectura de sesión, vuelve a ejecutar `jwt.encode` con `session.maxAge`. El `encode` instalado en `@auth/core/jwt.js` ejecuta `setIssuedAt()` y `setExpirationTime(now + maxAge)`. Por tanto, `maxAge` es deslizante con lecturas y no constituye por sí solo un máximo absoluto. El hallazgo 2 quedó confirmado.

También se confirmó que el middleware usa la configuración edge-safe, que no importa Prisma, y que su `authorized` original solo comprobaba `Boolean(auth?.user)`. Una cookie JWT válida junto con una fila `Sesion_Usuario` vencida o revocada podía rebotar entre una página protegida y `/auth/login`. El hallazgo 1 quedó confirmado.

No hubo hallazgos técnicamente incorrectos que requirieran pushback. La cookie obsoleta no se elimina desde middleware: el login marcado se deja cargar y se ignora el JWT hasta que un OAuth nuevo lo sustituye. Esto evita hacer una operación de cookies dependiente de nombres/chunks en edge y mantiene el flujo OAuth existente.

## Correcciones

1. **Reautenticación con JWT persistente inválido.** Se añadió `sesion_invalida`, el guard de rutas marca también los casos sin clasificación, y middleware permite cargar login cuando el código pertenece al protocolo de cierre. Se preserva la redirección `/auth/login → /` para una sesión vigente sin causa de cierre.

2. **Máximo absoluto del JWT.** Cada sesión nueva lleva `sesionExpiraEnMs`, derivado de `Sesion_Usuario.expiraEn`, y los callbacks full/edge devuelven `null` al alcanzar esa marca. Los JWT legados con `sesionId` completan la marca desde la fila persistente; una fila inexistente, ajena, revocada o ya vencida invalida el token.

3. **Fallback multitab.** El controlador registra siempre `BroadcastChannel` y `storage` simultáneamente. El cleanup remueve el listener y cierra el canal conjuntamente. El canal efímero de logout se cierra en `finally` incluso cuando `postMessage` falla y entonces cae a `localStorage`.

4. **Deadline cliente obsoleto.** `cerrarSesionPorExpiracion` vuelve a leer la sesión persistente, clasifica en servidor (duración máxima tiene precedencia), y solo usa la guarda atómica de revocación si el vencimiento está confirmado. Si otra pestaña renovó la actividad, devuelve `{ estado: "activa", estadoActividad }`; el hook adopta ese estado, cancela el cierre y no difunde una expiración falsa. La difusión de cierre ocurre después de la confirmación del servidor.

5. **Estado monotónico.** Una renovación con la misma `ultimaActividadMs` y un `servidorAhoraMs` anterior se descarta, evitando retroceder el desfase del reloj.

6. **Precedencia única.** Cuando inactividad y duración máxima vencen en el mismo instante, cliente y servidor clasifican `duracion_maxima`.

7. **Logout manual sin controlador.** `solicitarCierreSesionManual` conserva el protocolo coordinado cuando hay controlador montado; si no hay listener que lo intercepte, publica el cierre manual y ejecuta `cerrarSesion` localmente en vez de resolver dejando la pestaña autenticada.

## TDD: RED/GREEN

Cada bloque se probó primero con una regresión que fallaba por el comportamiento ausente y luego con la implementación mínima.

### Hallazgo 1

RED:

```text
npm.cmd test -- src/__tests__/auth-config-sesion.test.ts src/__tests__/ruta-protegida-sesion.test.ts
2 archivos, 3 pruebas fallaron: login con error seguía redirigiendo a / y el guard devolvía /auth/login sin código.
```

GREEN:

```text
2 archivos, 6 pruebas PASS.
```

### Hallazgo 2

RED:

```text
npm.cmd test -- src/__tests__/auth-config-sesion.test.ts src/__tests__/auth-inactividad.test.ts
4 regresiones: faltaba callback edge, no se copiaba la marca en el JWT inicial, no se rechazaba una marca vencida y no se completaba un JWT legado.
```

GREEN:

```text
2 archivos, 21 pruebas PASS.
```

### Hallazgos 3 y 7

RED:

```text
npm.cmd test -- src/__tests__/sincronizacion-sesion.test.ts src/__tests__/control-inactividad-sesion.test.tsx
3 regresiones: canal efímero sin close tras error, fallback sin logout y listener storage ausente con BroadcastChannel.
```

GREEN:

```text
26 pruebas PASS; la prueba posterior de frontera emisor/receptor elevó el bloque a 27 pruebas PASS.
```

### Hallazgo 4

RED:

```text
npm.cmd test -- src/__tests__/auth-inactividad-actions.test.ts src/__tests__/control-inactividad-sesion.test.tsx
4 regresiones: la acción no devolvía estado fresco ni motivo derivado, no protegía la revocación y el hook no cancelaba el deadline obsoleto.
```

GREEN:

```text
2 archivos, 35 pruebas PASS.
```

### Hallazgos 5 y 6

RED:

```text
npm.cmd test -- src/__tests__/inactividad-sesion-utils.test.ts src/__tests__/control-inactividad-sesion.test.tsx src/__tests__/sesion-persistente.test.ts
Fallaron las regresiones intencionadas de empate de precedencia y reloj monotónico; la aserción de proyección del nuevo helper se ajustó para excluir el campo no seleccionado.
```

GREEN:

```text
3 archivos, 48 pruebas PASS.
```

## Verificación final

```text
npm.cmd test
100 archivos, 758 pruebas PASS.

npx.cmd tsc --noEmit --incremental false
PASS.

npm.cmd run build
PASS — compilación, linting integrado, tipos, páginas estáticas y trazas.

git diff --check
PASS.
```

La suite conserva advertencias conocidas no bloqueantes: warning CJS de Vite, navegación no implementada de jsdom en `descargar-base64.test.ts` y un warning de `act(...)` en una prueba existente de menú. `npm.cmd run lint` no puede completar porque `next lint` está deprecado y el repositorio no tiene configuración ESLint; abre el asistente interactivo y termina con código 1. No se creó configuración ESLint, conforme al brief.

El workspace quedó limpio y no se modificó `progress.md`.

## Commits

- `47d11e8 fix: permitir reautenticacion con cookie persistente invalida`
- `2a1f448 fix: fijar expiracion absoluta en el JWT`
- `76de4ae fix: mantener fallback multitab y cerrar canales`
- `24c1b92 fix: revalidar expiracion y preservar reloj de sesion`
- `3b04c12 test: cubrir fallback storage tras fallo de canal`
