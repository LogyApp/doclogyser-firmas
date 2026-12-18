-- Contabilidad › Informe de averías: factura del cliente (opcional) y evidencias en PDF además de fotos.
-- Ya ejecutada el 2026-12-18. Se puede ejecutar más de una vez.

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Dynamic_Averias' AND COLUMN_NAME = 'url_factura');
SET @sql := IF(@existe = 0,
  'ALTER TABLE Dynamic_Averias ADD COLUMN url_factura VARCHAR(500) NULL COMMENT ''Factura del cliente (PDF o imagen), opcional'' AFTER comentarios_fotos, ADD COLUMN nombre_factura VARCHAR(255) NULL AFTER url_factura',
  'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Dynamic_Averias_Evidencias' AND COLUMN_NAME = 'tipo');
SET @sql := IF(@existe = 0,
  'ALTER TABLE Dynamic_Averias_Evidencias ADD COLUMN tipo VARCHAR(100) NULL COMMENT ''Tipo de archivo (image/jpeg, application/pdf...)'' AFTER url, ADD COLUMN nombre VARCHAR(255) NULL COMMENT ''Nombre original del archivo'' AFTER tipo',
  'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'contabilidad', 'Informe de Averías', 'Tamaño máximo de archivo en informe de averías (MB)', 'Número', '15',
       'Tamaño máximo en MB de cada evidencia (foto o PDF) y de la factura del cliente. Las fotos se reducen antes de subirlas. Vacío o 0: 15.'
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT id FROM Config_Parametros WHERE Modulo = 'contabilidad' AND Seccion = 'Informe de Averías' AND Concepto = 'Tamaño máximo de archivo en informe de averías (MB)') ya);
