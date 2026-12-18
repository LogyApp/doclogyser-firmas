-- Informe de averías, fase 3: informe disciplinario automático por cada implicado marcado.
-- Dynamic_Informe_Disciplinario guarda de qué avería viene y, para la fase 4, si quedó anulado al anular la avería.
-- Las filas de Config_Parametros (tipo de falta y forma de conocimiento) ya se crearon en 2026-12-18_informe_averias.sql.
-- Se puede ejecutar más de una vez.

SET @falta := (SELECT COUNT(*) FROM information_schema.COLUMNS
                WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Dynamic_Informe_Disciplinario' AND COLUMN_NAME = 'id_averia');
SET @sql := IF(@falta = 0,
  'ALTER TABLE Dynamic_Informe_Disciplinario
     ADD COLUMN id_averia CHAR(36) NULL COMMENT ''Informe de averías que lo originó (Dynamic_Averias.id_averia)'' AFTER fecha_cierre,
     ADD COLUMN anulado TINYINT(1) NOT NULL DEFAULT 0 COMMENT ''1 = anulado al anular su informe de averías'' AFTER id_averia,
     ADD COLUMN motivo_anulacion VARCHAR(500) NULL AFTER anulado,
     ADD COLUMN anulado_por VARCHAR(50) NULL AFTER motivo_anulacion,
     ADD COLUMN fecha_anulacion DATETIME NULL AFTER anulado_por,
     ADD INDEX idx_informe_disc_averia (id_averia)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
