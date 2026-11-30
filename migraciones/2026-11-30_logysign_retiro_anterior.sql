-- ════════════════════════════════════════════════════════════════════════════
-- LogySign › retiro marcado por Jurídica: guardar cómo estaba la vinculación antes,
-- para deshacer el retiro si se elimina el documento de terminación (TCR, TCRP, TCRPOL).
-- Fecha: 2026-11-30
-- Solo agrega una columna (no borra nada). Se puede ejecutar más de una vez:
-- la columna se agrega solo si no existe.
--
-- En HiSQL basta con el ALTER del final (si la columna ya existe, MySQL responde
-- "Duplicate column name" y no cambia nada).
-- ════════════════════════════════════════════════════════════════════════════

DROP PROCEDURE IF EXISTS tmp_agregar_columna;
DELIMITER //
CREATE PROCEDURE tmp_agregar_columna(IN tabla VARCHAR(64), IN columna VARCHAR(64), IN definicion TEXT)
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tabla AND COLUMN_NAME = columna) THEN
    SET @sql = CONCAT('ALTER TABLE `', tabla, '` ADD COLUMN `', columna, '` ', definicion);
    PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
  END IF;
END //
DELIMITER ;

CALL tmp_agregar_columna('Dynamic_Logysign', 'retiro_anterior', "TEXT NULL COMMENT 'JSON con Estado, Fecha de Retiro, Motivo, Origen e Id Logysign Retiro de la vinculación antes de que Juridica marcara el retiro; se restaura si se elimina el documento' AFTER retiro_aplicado_en");

DROP PROCEDURE IF EXISTS tmp_agregar_columna;

-- Versión para HiSQL (un solo bloque, sin procedimientos):
-- ALTER TABLE Dynamic_Logysign ADD COLUMN retiro_anterior TEXT NULL COMMENT 'JSON con Estado, Fecha de Retiro, Motivo, Origen e Id Logysign Retiro de la vinculación antes de que Juridica marcara el retiro; se restaura si se elimina el documento' AFTER retiro_aplicado_en;
