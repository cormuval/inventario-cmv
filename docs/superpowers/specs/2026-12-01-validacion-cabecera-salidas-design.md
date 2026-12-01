# Validación de cabecera antes del detalle en salidas intercentros

## Intención

Aplicar en **Nueva Salida** el mismo principio de validación progresiva utilizado en **Nueva Entrada**: el detalle de productos no debe estar disponible mientras falten datos obligatorios de la cabecera.

El cambio busca que, para una salida **A otros centros**, el usuario defina primero el centro y la bodega que recibirán los productos. Esto evita construir un detalle sin un destino receptor válido y permite limitar desde el inicio los productos a aquellos compatibles con la bodega receptora.

## Alcance y objetivos

- Aplicar el bloqueo al flujo cuyo tipo de salida sea **A otros centros**.
- Exigir, antes de habilitar el detalle:
    - Fecha.
    - Tipo de salida.
    - Centro de salud receptor.
    - Bodega receptora.
- Mantener como prerrequisitos operativos el centro y la bodega de origen, porque determinan el stock disponible.
- Mostrar un mensaje orientativo en lugar del detalle mientras falte algún campo requerido.
- Permitir seleccionar la bodega receptora antes de agregar productos.
- Una vez habilitado, ofrecer solamente stock cuyos productos sean compatibles con el tipo de la bodega receptora.
- Conservar las validaciones del esquema y del servidor como última barrera ante envíos inválidos.

## Fuera de alcance

- Cambiar las reglas sanitarias, de caducidad o de disponibilidad de stock.
- Modificar el proceso de recepción del préstamo o su código de recepción.
- Rediseñar los formularios de Consumo Interno, Merma o A otra bodega.
- Cambiar permisos, alcance territorial o reglas de acceso.
- Alterar el modelo de datos o crear migraciones.

## Comportamiento propuesto

### Estado inicial

Al seleccionar **A otros centros**, el formulario presentará los campos de centro y bodega receptores. La lista de bodegas receptoras dependerá únicamente del centro receptor seleccionado, su estado activo y las reglas de alcance ya existentes; no dependerá de productos previamente agregados.

Mientras falte uno de los campos requeridos, la sección Detalle mostrará un bloque informativo equivalente al de Nueva Entrada:

> Complete fecha, tipo de salida, centro de destino y bodega de destino para agregar productos.

No se montará el componente del detalle, por lo que no existirán controles activos ni campos ocultos de productos incompletos.

### Detalle habilitado

Cuando la cabecera esté completa, se montará el detalle. Los lotes disponibles se obtendrán desde la bodega de origen y se filtrarán para que solo aparezcan productos compatibles con el tipo de la bodega receptora seleccionada.

La compatibilidad reutilizará `esProductoCompatibleConBodega`; no se creará una segunda definición de las reglas por línea de producto y tipo de bodega.

### Cambios posteriores de cabecera

- Si se limpia el centro o la bodega receptora, el detalle vuelve a bloquearse.
- Si cambia el centro receptor, se limpia la bodega receptora.
- Si cambia la bodega receptora después de agregar productos, se reinicia el detalle para impedir que sobrevivan selecciones incompatibles con el nuevo destino.
- Si cambia el tipo de salida y se abandona **A otros centros**, se eliminan del estado del formulario las selecciones propias del préstamo intercentros y se aplica el comportamiento actual del nuevo tipo.
- Si cambia la bodega de origen, se recargan sus lotes y se reinicia el detalle para evitar conservar stock del origen anterior.

Este reinicio deliberado sigue el criterio de Nueva Entrada, que descarta el detalle cuando un cambio de cabecera altera su contexto de validación.

## Validación y manejo de errores

- La interfaz impedirá comenzar el detalle con una cabecera incompleta.
- Los campos de centro y bodega receptores conservarán la validación `required`.
- El esquema y la acción de servidor seguirán rechazando destinos ausentes, incompatibilidad de productos, stock insuficiente y demás condiciones actuales.
- Si no existen bodegas activas para el centro receptor, el detalle permanecerá bloqueado y el selector informará que no hay bodegas disponibles.
- Si la bodega receptora no admite ningún producto del stock de origen, el detalle se habilitará con una lista vacía y un mensaje de ausencia de productos compatibles; no se ofrecerán productos inválidos.

## Pruebas esperadas

Las pruebas de interfaz deben verificar al menos:

1. El detalle permanece oculto en **A otros centros** mientras falta el centro receptor.
2. El detalle permanece oculto mientras falta la bodega receptora.
3. El detalle aparece al completar fecha, tipo, centro receptor y bodega receptora.
4. Las bodegas receptoras pueden seleccionarse antes de agregar productos.
5. El detalle solo ofrece productos compatibles con la bodega receptora.
6. Cambiar el centro receptor limpia la bodega y vuelve a bloquear el detalle.
7. Cambiar la bodega receptora reinicia las líneas ya agregadas.
8. Cambiar la bodega de origen reinicia el detalle y carga únicamente sus lotes.
9. Los demás tipos de salida conservan su comportamiento actual.

## Enfoques considerados

### 1. Destino primero y productos compatibles después — seleccionado

La bodega receptora se elige antes del detalle y este filtra los productos según el destino. Cumple literalmente el orden requerido, evita selecciones inválidas y resuelve la dependencia circular actual.

### 2. Productos primero y destino después

Mantiene el comportamiento actual, donde los productos determinan las bodegas compatibles. Requiere menos cambios, pero contradice el requisito de completar la bodega receptora antes de habilitar el detalle.

### 3. Destino provisional con validación posterior

Permite cualquier destino y corrige incompatibilidades después. Fue descartado porque puede borrar trabajo ya ingresado y expone al usuario a más errores evitables.

## Restricciones técnicas

- La implementación debe permanecer en el formulario y componentes existentes del módulo `orden-salida`.
- Se deben reutilizar los componentes compartidos y las utilidades actuales de compatibilidad.
- No se requieren cambios de Prisma.
- La implementación posterior deberá seguir desarrollo guiado por pruebas y conservar la cobertura de los flujos existentes de traspasos y préstamos.

## Decisiones restantes para la implementación

La persona que implemente podrá decidir la organización interna del estado y las claves de reinicio de componentes, siempre que respete los comportamientos anteriores y no duplique las reglas de compatibilidad.
