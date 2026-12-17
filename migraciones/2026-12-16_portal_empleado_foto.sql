-- ============================================================================
-- Portal del Empleado (/empleado): columna foto_url en Auth_Empleados
-- Permite guardar foto de perfil a colaboradores que no tienen fila en
-- Maestro_firma_corporativa. Quienes sí están en Maestro_firma_corporativa
-- comparten automáticamente la misma foto con el ERP.
-- Idempotente: puede ejecutarse múltiples veces sin error.
-- ============================================================================

SET @col_exists := (
  SELECT COUNT(*)
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'Auth_Empleados'
    AND COLUMN_NAME = 'foto_url'
);

SET @sql_add_col := IF(
  @col_exists = 0,
  'ALTER TABLE Auth_Empleados ADD COLUMN foto_url VARCHAR(500) NULL',
  'SELECT ''Auth_Empleados.foto_url ya existe'' AS estado'
);

PREPARE stmt FROM @sql_add_col;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
