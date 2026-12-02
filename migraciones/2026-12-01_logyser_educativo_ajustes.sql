-- ════════════════════════════════════════════════════════════════════════════
-- Logyser Educativo: Ajustes (duración en minutos + texto de certificado)
-- Fecha: 2026-12-01
-- Idempotente: se puede ejecutar más de una vez.
-- ════════════════════════════════════════════════════════════════════════════

-- 1. Agregar columna duracion_minutos en Edu_Cursos si no existe
SET @col_exists := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = DATABASE()
     AND TABLE_NAME = 'Edu_Cursos'
     AND COLUMN_NAME = 'duracion_minutos'
);
SET @sql_add_col := IF(
  @col_exists = 0,
  'ALTER TABLE Edu_Cursos ADD COLUMN duracion_minutos INT NOT NULL DEFAULT 60 AFTER duracion_horas',
  'SELECT 1'
);
PREPARE stmt FROM @sql_add_col;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Sincronizar cursos previos que tengan duracion_horas pero aún duracion_minutos en valor por defecto
UPDATE Edu_Cursos
   SET duracion_minutos = GREATEST(1, ROUND(duracion_horas * 60))
 WHERE duracion_horas IS NOT NULL AND duracion_horas > 0 AND duracion_minutos = 60 AND duracion_horas <> 1.00;

-- 2. Actualizar encabezado de certificado en Maestro_Plantillas ("Documento Tipo 97 · Capacitaciones" -> "Capacitaciones")
UPDATE Maestro_Plantillas
   SET contenido_html = REPLACE(contenido_html, 'Documento Tipo 97 · Capacitaciones', 'Capacitaciones')
 WHERE LOWER(nombre_proceso) = 'certificado_capacitacion'
   AND contenido_html LIKE '%Documento Tipo 97 · Capacitaciones%';
