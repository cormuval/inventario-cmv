# Diseño: administración de bodegas desde Centros de Salud

## Intención

Centralizar la administración de centros de salud y sus bodegas en un solo flujo. El administrador debe partir desde **Centros de Salud**, seleccionar un centro y, dentro de su detalle, crear, editar, activar o desactivar las bodegas que le pertenecen. Esto evita mantener la misma relación en dos pestañas separadas y hace explícita la pertenencia de cada bodega.

## Objetivos

- Mantener en el tab **Centros de Salud** la creación, edición, activación y desactivación de centros.
- Abrir el detalle de un centro sin salir de Mantenedores.
- Administrar desde ese detalle solamente las bodegas del centro seleccionado.
- Conservar las reglas de negocio, permisos administrativos, auditoría y mensajes existentes.
- Mantener la selección del centro en la URL para soportar recarga, historial y enlaces directos.
- Retirar el tab independiente **Bodegas**.

## No objetivos

- No eliminar centros ni bodegas físicamente.
- No cambiar el modelo Prisma ni crear una migración de base de datos.
- No rediseñar los tabs de Usuarios o Unidades y Servicios.
- No agregar administración de usuarios, stock, pedidos o movimientos dentro del detalle del centro.
- No crear una operación para trasladar una bodega entre centros.

## Criterios que evitar

- No mostrar bodegas de otros centros dentro del detalle seleccionado.
- No permitir que la interfaz o una llamada directa deje activa una bodega cuyo centro esté inactivo.
- No desactivar en cascada bodegas o usuarios al desactivar un centro.
- No ocultar la razón cuando una regla impida desactivar un centro o una bodega.

## Restricciones y reglas existentes

- Solo un usuario administrador puede acceder y modificar mantenedores.
- Un centro no puede desactivarse mientras tenga bodegas activas.
- Un centro tampoco puede desactivarse mientras tenga usuarios activos; estos deben reasignarse o desactivarse primero.
- Una bodega no puede desactivarse mientras tenga stock disponible positivo.
- Todas las mutaciones deben continuar registrándose mediante `AuditLogger`.
- Las operaciones siguen usando Server Actions, Zod, Prisma y `revalidatePath("/mantenedores")`.

## Enfoques considerados

### 1. Detalle dentro del tab con estado reflejado en la URL (seleccionado)

La lista y el detalle comparten el tab **Centros de Salud**. La selección se representa con `centroId` en `/mantenedores?tab=centros&centroId=<id>`. Encaja con la navegación actual, permite recargar o compartir el enlace y evita crear una jerarquía de rutas adicional.

### 2. Página independiente por centro

Una ruta como `/mantenedores/centros/[id]` daría más espacio para ampliar el detalle en el futuro, pero agrega estructura y navegación innecesarias para el alcance actual.

### 3. Modal o panel lateral

Mantendría visible la lista, pero ofrece poco espacio para filtros, tabla y formularios de bodegas, especialmente en dispositivos móviles.

## Diseño funcional

### Navegación principal

- Los tabs visibles serán **Usuarios**, **Centros de Salud** y **Unidades y Servicios**.
- `bodegas` dejará de ser un `TabKey` válido.
- Si se abre una URL antigua con `tab=bodegas`, la pantalla mostrará el tab **Centros de Salud** y limpiará ese valor obsoleto de la URL.
- Al cambiar a otro tab se eliminará `centroId`, porque solo tiene significado dentro de Centros de Salud.

### Lista de centros

La lista conserva:

- búsqueda por nombre;
- filtro por estado;
- botón **Nuevo centro**;
- estado Activo/Inactivo;
- acciones de editar y activar/desactivar.

Cada fila tendrá una acción clara **Administrar** (y el nombre podrá actuar como acceso equivalente) que establecerá `tab=centros&centroId=<id>` sin recargar toda la página. La lista puede mostrar la cantidad total de bodegas del centro como información adicional.

### Detalle del centro

El detalle reemplaza el contenido de la lista dentro de la misma tarjeta y contiene:

