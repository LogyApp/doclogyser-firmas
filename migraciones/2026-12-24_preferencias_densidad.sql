-- Densidad de las tablas por usuario (Mi perfil › Apariencia): 'comoda' (la de siempre) o 'compacta'.
-- Se puede ejecutar más de una vez.
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_Preferencias_UI' AND COLUMN_NAME = 'Densidad');
SET @sql := IF(@existe = 0,
  'ALTER TABLE Maestro_Preferencias_UI ADD COLUMN Densidad VARCHAR(10) NOT NULL DEFAULT ''comoda'' AFTER ColorAcento',
  'SELECT ''Maestro_Preferencias_UI.Densidad ya existe''');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
