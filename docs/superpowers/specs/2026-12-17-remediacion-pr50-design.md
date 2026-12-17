# Remediación de bloqueos del PR #50

## Intención

Dejar el cierre por inactividad integrable sobre el `main` vigente, sin perder perfil ni modo oscuro, y cerrar las brechas detectadas en middleware, modo offline, sincronización entre sesiones sucesivas, cambio de correo y auditoría.

## Enfoque aprobado

- Rebasar solamente los commits de inactividad posteriores a `a5eb6ff` sobre `origin/main`; no conservar commits ajenos ni reportes `.superpowers/sdd` en el PR.
- Conservar `UserProfileMenu`, imagen y tema de `main`, integrando allí `ControlInactividadSesion` y el cierre manual coordinado.
- Permitir que una identidad JWT limitada complete exclusivamente el cierre. Las rutas y acciones de negocio continúan rechazándola.
- Cuando el plazo venza sin red, retirar visual e interactivamente el contenido protegido, mantener reintentos y completar la limpieza al recuperar conectividad.
- Asociar renovaciones y cierres a un `sesionId`; servidor y cliente rechazan eventos o solicitudes de otra sesión.
- Comparar el correo actual de `Usuario` con el JWT y revocar las sesiones activas cuando Mantenedores cambie el correo.
- Auditar creación y primera revocación de sesión sin registrar correo, token ni clave idempotente.
- Usar componentes UI compartidos en el diálogo.

## Alternativas descartadas

- Fusionar `main` en la rama: resuelve conflictos, pero conserva el historial ajeno señalado por la revisión.
- Hacer pública toda Server Action con identidad vencida: ampliaría innecesariamente la superficie autorizada.
- Confiar solo en `BroadcastChannel`: no protege contra eventos tardíos de una sesión anterior ni contra el fallback de storage.
- Mantener datos visibles detrás de una capa translúcida offline: no satisface el objetivo de proteger un computador desatendido.

## Seguridad y pruebas

El servidor sigue siendo la autoridad. Toda operación de negocio requiere una sesión persistente activa. `cierrePendiente` autoriza exclusivamente acciones de cierre de la propia sesión: el cierre automático por inactividad o duración máxima, su limpieza/reintento de conectividad y el cierre manual coordinado. Nunca autoriza consultas ni mutaciones de negocio. El cierre limitado valida usuario, sesión esperada y motivo antes de revocar o limpiar cookies.

La prohibición de registrar correo, token, cookie o clave idempotente aplica a los eventos de auditoría de `SesionUsuario`; no modifica la auditoría general preexistente de `Usuario` fuera de los cambios administrativos ya descritos. Las pruebas cubrirán middleware→Server Action, desconexión y reconexión, sesión anterior frente a sesión nueva, cambio de correo activo, auditoría idempotente y convivencia con perfil/tema.
