-- SST › Inspecciones (4.ª parte, mismo día): enlace para que el coordinador firme desde el celular, como en ATS.
--   · Dynamic_Inspecciones_SST.token_firma_coordinador: UUID aleatorio del enlace público
--     /inspeccionessst/firmar?token=... (se copia o se envía por WhatsApp desde el detalle). Se crea cuando la
--     inspección queda con la firma del coordinador pendiente y se borra cuando firma: el enlace deja de servir.
-- Solo agrega una columna y su índice. Se puede ejecutar más de una vez.

SET @c1 = (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Dynamic_Inspecciones_SST' AND COLUMN_NAME = 'token_firma_coordinador');
SET @s1 = IF(@c1 = 0, 'ALTER TABLE Dynamic_Inspecciones_SST ADD COLUMN token_firma_coordinador varchar(36) DEFAULT NULL COMMENT ''Enlace público de firma del coordinador (UUID); NULL cuando ya firmó'' AFTER fecha_firma_coordinador', 'SELECT 1');
PREPARE e1 FROM @s1; EXECUTE e1; DEALLOCATE PREPARE e1;

SET @c2 = (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Dynamic_Inspecciones_SST' AND INDEX_NAME = 'uk_insp_token_firma');
SET @s2 = IF(@c2 = 0, 'ALTER TABLE Dynamic_Inspecciones_SST ADD UNIQUE INDEX uk_insp_token_firma (token_firma_coordinador)', 'SELECT 1');
PREPARE e2 FROM @s2; EXECUTE e2; DEALLOCATE PREPARE e2;

-- Verificación
SELECT COLUMN_NAME, COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS
 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Dynamic_Inspecciones_SST' AND COLUMN_NAME = 'token_firma_coordinador';
SELECT INDEX_NAME, NON_UNIQUE FROM INFORMATION_SCHEMA.STATISTICS
 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Dynamic_Inspecciones_SST' AND INDEX_NAME = 'uk_insp_token_firma';
