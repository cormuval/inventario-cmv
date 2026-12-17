# Diseño: cierre de sesión por inactividad

## Intención

Evitar que una persona pueda operar en nombre de otra cuando queda abierto un computador compartido de bodega. Cada inicio de sesión se cerrará después de 30 minutos sin actividad significativa, con avisos cuando resten 5 minutos y 1 minuto. La expiración será aplicada tanto por la interfaz como por el servidor.

## Objetivos

- Medir la inactividad de cada inicio de sesión de forma independiente, incluso si el mismo usuario trabaja simultáneamente en otros equipos o navegadores.
- Considerar actividad significativa los clics, el teclado, la navegación y las operaciones reales con el servidor.
- No considerar actividad por sí solos el movimiento del mouse ni el desplazamiento de la página.
- Mostrar un aviso a los 25 minutos de inactividad y reforzarlo cuando quede 1 minuto, con una acción clara para continuar conectado.
- Cerrar la sesión a los 30 minutos, redirigir al login e informar que el cierre fue por inactividad.
- Rechazar en el servidor consultas o mutaciones protegidas de una sesión expirada, aunque el navegador no haya ejecutado su temporizador.
- Mantener un vencimiento absoluto del JWT como segunda barrera de seguridad.

## No objetivos

- Conservar o restaurar formularios sin guardar después del cierre.
- Mantener activas todas las sesiones de un usuario por actividad en un dispositivo distinto.
- Sustituir Google OAuth, la estrategia JWT de Auth.js o las reglas actuales de dominio, estado y rol.
- Cerrar sesiones de otros usuarios desde una pantalla administrativa.

## Antiobjetivos

- Una solución exclusivamente visual que permita seguir invocando Server Actions después de los 30 minutos.
- Renovar una sesión por ruido del dispositivo, como movimiento accidental del mouse, scroll aislado o procesos automáticos en segundo plano.
- Escribir en MySQL por cada evento del navegador.
- Conservar datos sensibles del formulario en almacenamiento local después de expirar.

## Restricciones y decisiones acordadas

- El umbral de inactividad es de 30 minutos.
- Cada login tendrá su propio identificador y estado persistente.
- La actividad de otra sesión del mismo usuario no renovará esta sesión.
- Los cambios no guardados se perderán al expirar.
- La interfaz y los mensajes estarán en español.
- Los cambios al esquema Prisma incluirán su migración versionada; no se usará `db:push`.
- La implementación se realizará en la rama `inactividad-Sesion` una vez aprobado este diseño.
- Como decisión de implementación, los JWT emitidos antes del despliegue, que no tengan identificador de sesión persistente, se considerarán inválidos y requerirán iniciar sesión nuevamente. No habrá un periodo de compatibilidad que debilite la validación.

## Enfoques considerados

### 1. Registro por sesión en la base de datos — elegido

Cada login crea un registro persistente y guarda su identificador en el JWT. La última actividad se actualiza de forma agrupada y toda autorización protegida verifica que el registro siga vigente.

Ventajas: sesiones realmente independientes, invalidación comprobable en el servidor, comportamiento explícito y fácil de probar. Coste: una tabla, una migración y accesos acotados a MySQL.

### 2. Actividad guardada en el JWT

La marca temporal se rotaría dentro del token. Evita una tabla, pero obliga a coordinar la reemisión de cookies entre Auth.js, componentes cliente, renderizado del servidor y Server Actions. Es más frágil y dificulta invalidar una sesión concreta.

### 3. JWT de 30 minutos renovado periódicamente

El cliente refrescaría la sesión mientras detecta uso. Es más simple, pero un refresco periódico puede confundirse con actividad real y los avisos pueden desincronizarse. Da menos garantías para el requisito de aplicación en servidor.

Se eligió el primer enfoque porque la seguridad de computadores compartidos pesa más que el coste moderado de persistencia.

## Modelo de datos

Se agregará un modelo Prisma para sesiones activas, relacionado con `Usuario`, con al menos:

- Identificador único de sesión.
- Usuario propietario.
- Fecha de creación.
- Última actividad confirmada.
- Fecha de expiración absoluta.
- Fecha opcional de revocación o cierre.

El identificador se incorporará al JWT mediante la ampliación de tipos existente. Al autenticarse correctamente se creará el registro; cerrar sesión voluntariamente o por inactividad lo marcará como revocado cuando sea posible. Los registros históricos podrán conservarse inicialmente para diagnóstico, dejando una futura política de limpieza fuera de este alcance.

El vencimiento absoluto seguirá siendo de 8 horas. `DURACION_SESION_SEGUNDOS` conservará ese significado y se añadirán constantes separadas para inactividad, avisos y frecuencia mínima de actualización.

## Flujo del servidor

1. Al completar un login válido, el callback JWT genera una sesión persistente y guarda su identificador en el token. La creación ocurre únicamente cuando Auth.js entrega `user` en el inicio de sesión exitoso; una actualización o rotación posterior del JWT reutiliza el identificador y no crea registros duplicados.
2. `obtenerSessionUser()` exige un identificador de sesión válido además del email institucional y del usuario activo.
3. La validación comprueba que la sesión no esté revocada, no haya superado su expiración absoluta y que `ultimaActividad` sea posterior al límite de 30 minutos.
4. Si la sesión venció, el servidor la considera inválida. `obtenerSessionUser()` retorna `null` y `requireSessionUser()` conserva su contrato de lanzar un error de sesión no válida.
5. Como decisión de implementación, una validación central causada por una petición protegida renueva la actividad, con limitación de escritura. Así, las operaciones existentes no deben modificarse una por una y las llamadas a `obtenerSessionUser()` o `requireSessionUser()` cuentan como uso del servidor. La aplicación no tiene polling periódico protegido; si se incorporara en el futuro, deberá validar sin renovar para no mantener sesiones artificialmente.
6. La actividad detectada en el navegador también se registra mediante una Server Action protegida que reutiliza la misma validación central. La escritura se limita, como máximo, a una actualización por minuto; una llamada más frecuente devuelve el vencimiento calculado sin volver a escribir.
7. La renovación nunca rescata una sesión que ya alcanzó los 30 minutos: la comprobación y actualización se realizan de forma atómica o transaccional para evitar carreras en el borde del vencimiento.
8. Las rutas renderizadas por el servidor siguen protegidas por `AppLayout`, mientras todas las operaciones internas continúan pasando por `obtenerSessionUser()` o `requireSessionUser()`.

