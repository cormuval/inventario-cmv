# Task 7 — Pruebas reales de concurrencia con MySQL 8.4

## Estado

GREEN. La suite dedicada demuestra con MySQL 8.4 real que el bloqueo `SELECT ... FOR UPDATE` serializa la reclasificación de bodegas y las acreditaciones de stock. Las pruebas usan dos instancias de `PrismaClient` y llaman a los mismos callbacks transaccionales consumidos por las Server Actions de producción.

No se usó `prisma db push`, SQLite, mocks de Prisma ni la base local del puerto 3308.

## Arquitectura

- `docker-compose.integration.yml` levanta `mysql:8.4` en `127.0.0.1:3309`, con base y credenciales exclusivamente de integración, healthcheck y almacenamiento efímero mediante `tmpfs`.
- `scripts/run-stock-integration-tests.ts` fija `DATABASE_URL` desde `DATABASE_URL_INTEGRATION` o el valor dedicado por defecto, inicia el servicio, aplica `prisma migrate deploy`, ejecuta solo la configuración de integración y siempre desmonta el proyecto Compose en `finally`.
- `vitest.integration.config.ts` usa entorno Node, un solo worker y ejecución no paralela entre archivos; `vitest.config.ts` excluye `*.integration.test.ts` de la suite unitaria.
- Los callbacks sin auth ni `FormData` quedaron en módulos `*-transaccional.ts`. Las Server Actions conservan sesión/autorización, Zod, validaciones de alcance, auditoría y revalidación de rutas.
- El flujo de CI conserva tipos, unitarias y build, incorpora la suite dedicada MySQL 8.4 y añade un `services:integration:down` con `if: always()` como segunda defensa de limpieza.

## Evidencia TDD

### RED funcional

Una vez operativo el runner real, se ejecutaron ocho escenarios contra una primera versión deliberadamente sin el protocolo definitivo. El resultado fue 4 aprobados y 4 fallidos por carreras de negocio, no por ausencia de infraestructura:

- entrada manual con reclasificación primero: la entrada confirmó usando un tipo obsoleto;
- traspaso con reclasificación primero: acreditó un destino ya incompatible;
- recepción con reclasificación primero: recibió en una bodega ya incompatible;
- reversión posterior incompatible: restituyó stock en vez de rechazar atómicamente.

El mismo run RED ejecutó `down -v --remove-orphans` y eliminó el contenedor y la red.

Antes del RED funcional apareció un fallo de portabilidad `spawn EINVAL` al invocar `npm.cmd` directamente en Windows. Se aisló en el borde del runner y se corrigió usando `ComSpec` solo en Windows; Linux/macOS mantienen `spawn` directo sin shell.

### GREEN

Se extrajeron los callbacks de producción y las acciones delegan en ellos. El protocolo bloquea todas las bodegas involucradas en orden lexicográfico estable antes de validar o escribir. Resultado final:

- MySQL real verificado por `SELECT VERSION()`: serie 8.4.
- Entrada manual vs reclasificación: ambos órdenes.
- Traspaso interno vs reclasificación: ambos órdenes.
- Recepción de préstamo vs reclasificación: ambos órdenes.
- Reversión tras reclasificación incompatible: rechazo atómico, sin cambiar estado ni saldo.
- Dos traspasos opuestos con IDs invertidos: ambos terminan, sin ciclo ni deadlock.
- Total: 1 archivo, 9/9 pruebas aprobadas.

## Comandos y resultados

| Comando | Resultado |
|---|---|
| `npm run test:integration:stock` | PASS — 1 archivo, 9/9; migraciones aplicadas sobre `127.0.0.1:3309`; cleanup exitoso |
| `npx vitest run` sobre las seis suites focalizadas | PASS — 6 archivos, 89/89 |
| `npm test` | PASS — 85 archivos, 574/574 |
| `npx tsc --noEmit --incremental false` | PASS — código 0, sin diagnósticos |
| `$env:DATABASE_URL_INTEGRATION='mysql://integration:integration@127.0.0.1:3310/inventario_integration'; npm run test:integration:stock` | Fallo controlado esperado en `migrate deploy`; el `finally` desmontó contenedor y red |
| `docker compose -p inventario-stock-integration -f docker-compose.integration.yml ps -a` | Solo encabezado; ningún recurso activo tras éxito ni tras fallo controlado |
| `git diff --check` | PASS — sin errores de whitespace; solo avisos CRLF del checkout Windows |

La suite completa conserva el ruido conocido de jsdom (`Not implemented: navigation`) en `descargar-base64.test.ts`, pero termina con código 0.

## Archivos

### Infraestructura y CI

- `docker-compose.integration.yml`
- `vitest.integration.config.ts`
- `scripts/run-stock-integration-tests.ts`
- `package.json`
- `vitest.config.ts`
- `.github/workflows/ci.yml`

### Pruebas

- `src/__tests__/integration/compatibilidad-stock-concurrencia.integration.test.ts`

### Callbacks transaccionales y delegación

- `src/modules/mantenedores/utils/bodega-transaccional.ts`
- `src/modules/mantenedores/actions/mantenedores.action.ts`
- `src/modules/orden-entrada/utils/orden-entrada-transaccional.ts`
- `src/modules/orden-entrada/utils/recepcion-prestamo-transaccional.ts`
- `src/modules/orden-entrada/actions/orden-entrada.action.ts`
- `src/modules/orden-entrada/actions/recepcion-prestamos.action.ts`
- `src/modules/orden-salida/utils/orden-salida-transaccional.ts`
- `src/modules/orden-salida/actions/orden-salida.action.ts`

No hubo cambios de esquema ni nuevas migraciones.

## Auto-revisión

### Fortalezas

- Alineación completa con los escenarios y contratos de infraestructura del brief.
- La prueba no duplica reglas de stock: importa callbacks que también importan las acciones.
- Bloqueo común y ordenado antes del primer write en movimientos que acreditan stock.
- Guardas explícitas impiden ejecutar la suite sin el runner o sobre el puerto local 3308.
- La verificación de estados y saldos distingue serialización correcta de un mero rechazo superficial.
- El runner conserva el error primario y aun así intenta limpiar; un fallo de limpieza solo reemplaza el resultado cuando era el único fallo.

### Hallazgos

- Críticos: ninguno.
- Importantes: ninguno.
- Menores abiertos: ninguno. La revisión detectó que CI dependía solo del `finally` del runner; se corrigió con una etapa de cleanup explícita e idempotente bajo `if: always()`.

### Comportamientos no juzgados

- Cambios futuros en la línea de un producto: fuera de alcance porque hoy es inmutable y el ruling excluye bloquear productos.
- Revisión independiente por otro agente: no realizada por la prohibición explícita de despachar subagentes.

### Evaluación

Listo para integrar. Los callbacks mantienen la conducta existente de las acciones, y las pruebas reales demuestran el protocolo en ambos órdenes y bajo inversión de IDs.

## Concerns no bloqueantes

- La ejecución local necesita Docker Desktop activo y permiso para acceder al daemon; CI en `ubuntu-latest` dispone de Docker.
- Prisma avisa que `package.json#prisma` se retirará en Prisma 7; no pertenece al alcance de Task 7.
- Vite avisa que su API Node CJS está deprecada; no afecta el resultado actual.
- La auto-revisión no sustituye una segunda mirada independiente, omitida por instrucción expresa.
