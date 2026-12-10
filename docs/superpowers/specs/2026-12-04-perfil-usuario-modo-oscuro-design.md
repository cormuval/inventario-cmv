# Perfil de usuario y modo oscuro — Diseño

## Intención

Mejorar el acceso a la identidad y al contexto operativo del funcionario, trasladando sus datos desde la barra lateral hacia el encabezado. Al mismo tiempo, incorporar un modo oscuro consistente con shadcn para que toda la aplicación pueda adaptarse a la preferencia visual del usuario.

## Objetivos

- Mostrar en el extremo superior derecho un avatar, el nombre del funcionario y un menú desplegable.
- Usar la fotografía de la cuenta de Google cuando esté disponible y mostrar iniciales como respaldo.
- Mostrar en el menú el correo, rol, centro y todas las bodegas asignadas.
- Incluir la acción `Cerrar sesión` en el menú y retirar el botón independiente actual.
- Eliminar la tarjeta de datos del funcionario ubicada al pie de la barra lateral.
- Mantener el perfil usable en escritorio y celular, ocultando el nombre en anchos reducidos y conservando el avatar como activador.
- Incorporar temas claro, oscuro y del sistema mediante el patrón recomendado por shadcn y `next-themes`.
- Recordar la selección de tema y evitar inconsistencias durante la hidratación inicial.
- Mantener navegación, notificaciones, permisos y cierre de sesión sin cambios funcionales.

## Fuera de alcance

- Editar los datos del funcionario desde el menú.
- Subir o modificar una fotografía dentro de la aplicación.
- Cambiar el modelo de permisos, centros o bodegas.
- Rediseñar las pantallas funcionales o la navegación general.
- Guardar la preferencia de tema en la base de datos.

## Criterios de rechazo

- Duplicar la información completa del funcionario en la barra lateral y en el encabezado.
- Mostrar una imagen rota cuando Google no entregue fotografía.
- Crear un modo oscuro limitado al encabezado que deje superficies principales ilegibles o claras.
- Reducir el área útil del encabezado en celular con el nombre completo o los accesos móviles desbordados.
- Introducir consultas adicionales a la base de datos solo para obtener la fotografía.

## Restricciones

- Next.js 15, React 19 y TypeScript estricto.
- Componentes con el estilo `new-york` y variables CSS de shadcn.
- Interfaz y textos en español.
- El cierre de sesión continuará usando la Server Action existente.
- Los datos de rol, centro y bodegas seguirán obteniéndose desde la base de datos en el layout protegido.
- La fotografía se tomará de la sesión de Google/NextAuth y no se persistirá en Prisma.
- La interfaz debe funcionar mediante teclado y exponer etiquetas accesibles.

## Enfoques considerados

### 1. Menú unificado en el encabezado — seleccionado

Un único activador presenta avatar y nombre. El desplegable concentra identidad, asignaciones, selector de tema y cierre de sesión. En celular solo permanece visible el avatar. Este enfoque elimina duplicación y mantiene accesibles todas las acciones en poco espacio.

### 2. Perfil y tema como controles separados

Mantiene un menú de perfil y agrega un botón de tema independiente. Hace más evidente el cambio de tema, pero añade ruido al encabezado y compite con las notificaciones y la navegación móvil.

### 3. Mantener la tarjeta lateral y añadir un menú resumido

Requiere menos cambios en la barra lateral, pero duplica información y no resuelve bien el acceso al perfil en celular. Se descarta por ir contra la intención principal.

## Diseño funcional

### Encabezado

El bloque derecho conservará las notificaciones y añadirá el activador del perfil. En escritorio, el activador mostrará avatar, nombre truncado y un indicador de despliegue. En celular, mostrará solo el avatar con una etiqueta accesible que identifique al funcionario.

La navegación móvil existente deberá conservarse sin producir desbordamiento. Cuando el ancho sea insuficiente, el perfil no forzará la aparición del nombre.

### Avatar

La URL de imagen de NextAuth se incorporará al perfil que recibe el layout. Se usará el componente Avatar de shadcn con imagen y respaldo. El respaldo se formará con hasta las dos primeras iniciales no vacías del nombre completo. Si la imagen no existe o falla, las iniciales permanecerán visibles.

### Menú de perfil

El contenido se organizará en secciones:

1. Nombre y correo.
2. Rol y centro.
3. Bodegas asignadas, o el texto `Sin bodegas asociadas` cuando la lista esté vacía.
4. Tema: `Claro`, `Oscuro` y `Sistema`, mostrando cuál está seleccionado.
5. `Cerrar sesión`.

Las listas extensas de bodegas tendrán un alto máximo desplazable para no exceder la pantalla. El menú se alineará al borde derecho y limitará su ancho en celular.

### Barra lateral

Se retirará la tarjeta `UserProfileCard`. El control para contraer o expandir la barra permanecerá en el pie, ocupando el espacio necesario según el estado de la barra.

### Modo oscuro

El layout raíz incluirá un proveedor de tema basado en clases. El documento permitirá suprimir la advertencia de hidratación producida por la clase aplicada en el cliente. El selector usará `system` como valor inicial y almacenará la preferencia con el mecanismo de `next-themes`.

Se definirán variables `.dark` para los tokens de shadcn. El shell dejará de depender de colores claros rígidos en fondos, bordes y textos; usará tokens semánticos o variantes explícitas `dark:` cuando el matiz institucional teal sea necesario. El toaster respetará el tema activo.

## Estados y manejo de fallos

- Sin fotografía: se muestran iniciales.
- Fotografía inválida o no cargada: el respaldo del avatar continúa visible.
- Sin bodegas: se muestra el estado vacío explícito.
- Tema aún no hidratado: no se muestra una selección incorrecta ni se cambia el contenido estructural del encabezado.
- Nombre extenso: se trunca visualmente sin perder el nombre accesible.
- Muchas bodegas: la sección se desplaza dentro del menú.

## Pruebas y verificación

- Pruebas unitarias del cálculo de iniciales y sus casos vacíos/espaciados.
- Pruebas del perfil con fotografía y con respaldo de iniciales.
- Pruebas del contenido del menú, estado sin bodegas y envío del cierre de sesión.
- Pruebas del selector de tema y sus tres opciones.
- Comprobación adaptable del activador: nombre visible en escritorio y oculto en celular mediante las clases acordadas.
- Ejecución completa de pruebas, lint y build.
- Inspección visual en escritorio y celular para temas claro y oscuro.

## Decisiones delegadas a la implementación

- División exacta entre componentes pequeños del menú y el shell, respetando las convenciones existentes.
- Selección de iconos de Lucide para tema e información del perfil.
- Ajustes menores de espaciado y ancho que no alteren la jerarquía descrita.
