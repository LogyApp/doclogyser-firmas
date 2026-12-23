-- 1. Maestro_docTrabajador.id: de char(50) a varchar(50). Guarda solo el largo real del id
--    (la mayoría mide 36), lo que aligera la llave y los 6 índices que la copian.
--    Los valores no cambian. Se puede ejecutar más de una vez.
ALTER TABLE Maestro_docTrabajador
  MODIFY COLUMN id VARCHAR(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL;

-- 2. Maestro_Vinculación: se borran dos índices que repiten el de Identificación
--    (idx_mv_ident_fecha_desc_trab se queda y sostiene la llave foránea a Maestro_Segmentación).
--    No se pierden datos; si hiciera falta se vuelven a crear con:
--    CREATE INDEX idx_mv_ident_estado_ingreso ON `Maestro_Vinculación` (`Identificación`, `Estado`, `Fecha de Ingreso`, `Fecha Actualización`);
--    CREATE INDEX idx_mv_identificacion_regional_fecha ON `Maestro_Vinculación` (`Identificación`, `Regional`, `Fecha de Ingreso`);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_Vinculación' AND INDEX_NAME = 'idx_mv_ident_estado_ingreso');
SET @sql := IF(@existe > 0, 'DROP INDEX idx_mv_ident_estado_ingreso ON `Maestro_Vinculación`', 'SELECT ''ya no existe''');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_Vinculación' AND INDEX_NAME = 'idx_mv_identificacion_regional_fecha');
SET @sql := IF(@existe > 0, 'DROP INDEX idx_mv_identificacion_regional_fecha ON `Maestro_Vinculación`', 'SELECT ''ya no existe''');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
