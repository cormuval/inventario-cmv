# Especificacion: Autenticacion con Google (NextAuth v5)

| Campo | Valor |
| --- | --- |
| Estado | Implementado — pendiente de verificacion con credenciales reales |
| Fecha | 2026-08-10 |
| Responsable | Renzo Vergara |
| Modulo | `src/modules/auth` + `src/auth.ts` |
| Dependencias | `next-auth@5.0.0-beta.32`, Prisma/MySQL |

## 1. Objetivo

Reemplazar la sesion simulada del MVP (`DEMO_USER_EMAIL`) por autenticacion real con Google OAuth,
restringiendo el acceso al dominio institucional y a funcionarios registrados y activos.

## 2. Alcance

Incluye:

- Login con Google como unico metodo de acceso.
- Proteccion de todas las rutas de la aplicacion via middleware.
- Resolucion del funcionario de la sesion (id, nombre, rol, centro, bodega) desde la base de datos.
- Cierre de sesion desde el layout.
- Siembra de los administradores iniciales.

No incluye: administracion de usuarios por UI, recuperacion de cuentas, ni otros proveedores OAuth.

## 3. Reglas de negocio

| # | Regla | Motivo devuelto | Donde se aplica |
| --- | --- | --- | --- |
| RN-1 | El proveedor debe ser Google | `proveedor_no_soportado` | `signIn` en `src/auth.ts` |
| RN-2 | Google debe reportar el correo como verificado | `correo_no_verificado` | `signIn` |
| RN-3 | El correo debe pertenecer al dominio `@cmvalparaiso.cl` | `dominio_no_autorizado` | `signIn` + `esCorreoInstitucional` |
| RN-4 | El correo debe existir en la tabla `Usuario` | `usuario_no_registrado` | `signIn` |
| RN-5 | El usuario debe tener `Estado = true` | `usuario_inactivo` | `signIn` y `obtenerSessionUser` |
| RN-6 | Sin sesion valida, toda ruta redirige a `/auth/login` | — | `middleware.ts` |
| RN-7 | Con sesion valida, `/auth/login` redirige a `/` | — | callback `authorized` |

Notas sobre RN-3:

- La comparacion es exacta contra el dominio completo, previo `trim` + `toLowerCase`.
  Se rechazan variantes como `sub.cmvalparaiso.cl`, `notcmvalparaiso.cl` o `cmvalparaiso.cl.attacker.com`.
- El parametro `hd=cmvalparaiso.cl` que se envia a Google es solo una sugerencia visual
  en el selector de cuentas; **no** es una medida de seguridad y por eso la validacion
  se repite en el servidor.
- Las cuentas `@gmail.com` quedan cubiertas por esta misma regla, sin lista negra aparte.

## 4. Arquitectura

```
src/
  config/auth.ts                          constantes (dominio, rol admin, rutas, motivos de rechazo)
  auth.config.ts                          config edge-safe: provider Google, sesion JWT, callback authorized
  auth.ts                                 NextAuth() + callbacks signIn / jwt / session (con Prisma)
  middleware.ts                           NextAuth(authConfig) protege todas las rutas no-API
  types/next-auth.d.ts                    tipos de Session y JWT
  app/api/auth/[...nextauth]/route.ts     handlers GET/POST
  app/auth/login/page.tsx                 formulario de acceso + mensajes de error
  modules/auth/
    actions/auth.action.ts                iniciarSesionGoogle / cerrarSesion
    components/boton-google.tsx           boton de login (client)
    components/boton-cerrar-sesion.tsx    boton de logout (client)
    components/control-inactividad-sesion.tsx  aviso y cierre por inactividad
    hooks/use-inactividad-sesion.ts        temporizadores y sincronizacion de pestañas
    lib/sesion-persistente.ts              validacion y renovacion en servidor
    utils/dominio.ts                      normalizarEmail / obtenerDominio / esCorreoInstitucional
    utils/mensajes.ts                     traduccion de codigos de error a texto
  shared/lib/auth.ts                      obtenerSessionUser / requireSessionUser / permisos por rol
```

**Split de configuracion.** El middleware corre en runtime edge y no puede cargar Prisma.
Por eso `auth.config.ts` no importa nada de Node y solo valida la presencia del token,
mientras que las validaciones contra la base viven en `auth.ts`.