1. Botón **Volver a centros**, que elimina `centroId` y conserva `tab=centros`.
2. Encabezado con nombre del centro, distintivo Activo/Inactivo y cantidad de bodegas.
3. Acciones **Editar centro** y **Activar/Desactivar centro**.
4. Sección **Bodegas del centro**.

Si `centroId` no existe o no corresponde a un centro cargado, se vuelve de forma segura a la lista y se informa que el centro no fue encontrado. No se debe renderizar información parcial ni de otro centro.

### Bodegas del centro

La sección reutiliza la tabla y los formularios actuales, adaptados al contexto del centro:

- solo recibe y muestra bodegas cuyo `centroId` coincide con el centro seleccionado;
- mantiene búsqueda por nombre y filtro Activas/Inactivas;
- elimina el filtro y la columna **Centro de Salud**, porque el contexto ya lo identifica;
- mantiene columnas Nombre, Tipo, Estado y Acciones;
- ofrece **Nueva bodega**;
- permite editar nombre, tipo y estado;
- permite activar o desactivar con confirmación y feedback mediante `toast`.

En creación y edición, el centro queda fijo: se envía su identificador como dato oculto y no se ofrece un selector para mover la bodega a otro centro. El servidor no debe confiar solo en el filtrado visual y debe validar la relación usada por la operación.

### Coherencia de estados

- Desactivar un centro continúa siendo una operación bloqueada si posee bodegas activas o usuarios activos. La interfaz mostrará el mensaje específico devuelto por el servidor.
- Las bodegas no se desactivan automáticamente al intentar desactivar el centro.
- En un centro inactivo, **Nueva bodega** y la activación de bodegas quedan deshabilitadas con una explicación visible. Las bodegas existentes sí pueden consultarse y editarse sin dejarlas activas.
- Al crear una bodega para un centro activo, su estado inicial será activo, como ocurre actualmente.
- La Server Action debe rechazar la creación o activación de una bodega si el centro asociado está inactivo, incluso si se invoca fuera de esta pantalla.
- La desactivación de una bodega conserva el bloqueo cuando existe stock positivo.

## Datos y componentes

- `listarMantenedores` puede seguir cargando centros y bodegas en conjunto; no se requiere una consulta nueva ni un cambio de esquema.
- `MantenedoresTabs` entregará centros y bodegas al flujo unificado de Centros.
- `CentrosTabla` pasará a coordinar la vista de lista o podrá dividirse en un contenedor de centros y un componente de detalle.
- La tabla de bodegas debe admitir el modo contextual sin duplicar la lógica de activar, desactivar y editar.
- El formulario de bodega debe admitir un centro fijo; cualquier uso futuro no contextual puede conservarse solo si sigue siendo necesario.
- Los formularios y acciones exitosas deben cerrar el modal, mostrar confirmación y reflejar los datos revalidados sin abandonar el detalle seleccionado.

## Estados de interfaz

- **Sin centros:** mensaje actual y botón para crear el primero.
- **Centro sin bodegas:** mensaje indicando que todavía no tiene bodegas y acción para crear una, si el centro está activo.
- **Filtro sin resultados:** mensaje diferenciado de la ausencia total de bodegas.
- **Operación pendiente:** acciones involucradas deshabilitadas para prevenir envíos repetidos.
- **Centro inactivo:** aviso visible que explica por qué no se pueden crear ni activar bodegas.
- **Error de regla de negocio:** `toast` con el mensaje exacto y permanencia en el detalle.

## Accesibilidad y adaptación

- Los controles iconográficos conservarán etiquetas accesibles y `title` descriptivos.
- La navegación de regreso será un botón real, utilizable con teclado.
- Las tablas mantendrán desplazamiento horizontal en pantallas estrechas.
- Estado, tipo y acciones no dependerán exclusivamente del color.
- El foco inicial de los modales y su cierre con Escape conservarán el comportamiento vigente.

## Verificación y criterios de aceptación

