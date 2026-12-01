# Aislamiento de MySQL para pruebas de integración

## Intención

Cerrar las dos observaciones menores del PR #42: comprobar la disponibilidad real de MySQL por TCP y permitir que dos ejecuciones de la suite de integración convivan sin compartir contenedor, red, volumen ni puerto.

## Enfoques considerados

- Archivo de bloqueo local: evita simultaneidad, pero puede quedar obsoleto tras una terminación abrupta y no permite paralelismo.
- Proyecto y puerto fijos: es el estado actual y permite interferencias entre ejecuciones.
- Proyecto Compose y puerto dinámico por ejecución: seleccionado porque aísla recursos y permite paralelismo en Windows, Linux y CI.

## Diseño aprobado

- El healthcheck de MySQL usa explícitamente TCP contra `127.0.0.1`.
- Cada runner genera un nombre de proyecto Compose único y lo transmite a todos los comandos de esa ejecución.
- Docker publica el puerto `3306` del contenedor en un puerto efímero de `127.0.0.1`.
- Tras el arranque saludable, el runner consulta el puerto publicado, construye una URL MySQL local y la valida antes de migrar.
- El `finally` desmonta únicamente el proyecto Compose creado por esa ejecución.
- Una ejecución no puede detener ni reutilizar los recursos de otra.

## Restricciones

- No usar `prisma db push`; se mantienen `prisma migrate deploy` y MySQL 8.4.
- La URL descubierta debe seguir limitada a `127.0.0.1`, base `inventario_integration`, usuario de integración y sin parámetros ni fragmentos.
- El runner debe funcionar sin Bash y limpiar sus recursos tanto en éxito como en error.
- No se modifica la base local normal del puerto `3308`.

## Verificación

- Pruebas unitarias del nombre de proyecto, lectura de puerto y URL segura.
- Prueba de dos ejecuciones simultáneas con proyectos y puertos distintos, ambas exitosas y con limpieza independiente.
- Suite unitaria, integración MySQL, TypeScript, build y `git diff --check`.
