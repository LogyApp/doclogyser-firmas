-- Informe de averías: el aviso final por correo (Calidad, auxiliar, coordinador…) ya no sale al enviar el informe,
-- sino cuando todas las autorizaciones de descuento están firmadas o generadas con soporte por correo electrónico.
-- fecha_aviso guarda cuándo salió ese aviso (NULL = pendiente). Se puede ejecutar más de una vez.

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Dynamic_Averias' AND COLUMN_NAME = 'fecha_aviso');
SET @sql := IF(@existe = 0,
  'ALTER TABLE Dynamic_Averias ADD COLUMN fecha_aviso DATETIME NULL COMMENT ''Cuándo se envió el aviso final (con PDF del informe y de las autorizaciones resueltas)'' AFTER url_doc',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- Los informes de prueba AV-000001 y AV-000002 ya enviaron su aviso con el flujo anterior
UPDATE Dynamic_Averias SET fecha_aviso = fecha_registro
 WHERE estado = 'Registrado' AND fecha_aviso IS NULL AND consecutivo IN (1, 2);
