-- ════════════════════════════════════════════════════════════════════════════
-- Logyser Educativo: Fecha de programación de cursos (máximo 15 días)
-- Fecha: 2026-12-01
-- Idempotente: se puede ejecutar más de una vez.
-- ════════════════════════════════════════════════════════════════════════════

-- 1. Agregar columna fecha_programacion en Edu_Cursos si no existe
SET @col_exists := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = DATABASE()
     AND TABLE_NAME = 'Edu_Cursos'
     AND COLUMN_NAME = 'fecha_programacion'
);
SET @sql_add_col := IF(
  @col_exists = 0,
  'ALTER TABLE Edu_Cursos ADD COLUMN fecha_programacion DATE NULL AFTER vigencia_dias',
  'SELECT 1'
);
PREPARE stmt FROM @sql_add_col;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 2. Parámetro configurable en Config_Parametros (con Descripcion obligatoria)
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'talenthub', 'LogyserEducativo', 'Dias maximos programacion', 'Numero',
       '15',
       'Número máximo de días a futuro permitidos al programar la fecha de inicio de un curso en Logyser Educativo. Por defecto 15 días.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
   WHERE Modulo = 'talenthub' AND Seccion = 'LogyserEducativo' AND Concepto = 'Dias maximos programacion'
);
