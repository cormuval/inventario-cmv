# Migración de datos AppSheet → Inventario CMV (diseño)

Fecha: 2026-12-10 · Estado: aprobado por Renzo (pendiente revisión del documento)

## Objetivo

Migrar los datos del sistema actual (base MySQL `inventario`, heredada de AppSheet, en el servidor de origen) a la nueva app Next.js (base `inventario_cmv`, servidor de la app), ensayando primero en una base `inventario_cmv_ensayo` que la app de producción usará temporalmente para validar cómo quedarán los datos.

La base de origen es **solo lectura**: la migración nunca escribe en ella.

## Arquitectura

Se adapta el script existente `prisma/scripts/migracion-appsheet/` (PR #19, spec del 2026-10-29), que ya sigue el patrón de `gestion-de-la-demanda-aps`. Este documento lo reemplaza donde difieran.

- Reglas en funciones puras, sin acceso a base, repartidas por tema (`normalizar.ts`, `reglas-maestros.ts`, `reglas-usuarios.ts`, `reglas-ordenes.ts`, `reglas-stock.ts`, `caducidad.ts`) y orquestadas por `transformar.ts`. Tests en `src/__tests__/migracion-appsheet-*.test.ts`.
- `prisma/scripts/migracion-appsheet/migrar.ts`: orquestador. Lee el origen con `ORIGEN_DATABASE_URL` (consultas `SELECT` explícitas) y escribe el destino con `DESTINO_DATABASE_URL`.
- Script npm `migracion:appsheet`.
- Flags:
  - sin flags: simula (lee, transforma, reporta; no escribe).
  - `--ejecutar --base=<nombre>`: escribe; `<nombre>` debe coincidir con la base de `DESTINO_DATABASE_URL`.
  - `--vaciar=<nombre>`: borra los datos migrables del destino antes de cargar (exige `--ejecutar` y el mismo nombre).
  - `--salida=<dir>`: directorio de reportes (por defecto `migracion-appsheet-<timestamp>/`, ignorado por git).
  - `--limite=<n>`: carga solo n órdenes de entrada y n de salida (con sus detalles); maestros y stock se cargan completos.
- Idempotencia: se conservan los IDs originales; inserción con `createMany({ skipDuplicates: true })` en lotes de 1000.
- Fechas: los `DATETIME` del origen se interpretan en hora `America/Santiago`; los `DATE` se copian tal cual. Años fuera de rango no abortan la carga.

### Orden de carga

Rol (no se carga: se usan los del seed) → Centro → Bodega → Usuario → Unidad → Producto → OrdenEntrada → OrdenEntradaDetalle → OrdenSalida → OrdenSalidaDetalle → Stock → ajuste de `AUTO_INCREMENT` de Producto → seed de administradores (`SEED_DEMO=false`, upsert por email que además deja en R01 a los administradores del seed). El centro técnico del seed se conserva. Sin usuario técnico: las referencias a usuarios inexistentes se rechazan (R4).

### Reportes (fuera del repo: contienen datos de personas)

- `resumen.json`: por tabla, leídos, migrados, rechazados, advertencias. Criterio de cuadratura: **leídos = migrados + rechazados** en todas las tablas.
- `rechazos-<tabla>.csv` y `advertencias-<tabla>.csv`.
- `descuadre-stock.csv`: lotes donde Σentradas − Σsalidas ≠ saldo migrado, para el inventario físico.

## Reglas de transformación (decisiones de Renzo, 2026-12-10)

Los nombres de columna del origen coinciden con los `@map` del modelo Prisma; salvo lo indicado, se copia 1:1.

| # | Tema | Regla |
|---|---|---|
| R1 | Roles | VISUALIZADOR del origen → R02 (ve solo su centro). ADMIN ASEO → R03 con la única bodega ASEO de su centro; si el centro tiene cero o más de una, se rechaza. Demás roles por equivalencia directa. |
| R2 | Centro Prueba | No se migra el centro, ni sus bodegas, usuarios, órdenes ni stock. |
| R3 | Usuarios | Correo duplicado: se migra solo el registro con movimientos. Correos fuera de `@cmvalparaiso.cl`: no se migran. |
| R4 | Referencias rotas | Se rechaza toda fila que apunte a usuario o bodega inexistente (orden o stock) y todo detalle cuya orden no exista. Sin registros «Legado». |
| R5 | Caducidad | Si es nula o anterior a 2000: se recupera desde Stock/Entradas por producto + bodega + lote; si no hay, se usa `2099-12-31` (sin vencimiento; mismo valor que `FECHA_SIN_CADUCIDAD` de la app), igual en entradas, salidas y stock. Años > 2040: se copian con advertencia. |
| R6 | Tipo de salida | `Consumo` → `Consumo Interno`; `A Otra Bodega` → `A otra bodega` (valores que usa la app). |
| R7 | Salidas «A Otros Centros» | centro origen = centro de la bodega; centro destino = `ID_Centro` del origen; bodega destino deducida por nombre. «A Otra Bodega»: destino en el mismo centro. |
| R8 | Traspasos históricos | `estadoPrestamo = RECEPCIONADO` en las salidas «A Otros Centros» (las únicas que la app trata como préstamo); ninguna en tránsito. «A otra bodega» queda con `estadoPrestamo` NULL, como en la app. Campos de recepción y `codigoRecepcion` en NULL. |
| R9 | Stock | Saldo `Cantidad_Disponible` tal cual (NULL → 0). `StockMinimo = 0`. Lotes duplicados por (producto, bodega, lote, caducidad) se consolidan sumando, conservando el ID más reciente. Se migran lotes en 0 y vencidos. Lote vacío → `SIN LOTE`. |
| R10 | Línea vs tipo de bodega | El stock con línea incompatible con el tipo de bodega se migra con advertencia. Excepción **solo de la migración**: la regla ASEO ↔ ASEO del sistema no cambia. |
| R11 | Limpieza | `NO APLICA`, códigos de prueba (`1234` o un mismo dígito repetido, como `0000`), valores con `@` en `Codigo_Recepcion` y `CÓDIGO_PREDETERMINADO` → NULL. `''` y `'null'` → NULL. Órdenes sin detalle no se migran. `Categoria` del detalle de entrada = línea del producto. |
| R12 | Correos | `Enviar_Correo` se copia (`'1'` → true, resto false); `fechaEnvioCorreo` NULL. La app solo envía al crear préstamos, así que no hay reenvíos. |
| R13 | Sin equivalente | No se migran `Reporte` ni la vista `vw_stock_consumo_mensual` (sin uso externo). `Encargados_Bodegas` queda vacía. Productos con descripción repetida se migran tal cual. |

## Ensayo en el servidor de la app

1. Crear `inventario_cmv_ensayo` en el servidor de la app (autorizado por Renzo) con el usuario de la app con permisos sobre ella.
2. Apuntar el secret de despliegue `ENV_PRODUCTION` a la base de ensayo y redesplegar: el pipeline aplica `prisma migrate deploy` sobre ella. La base `inventario_cmv` actual (datos de prueba) queda intacta.
3. Correr la migración en el servidor de la app: simulación → `--limite=3` → carga completa → re-ejecución (debe insertar 0). La primera carga siempre usa `--vaciar`.
4. Revisar en https://inventario.cmvalparaiso.cl: stock por bodega, préstamos, caducados, reportes, alcance por rol.
5. Repetir con `--vaciar` tras cada ajuste de reglas.

## Corte a producción

1. Congelar AppSheet (sin escrituras en el origen) y avisar a los usuarios.
2. Respaldo `mysqldump` de la base destino.
3. Vaciar los datos de prueba de `inventario_cmv` (base de producción real), correr la migración con la misma secuencia del ensayo sobre ella y volver a apuntar el secret `ENV_PRODUCTION` a `inventario_cmv`. El sistema sale a producción solo después de un ensayo conforme.
4. Validar cuadratura y revisión en la app; borrar reportes y archivos temporales.

## Fuera de alcance

- Usuario asociado a varios centros: se hará con el sistema ya en uso.
- Corregir el descuadre de stock: se resuelve con inventario físico.
- Corrección del desfase de un día en fechas `@db.Date` (issue aparte).

## Riesgos

- ~15 % de lotes con saldo que no cuadra con sus movimientos (se migra el saldo, se reporta).
- Escrituras tardías en AppSheet tras el corte: congelarlo antes.
- La app de producción mostrará datos reales durante el ensayo: avisar a quien tenga acceso.
