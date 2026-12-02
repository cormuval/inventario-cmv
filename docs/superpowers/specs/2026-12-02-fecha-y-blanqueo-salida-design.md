# Diseño: Fecha retroactiva y blanqueo del formulario de salida

## Intención

Permitir que el Encargado de Bodega registre movimientos de salida correspondientes a los últimos siete días sin aceptar fechas futuras, y dejar el formulario preparado para una nueva operación después de cada registro exitoso. El cambio debe evitar duplicaciones accidentales sin impedir la descarga del comprobante PDF de la última salida.

## Objetivos

- Admitir como fecha de salida cualquier día entre hoy y siete días atrás, ambos inclusive.
- Impedir fechas futuras o anteriores al límite tanto en la interfaz como en el servidor.
- Limpiar automáticamente los datos operativos después de guardar exitosamente.
- Mantener visible y funcional la descarga del PDF correspondiente a la salida recién registrada.
- Conservar los datos ingresados cuando el registro falla para que el usuario pueda corregirlos.

## No objetivos

- Cambiar el contenido o formato del comprobante PDF.
- Modificar el historial de salidas, las reglas de descuento de stock o el envío por correo.
- Incorporar un paso adicional de confirmación o un botón «Registrar nueva salida».

## Restricciones

- La fecha mínima es hoy menos siete días calendario y la máxima es hoy.
- La validación del servidor sigue siendo la fuente de verdad ante formularios manipulados.
- La fecha usada por la interfaz debe respetar el día local operativo y no desplazarse por conversiones UTC.
- El resultado exitoso y su `id` deben permanecer disponibles para `BotonDescargarComprobante` aunque se limpien los campos.
- No se limpia el formulario si la Server Action responde con error.

## Enfoques considerados

### 1. Limpieza automática después del éxito — seleccionado

Al recibir una respuesta exitosa, el formulario vuelve a sus valores iniciales y remonta el componente de detalles. La bodega se reinicializa a la bodega asignada o predeterminada, se recargan sus lotes y el panel de éxito conserva el identificador de la operación para descargar el PDF. Es el flujo más rápido para registros consecutivos y reduce el riesgo de repetir productos o cantidades.

### 2. Bloqueo hasta pulsar «Registrar nueva salida» — descartado

Conserva todos los datos visibles y deshabilita la edición hasta una acción explícita. Hace más evidente que la operación terminó, pero agrega un paso innecesario a cada registro consecutivo.

## Diseño funcional

El campo `Fecha` expondrá `min` y `max` calculados para el día actual: siete días atrás y hoy. La validación existente `validarFechaSalida` continuará rechazando cualquier valor fuera de ese intervalo en el esquema de creación.

Después de una respuesta exitosa, `OrdenSalidaForm`:

- restablece la fecha a hoy;
- reinicializa centro y bodega a los valores asignados o predeterminados;
- vuelve el tipo a `Consumo Interno`;
- limpia bodegas y centros de destino, productos, lotes, cantidades y líneas seleccionadas;
- limpia los campos no controlados del formulario, incluido correo, destino y confirmaciones, mediante un reinicio del elemento `form`;
- remonta `OrdenSalidaDetallesField` y recarga los lotes de la bodega reinicializada;
- conserva el estado exitoso con el número de salida y el botón de descarga PDF.

Una respuesta fallida no ejecuta ninguno de estos reinicios.

## Criterios de aceptación

1. El calendario permite hoy y el séptimo día anterior, pero limita fechas futuras y el octavo día anterior.
2. El backend acepta ambos extremos válidos y rechaza valores fuera de ellos.
3. Tras registrar con éxito, no permanecen productos, cantidades, destinos, correo ni confirmaciones de la operación anterior.
4. La fecha vuelve a hoy, el tipo vuelve a `Consumo Interno` y la bodega queda reinicializada al valor asignado o predeterminado.
5. El comprobante PDF de la última salida permanece disponible después de la limpieza.
6. Ante un error, los datos ingresados permanecen para su corrección.

