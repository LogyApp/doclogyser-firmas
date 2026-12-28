-- Permite reenviar el recordatorio general desde Historial de Confirmaciones.
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'inventario', 'Inventario', 'Roles que pueden reenviar el recordatorio de confirmación de inventario', '', 'Inventario, Sistema',
       'Roles que pueden reenviar por correo el recordatorio general de confirmación del mes actual desde Historial de Confirmaciones. Vacío: nadie puede reenviarlo; el interruptor del recordatorio también debe estar habilitado.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
  WHERE Modulo = 'inventario' AND Seccion = 'Inventario'
    AND Concepto = 'Roles que pueden reenviar el recordatorio de confirmación de inventario'
);