**Estrategia de sesion: JWT.** No se usa el adapter de Prisma, de modo que el esquema
existente no requiere las tablas `Account`, `Session` ni `VerificationToken`.
Duracion maxima absoluta: 8 horas (`DURACION_SESION_SEGUNDOS`). Ademas, cada inicio de
sesion tiene un registro persistente `SesionUsuario` que controla la inactividad y permite
revocar una sesion concreta sin afectar otros inicios de sesion del mismo funcionario.

## 5. Flujo de inicio de sesion

1. Ruta protegida sin sesion -> middleware redirige a `/auth/login`.
2. El usuario envia el formulario -> server action `iniciarSesionGoogle()` -> `signIn("google")`.
3. Google autentica y responde en `/api/auth/callback/google`.
4. Callback `signIn`: aplica RN-1 a RN-5. Si falla, retorna la URL
   `/auth/login?error=<motivo>` y la pagina muestra el mensaje correspondiente.
5. Callback `jwt`: carga desde `Usuario` los datos del funcionario y crea una fila
   `SesionUsuario` solo en el inicio de sesion inicial. Guarda su identificador junto con
   (`idUser`, `nombre`, `apPaterno`, `rol`, `centroId`, `bodegaId`) en el token.
6. Callback `session`: expone esos datos y `sesionId` en la sesion.
7. Redireccion a `/`. Las sesiones creadas por otros logins del mismo usuario permanecen
   independientes.

## 6. Contrato de sesion

`obtenerSessionUser()` retorna `SessionUser | null`; `requireSessionUser()` lanza `Error` si no hay sesion.

```ts
interface SessionUser {
    id: string;
    nombre: string;
    apPaterno: string;
    email: string;
    rol: string;          // R01..R07
    centroId: string;
    bodegaId: string | null;
}
```

Ambas funciones **revalidan contra la base de datos** en cada llamada. Esto tiene el costo
de una o mas consultas indexadas por request (usuario y sesion) y, cuando corresponde, una
escritura de renovacion limitada a una vez por minuto, a cambio de que una baja, un cambio
de rol o la expiracion de la sesion tengan efecto inmediato, sin esperar a que expire el
token de 8 horas.

Ademas de validar el usuario, el servidor exige un `sesionId` persistente, comprueba que la
fila pertenezca al usuario, no este revocada y que siga dentro de sus dos vencimientos:

- Inactividad: 30 minutos exactos desde la ultima actividad significativa confirmada.
- Duracion maxima: 8 horas desde el inicio de sesion, sin posibilidad de extension.

La comprobacion central se aplica obligatoriamente en el servidor antes de autorizar cada
Server Action o consulta protegida. Una sesion vencida, revocada, inexistente o asociada a
otro usuario devuelve una sesion no valida; `requireSessionUser()` conserva su error de
sesion no valida. Los tokens antiguos emitidos sin `sesionId` se rechazan y requieren
iniciar sesion nuevamente.

El canal de cierre es una excepcion limitada: un token con `cierrePendiente` solo puede
completar acciones de cierre de su propia sesión —el cierre automático por inactividad o
duración máxima, su limpieza o reintento al recuperar conectividad y el cierre manual
coordinado— después de comprobar usuario, `sesionId` y motivo en el servidor. Nunca
habilita ninguna consulta ni mutación de negocio. Un mensaje, solicitud o cookie con un
`sesionId` distinto se considera obsoleto y no puede revocar ni limpiar la sesión vigente.

La renovacion persistente se limita a una escritura por minuto. Las peticiones automaticas
futuras pueden validar sin renovar para no mantener una sesion artificialmente activa.

Los Server Actions existentes siguen usando `requireSessionUser()`
y los helpers `puedeAdministrar` / `puedeOperarEntrada` / `puedeOperarSalida`.

## 7. Cierre por inactividad y experiencia de sesion

Cada inicio de sesion mantiene su propio estado persistente. Las pestañas que comparten la
misma cookie representan esa misma sesion y sincronizan renovaciones y cierres mediante
`BroadcastChannel`, con respaldo en eventos `storage`; nunca se guardan datos de formularios
ni otra informacion sensible en almacenamiento local.

Se considera actividad significativa:

- clics;
- pulsaciones de teclado;
- navegacion o cambio de ruta;
- peticiones protegidas al servidor, incluida la renovacion confirmada.

El movimiento del mouse y el desplazamiento (`scroll`) aislados no renuevan la sesion. La
interfaz calcula el vencimiento efectivo como el menor entre el limite de inactividad y el
maximo absoluto de 8 horas, usando los tiempos entregados por el servidor.

