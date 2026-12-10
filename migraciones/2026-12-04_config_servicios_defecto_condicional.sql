-- Facturación / Ajustes Servicios: valor por defecto de un campo del servicio según la Actividad
-- del servicio o la Categoría del recibo (reemplaza fórmulas de AppSheet de Pepsico B/quilla como
--   Actividad = IF([IdRecibo].[Categoria]="MAQUILA / PEPSICO / 204",26,"")
--   Unidad    = IF(OR([Actividad]=26,...),"UNIDAD",IF(OR([Actividad]=27,[Actividad]=28),"ESTIBA",""))
--   Duración  = IF([Actividad]=26,"1 Hora","")
--   Destino   = IF([Actividad]=26,ANY(SELECT(Productos Maquila[Producto],[Código]=[_THISROW].[Manifiesto])),"")).
--   defecto_condicional  JSON {"segun":"Actividad"|"Categoria","reglas":[{"valores":["26"],"defecto":"1 Hora"},
--                        {"valores":["26"],"productoMaquila":true}]}
--                        valores: IDs de Config_Actividad o de Config_Categoria_Serv de la operación de la fila.
--                        productoMaquila: el valor es el Producto de Maestro_Productos_Maquila cuyo Código es el
--                        Manifiesto escrito. Sin regla para el dato, el campo usa valor_defecto. Vacío = sin reglas.
-- Solo agrega la columna. Se puede ejecutar más de una vez.

SET @col_def_cond = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Config_Servicios' AND COLUMN_NAME = 'defecto_condicional'
);
SET @sql_def_cond = IF(@col_def_cond = 0,
  'ALTER TABLE `Config_Servicios` ADD COLUMN `defecto_condicional` TEXT NULL AFTER `valor_defecto`',
  'SELECT 1'
);
PREPARE stmt_dc FROM @sql_def_cond;
EXECUTE stmt_dc;
DEALLOCATE PREPARE stmt_dc;

-- Verificación
SELECT COLUMN_NAME, DATA_TYPE FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Config_Servicios' AND COLUMN_NAME = 'defecto_condicional';
