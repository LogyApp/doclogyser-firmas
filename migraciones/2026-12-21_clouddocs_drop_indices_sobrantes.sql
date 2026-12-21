-- Cloud Docs: eliminación de 5 índices que sobran (2026-12-21). Aprobado por William.
-- No se pierden datos, solo los índices. Ahorra unos 35 MB en Maestro_docTrabajador y alivia
-- cada inserción o actualización de documentos.
--   Maestro_docTrabajador.idx_mdt_estado            (Estado): solo 2 valores al 50 %, MySQL no lo usa.
--   Maestro_docTrabajador.idx_mdt_estado_solicitud  (Estado_Solicitud): las consultas siempre filtran
--                                                   Solicitud = 'SI', cubierto por idx_solicitud_visualizar.
--   Maestro_docEmpresa.idx_mde_estado_solicitud     (Estado_Solicitud): mismo caso.
--   Maestro_docEmpresa.idx_mde_regional_operacion   (Regional, Operación): cubierto por idx_mde_reg_op_fecha.
--   Maestro_docEmpresa.idx_mde_tipodocumento        (TipoDocumento): cubierto por idx_mde_tipo_fecharegistro.
-- Se puede ejecutar más de una vez (si el índice ya no existe, no hace nada).
--
-- Respaldo: para volver a crear un índice, ejecutar la línea que corresponda:
--   ALTER TABLE `Maestro_docTrabajador` ADD INDEX `idx_mdt_estado` (`Estado`);
--   ALTER TABLE `Maestro_docTrabajador` ADD INDEX `idx_mdt_estado_solicitud` (`Estado_Solicitud`);
--   ALTER TABLE `Maestro_docEmpresa` ADD INDEX `idx_mde_estado_solicitud` (`Estado_Solicitud`);
--   ALTER TABLE `Maestro_docEmpresa` ADD INDEX `idx_mde_regional_operacion` (`Regional`, `Operación`);
--   ALTER TABLE `Maestro_docEmpresa` ADD INDEX `idx_mde_tipodocumento` (`TipoDocumento`);

-- Bloque 1
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_docTrabajador' AND INDEX_NAME = 'idx_mdt_estado');
SET @sql := IF(@existe > 0, 'ALTER TABLE `Maestro_docTrabajador` DROP INDEX `idx_mdt_estado`', 'SELECT ''idx_mdt_estado no existe o ya fue eliminado''');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Bloque 2
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_docTrabajador' AND INDEX_NAME = 'idx_mdt_estado_solicitud');
SET @sql := IF(@existe > 0, 'ALTER TABLE `Maestro_docTrabajador` DROP INDEX `idx_mdt_estado_solicitud`', 'SELECT ''idx_mdt_estado_solicitud no existe o ya fue eliminado''');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Bloque 3
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_docEmpresa' AND INDEX_NAME = 'idx_mde_estado_solicitud');
SET @sql := IF(@existe > 0, 'ALTER TABLE `Maestro_docEmpresa` DROP INDEX `idx_mde_estado_solicitud`', 'SELECT ''idx_mde_estado_solicitud no existe o ya fue eliminado''');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Bloque 4
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_docEmpresa' AND INDEX_NAME = 'idx_mde_regional_operacion');
SET @sql := IF(@existe > 0, 'ALTER TABLE `Maestro_docEmpresa` DROP INDEX `idx_mde_regional_operacion`', 'SELECT ''idx_mde_regional_operacion no existe o ya fue eliminado''');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Bloque 5
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_docEmpresa' AND INDEX_NAME = 'idx_mde_tipodocumento');
SET @sql := IF(@existe > 0, 'ALTER TABLE `Maestro_docEmpresa` DROP INDEX `idx_mde_tipodocumento`', 'SELECT ''idx_mde_tipodocumento no existe o ya fue eliminado''');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