Cuando faltan 5 minutos se muestra un dialogo accesible con la opcion `Seguir conectado`.
Cuando falta 1 minuto, el dialogo pasa a estado urgente y muestra una cuenta regresiva. La
opcion `Seguir conectado` solo puede adoptar un nuevo plazo confirmado por el servidor; no
puede extender el maximo absoluto de 8 horas. Al alcanzar exactamente cualquiera de los
limites, la sesion se cierra y las operaciones posteriores son rechazadas por el servidor.

El login distingue los dos motivos de cierre:

- Inactividad: `Tu sesión se cerró por inactividad. Vuelve a iniciar sesión para continuar.`
- Duracion maxima: `Tu sesión alcanzó su duración máxima. Vuelve a iniciar sesión para continuar.`

El cierre por inactividad no conserva formularios sin guardar. Un fallo de red no extiende el
plazo local ni permite continuar operando después del vencimiento confirmado. Si el plazo
vence sin red, la interfaz retira y desmonta el contenido protegido, conserva únicamente el
estado mínimo para reintentar el cierre y lo completa al recibir `online`; mientras tanto no
se muestran ni se habilitan operaciones de negocio.

Cambiar administrativamente el correo de un funcionario revoca, dentro de la misma
transacción, todas sus sesiones activas con motivo `cambio_correo`. Cada sesión se actualiza
por su propio `sesionId` y produce su propio evento de auditoría; si una auditoría falla, la
transacción completa (incluido el cambio de correo) se revierte. Un JWT que conserve el
correo anterior no obtiene contexto aunque el funcionario siga activo hasta que vuelva a
autenticarse con el correo vigente.

La edición administrativa produce además un único evento general `actualizar` para
`Usuario`, dentro de esa misma transacción; no se registra fuera de ella ni se duplica por
cada sesión revocada.

Cada fila `SesionUsuario` produce un único evento de auditoría `iniciar` al crearse, dentro
de la misma transacción que la creación. La primera transición efectiva de activa a revocada
produce un único evento `revocar` dentro de la misma transacción; la
guarda atómica `revocadaEn = null` hace que reintentos, carreras y cierres obsoletos no
dupliquen el evento. El evento identifica solo `SesionUsuario` y su ID, el usuario y, para
el cierre, el motivo (`manual`, `inactividad`, `duracion_maxima` o `cambio_correo`). No se
registran correo, token, cookie, clave idempotente ni otros secretos en eventos de
`SesionUsuario`. Esta prohibición es específica de esos eventos y no altera la auditoría
general preexistente de `Usuario`, salvo los cambios administrativos ya descritos.

## 8. Datos iniciales

`prisma/seed.ts` deja habilitados con rol `R01` (Administrador, todos los privilegios) a los correos definidos en la variable `SEED_ADMINISTRADORES` (formato `correo|Nombre|Apellido`, separados por `;`). Los correos reales no se versionan.

El upsert usa `email` como clave, por lo que re-ejecutar la siembra es idempotente.

Se mantiene el registro `admin@cmv.local` porque otros datos sembrados lo referencian por FK,
pero ya no puede iniciar sesion: su dominio no es el institucional (RN-3).

Los cambios del esquema se versionan con migraciones de Prisma. La habilitacion de usuarios
se hace por seed y no por migracion.

## 9. Variables de entorno

| Variable | Descripcion |
| --- | --- |
| `AUTH_SECRET` | Secreto de firma del JWT. Generar con `npx auth secret`. |
| `AUTH_GOOGLE_ID` | Client ID del cliente OAuth de Google Cloud. |
| `AUTH_GOOGLE_SECRET` | Client Secret del cliente OAuth. |
| `AUTH_URL` | URL publica de la app (`http://localhost:3000` en local). |
| `AUTH_TRUST_HOST` | `true` cuando la app corre detras de proxy o en Docker. |
| `DATABASE_URL` | Conexion MySQL (puerto 3308 en local). |

`DEMO_USER_EMAIL` quedo obsoleta y fue eliminada de `.env.example`.

## 10. Configuracion en Google Cloud

1. Crear/seleccionar el proyecto en Google Cloud Console.
2. **APIs & Services > OAuth consent screen**: tipo *Internal* (recomendado, restringe el
   consentimiento al Workspace de `cmvalparaiso.cl`). Scopes: `email`, `profile`, `openid`.
3. **APIs & Services > Credentials > Create credentials > OAuth client ID**, tipo *Web application*.
4. Authorized JavaScript origins: `http://localhost:3000`.
5. Authorized redirect URIs: `http://localhost:3000/api/auth/callback/google`.
   Para produccion, agregar `https://<dominio>/api/auth/callback/google`.
