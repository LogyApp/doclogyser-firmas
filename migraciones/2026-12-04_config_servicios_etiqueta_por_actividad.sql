-- Facturación / Ajustes Servicios: etiqueta de un campo del servicio según la Actividad escogida
-- (reemplaza fórmulas de AppSheet como, en Pepsico B/quilla para Cantidad:
--  IF([Actividad]=26,"Cantidad Inicial",IF(OR([Actividad]=92,[Actividad]=110),"Cantidad Horas","Cantidad"))).
--   etiqueta_por_actividad  JSON: [{"actividades":["26"],"etiqueta":"Cantidad Inicial"},
--                                  {"actividades":["92","110"],"etiqueta":"Cantidad Horas"}]
--                           IDs de Config_Actividad de la operación de la fila. Con otra actividad (o sin
--                           actividad) el campo usa etiqueta_columna, o su nombre de siempre. Vacío = sin reglas.
-- Solo agrega la columna. Se puede ejecutar más de una vez.

SET @col_etq_act = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Config_Servicios' AND COLUMN_NAME = 'etiqueta_por_actividad'
);
SET @sql_etq_act = IF(@col_etq_act = 0,
  'ALTER TABLE `Config_Servicios` ADD COLUMN `etiqueta_por_actividad` TEXT NULL AFTER `etiqueta_columna`',
  'SELECT 1'
);
PREPARE stmt_ea FROM @sql_etq_act;
EXECUTE stmt_ea;
DEALLOCATE PREPARE stmt_ea;

-- Verificación
SELECT COLUMN_NAME, DATA_TYPE FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Config_Servicios' AND COLUMN_NAME = 'etiqueta_por_actividad';
