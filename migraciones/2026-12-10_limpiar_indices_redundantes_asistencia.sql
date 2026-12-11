-- Migración: Eliminar 3 índices redundantes en Dynamic_Asistencia
-- Fecha: 2026-12-10
-- Motivo:
--   1. idx_asistencia_cedula (Cédula) es prefijo redundante de idx_asistencia_cedula_dia (Cédula, Día)
--   2. idx_asistencia_operacion_dia (Operación, Día) es prefijo redundante de idx_asistencia_op_dia_nov (Operación, Día, Novedad)
--   3. idx_asistencia_quincena_operacion (Quincena, Operación) es prefijo redundante de idx_asistencia_quincena_op_dia (Quincena, Operación, Día)
-- Nota: Las FKs fk_asistencia_trabajador (Cédula) y fk_asistenciaop_operacion (Operación) quedan cubiertas
-- por los índices compuestos mencionados. Script idempotente (puede ejecutarse más de una vez).

DROP PROCEDURE IF EXISTS sp_drop_index_if_exists_asistencia;
DELIMITER $$
CREATE PROCEDURE sp_drop_index_if_exists_asistencia(IN p_index VARCHAR(128))
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'Dynamic_Asistencia'
      AND INDEX_NAME = p_index
  ) THEN
    SET @sql = CONCAT('ALTER TABLE Dynamic_Asistencia DROP INDEX `', p_index, '`');
    PREPARE stmt FROM @sql;
    EXECUTE stmt;
    DEALLOCATE PREPARE stmt;
  END IF;
END$$
DELIMITER ;

CALL sp_drop_index_if_exists_asistencia('idx_asistencia_cedula');
CALL sp_drop_index_if_exists_asistencia('idx_asistencia_operacion_dia');
CALL sp_drop_index_if_exists_asistencia('idx_asistencia_quincena_operacion');

DROP PROCEDURE IF EXISTS sp_drop_index_if_exists_asistencia;