1. El tab independiente **Bodegas** ya no aparece.
2. Un administrador puede crear, editar, activar y desactivar un centro desde **Centros de Salud**.
3. **Administrar** abre el detalle correcto y agrega `centroId` a la URL.
4. Recargar o abrir directamente esa URL conserva el mismo detalle.
5. **Volver a centros** regresa a la lista y elimina `centroId`.
6. El detalle nunca muestra bodegas de otro centro.
7. Una bodega nueva queda asociada al centro del detalle sin pedir al usuario que lo seleccione.
8. Editar una bodega desde el detalle no permite cambiarla de centro.
9. Crear o activar una bodega de un centro inactivo falla también en el servidor.
10. Desactivar una bodega con stock positivo sigue bloqueado y presenta el motivo.
11. Desactivar un centro con bodegas activas o usuarios activos sigue bloqueado y presenta el motivo.
12. Una URL con centro inexistente vuelve de forma segura a la lista.
13. Una URL antigua con `tab=bodegas` se normaliza a `tab=centros`.
14. Las operaciones quedan auditadas y los demás tabs continúan funcionando.
15. Las pruebas automatizadas cubren filtrado por centro, navegación de URL, estados vacíos y validaciones de activación; lint, pruebas y build finalizan correctamente.

## Decisiones dejadas al implementador

- La separación exacta entre contenedor, lista y detalle, siempre que no se duplique la lógica de bodegas.
- Los nombres internos de componentes y tipos.
- El texto breve de ayudas y estados vacíos, manteniendo el significado definido aquí.
- Si la cantidad de bodegas se calcula previamente o mediante filtrado en memoria, dado el conjunto ya cargado.

## Complemento: concurrencia e historial (revisión del PR)

### Protocolo de bloqueo

- Toda operación sobre una bodega existente debe bloquear primero la fila `Bodega` y, solo si necesita validar el centro, bloquear después la fila `Centro`. Este orden coincide con los movimientos de stock y evita ciclos `Centro → Bodega` frente a `Bodega → Centro`.
- La creación de una bodega, al no tener aún una fila que bloquear, debe bloquear su `Centro`, validar que siga activo y crear la bodega en la misma transacción.
- La desactivación de una bodega debe bloquear la fila `Bodega`, consultar el stock positivo dentro de esa transacción y actualizar el estado solo si el saldo continúa en cero.
- La desactivación de un centro debe bloquear la fila `Centro`, validar bodegas y usuarios activos dentro de la transacción y actualizar de forma atómica.
- Ninguna corrección se basará en reintentar interbloqueos; el orden consistente debe impedirlos.

### Historial del detalle

- Abrir un centro desde la lista agrega una entrada al historial mediante `router.push`.
- **Volver a centros** usa `router.back()` solo cuando el detalle fue abierto desde la lista en la misma vida del componente.
- Si el detalle llegó por enlace directo, pestaña nueva o recarga, **Volver a centros** reemplaza la URL por `/mantenedores?tab=centros`; nunca debe abandonar Mantenedores ni depender de `history.length` o `document.referrer`.
- `router.replace` se reserva para normalizar URLs obsoletas o identificadores inválidos, porque esas entradas no deben permanecer en el historial.

### Cobertura concurrente

- La suite MySQL debe iniciar simultáneamente una entrada y una edición de bodega para demostrar que el orden común no produce un interbloqueo y conserva las reglas de compatibilidad.
- Debe competir la desactivación de una bodega con una entrada de stock y demostrar que nunca queda inactiva con saldo positivo.
- Debe competir la desactivación de un centro con la creación y con la activación de una bodega; solo puede confirmarse una combinación coherente de estados.
- La evidencia de espera puede ocurrir sobre `Bodega` o `Centro`, pero debe corresponder a las conexiones participantes, a un bloqueo de registro exclusivo y al estado `WAITING`.
- En escenarios primaria/secundaria, la evidencia debe conservar la dirección: el hilo de la secundaria solicita y el hilo de la primaria bloquea. La correlación usa directamente los `THREAD_ID` de Performance Schema, sin traducirlos mediante `PROCESSLIST_ID`.