6. Copiar Client ID y Client Secret al `.env`.

## 11. Verificacion

Verificacion historica (2026-08-10) — `npm test` (16 tests, `src/__tests__/auth-dominio.test.ts`
cubre RN-3):

- acepta los dos correos institucionales habilitados;
- acepta mayusculas y espacios alrededor;
- rechaza `@gmail.com`, `@googlemail.com`, `@hotmail.com`, `@cmv.local`;
- rechaza subdominios y dominios que contienen al institucional como substring;
- rechaza nulos y formatos invalidos.

Con credenciales reales cargadas en `.env` (2026-08-10):

| # | Caso | Resultado esperado | Estado |
| --- | --- | --- | --- |
| CP-0 | Provider registrado en `/api/auth/providers` | `google` con callback `/api/auth/callback/google` | OK |
| CP-1 | Entrar a `/stock` o `/` sin sesion | 307 a `/auth/login?callbackUrl=...` | OK |
| CP-1b | Render del login | Muestra "Acceso institucional", dominio y boton de Google | OK |
| CP-1c | URL de autorizacion generada | `client_id` real, `redirect_uri` correcta, `hd=cmvalparaiso.cl`, PKCE S256 | OK |
| CP-1d | Google acepta el cliente | Llega a la pantalla de login, sin `redirect_uri_mismatch` ni `invalid_client` | OK |
| CP-1e | Mensajes de rechazo renderizados en `/auth/login?error=...` | Texto correcto para dominio, no registrado e inactivo | OK |
| CP-1f | Siembra en MySQL | Los dos correos con `Rol = R01` y `Estado = 1` | OK |
| CP-2 | Login con `funcionario@cmvalparaiso.cl` | Entra a `/`, header muestra nombre y rol `R01` | OK (manual) |
| CP-3 | Login con `admin.ejemplo@cmvalparaiso.cl` | Igual que CP-2 | OK (manual) |
| CP-4 | Login con una cuenta `@gmail.com` | Vuelve al login con el mensaje de dominio no autorizado | OK (manual) |
| CP-5 | Login con un `@cmvalparaiso.cl` no sembrado | Mensaje "no esta registrado como funcionario" | OK (manual) |
| CP-6 | Usuario con `Estado = false` | Mensaje "cuenta inactiva" | **No ejecutado** |
| CP-7 | Cerrar sesion | Vuelve a `/auth/login`; `/stock` ya no es accesible | OK (manual) |
| CP-8 | Ir a `/auth/login` con sesion activa | Redirige a `/` | OK (manual) |

Estado del entorno historico (2026-08-10): `npx tsc --noEmit` sin errores, `npm run build`
correcto, `npm test` 16/16.
CP-2 a CP-8 fueron ejecutados manualmente en el navegador por Renzo Vergara el 2026-08-10,
con MySQL local sembrado y credenciales reales de Google Cloud.

CP-6 quedo sin ejecutar: requiere desactivar un funcionario (`Estado = false`) durante la
prueba y no se hizo. La ruta esta cubierta por codigo en dos puntos (`signIn` en `src/auth.ts`
y `obtenerSessionUser` en `src/shared/lib/auth.ts`), pero no por una prueba end-to-end.

Verificacion integral actualizada (2026-12-16): `npm.cmd test` aprobo 96 archivos y 728
pruebas; las seis pruebas enfocadas de inactividad aprobaron 61/61. `npx.cmd tsc --noEmit`
y `npm.cmd run build` finalizaron sin errores. `npm.cmd run lint` permanece bloqueado por la
ausencia preexistente de configuracion ESLint migrada; no se modifico esa configuracion.

## 12. Decisiones y riesgos

- **JWT en vez de adapter Prisma**: evita agregar tablas de Auth.js al esquema heredado.
  Consecuencia: la revocacion inmediata depende de la revalidacion descrita en la seccion 6 y
  del registro independiente `SesionUsuario`.
- **Sin bypass de desarrollo**: se descarto una variable tipo `AUTH_DEV_BYPASS` para no dejar
  un camino que omita la autenticacion. Sin credenciales de Google, la app no permite ingresar.
- **`npm run lint` no esta configurado** en el repositorio (no existe archivo de configuracion
  de ESLint y el comando abre un asistente interactivo). Es una condicion previa a este cambio.

## 13. Trabajo futuro

- ABM de funcionarios desde `/mantenedores` para no depender del seed.
- Definir las variables `AUTH_*` del entorno productivo y su redirect URI.