El middleware edge puede seguir haciendo el filtro rápido basado en el JWT, pero no será la autoridad final sobre inactividad porque no accede a Prisma. La autoridad será la validación central del servidor.

## Flujo del navegador

Un componente cliente montado dentro de `AppSidebarShell` administrará la experiencia de inactividad en toda la zona protegida:

1. Recibe del servidor la última actividad confirmada y el vencimiento de la sesión.
2. Escucha clics, teclado y cambios de ruta. Ignora movimiento del mouse y scroll aislado.
3. Agrupa los eventos y confirma actividad con el servidor como máximo una vez por minuto. La respuesta del servidor se usa como fuente de verdad para recalcular los plazos; no se confía únicamente en el reloj local.
4. El vencimiento efectivo es el menor entre el límite de inactividad y el máximo absoluto de 8 horas. A 5 minutos del vencimiento efectivo muestra un diálogo modal accesible y ofrece `Seguir conectado` y `Cerrar sesión`.
5. Cuando queda 1 minuto, el mismo diálogo cambia a un estado urgente y muestra una cuenta regresiva visible.
6. Una interacción significativa antes del vencimiento solicita la renovación. En el diálogo, `Seguir conectado` confirma explícitamente la actividad y lo cierra.
7. Si el servidor rechaza la renovación o se alcanza el vencimiento, se ejecuta el cierre local, se redirige al login con un motivo de inactividad y no se conserva el contenido de formularios.

Las pestañas que compartan la misma cookie representan la misma sesión. Se sincronizarán mediante `BroadcastChannel` o el evento `storage`, de modo que una renovación o cierre en una pestaña actualice las demás. Esto no mezcla sesiones de navegadores o dispositivos distintos.

## Comportamiento ante red y concurrencia

- La actividad solo queda confirmada cuando responde el servidor. Si no hay conexión, la interfaz no extenderá indefinidamente el plazo local.
- Un fallo transitorio antes del vencimiento puede reintentarse de forma acotada; al llegar al límite sin confirmación, la sesión se cierra.
- Si dos pestañas renuevan a la vez, ambas reciben el mismo estado vigente y la limitación de escritura evita carga innecesaria.
- Si una operación llega después del límite, el servidor la rechaza antes de ejecutar lógica de negocio, aunque el diálogo todavía no se haya actualizado.

## Experiencia y mensajes

El aviso será un diálogo, no solo un toast, para que no pase inadvertido en un computador compartido. Texto propuesto:

- A 5 minutos: `Tu sesión está por cerrarse por inactividad.`
- A 1 minuto: `Tu sesión se cerrará en menos de un minuto.`
- Acciones: `Seguir conectado` y `Cerrar sesión`.
- En el login: `Tu sesión se cerró por inactividad. Vuelve a iniciar sesión para continuar.`

Si el máximo absoluto de 8 horas llega primero, el mismo diálogo avisará que la sesión debe renovarse por seguridad. `Seguir conectado` no extenderá ese máximo; al vencer se redirigirá al login con el mensaje `Tu sesión alcanzó su duración máxima. Vuelve a iniciar sesión para continuar.` Esta distinción es una decisión de implementación para no describir como inactividad un cierre ocurrido durante trabajo continuo.

El diálogo conservará el foco, será operable con teclado y tendrá etiquetas accesibles. El cierre por inactividad no se presentará como un error técnico.

## Pruebas y verificación

- Pruebas unitarias de cálculo de plazos y clasificación de eventos significativos.
- Pruebas del componente con temporizadores simulados: aviso a 5 minutos, estado de 1 minuto, renovación, expiración y sincronización entre pestañas.
- Pruebas de Server Actions para renovar una sesión vigente, limitar escrituras, rechazar una sesión vencida y no revivirla.
- Pruebas de `obtenerSessionUser()` y `requireSessionUser()` con sesión vigente, vencida, revocada, inexistente y perteneciente a otro usuario.
- Pruebas de callbacks Auth.js para creación del identificador de sesión y exposición de los datos necesarios.
- Verificación de que una operación de negocio no se ejecuta cuando la sesión expiró.
- Ejecución de la suite existente, lint y build.

## Documentación afectada

Se actualizará `docs/specs/spec-autenticacion-google.md` para distinguir el máximo absoluto de 8 horas del límite de 30 minutos por inactividad y documentar el flujo de avisos, renovación y validación del servidor.

## Decisiones dejadas al implementador

- Nombre exacto del modelo y campos Prisma, respetando las convenciones actuales.
- Uso de `BroadcastChannel` con respaldo en `storage`, según compatibilidad y facilidad de prueba.
- Componente shadcn existente más adecuado para el diálogo, sin incorporar una dependencia nueva si no es necesaria.
- Detalles de limpieza futura de registros históricos, que no forman parte de esta entrega.
