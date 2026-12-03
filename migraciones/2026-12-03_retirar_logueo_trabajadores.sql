-- Fase 4 de la Auditoría de cambios: retirar la bitácora vieja de trabajadores (Dynamic_Logueo_Trabajadores, ~40 MB).
-- Desde las fases 3 y 4 los cambios de Maestro_Segmentación, Maestro_Vinculación y Maestro_Examenes quedan en
-- Auditoria_Cambios (módulo talenthub), con quién lo hizo de verdad y el valor anterior.
--
-- EJECUTAR SOLO DESPUÉS de que el código de la fase 4 esté en producción (retiros, traslados, portales y la
-- lista de tablas de integridad.js / talenthub.js ya sin Dynamic_Logueo_Trabajadores), y con la confirmación de William.
--
-- Se conserva: las filas "Modificado" de los últimos 4 meses, en Dynamic_Logueo_Trabajadores_Hist.
-- Se pierde:   las filas "Nuevo" (la creación ya queda en las tablas de trabajadores) y las "Modificado" de hace
--              más de 4 meses.
-- Respaldo de los triggers: migraciones/respaldos/2026-12-03_respaldo_logueo_trabajadores.sql
-- Se puede ejecutar más de una vez.

-- ── 1. Copia de los últimos 4 meses ("Modificado") ──────────────────────────
CREATE TABLE IF NOT EXISTS Dynamic_Logueo_Trabajadores_Hist LIKE Dynamic_Logueo_Trabajadores;

-- Fecha_Registro está en hora de Colombia (NOW() del servidor está en UTC)
INSERT IGNORE INTO Dynamic_Logueo_Trabajadores_Hist
SELECT * FROM Dynamic_Logueo_Trabajadores
WHERE Estado = 'Modificado'
  AND Fecha_Registro >= DATE_SUB(DATE_SUB(NOW(), INTERVAL 5 HOUR), INTERVAL 4 MONTH);

-- ── 2. Dejar de escribir en la bitácora vieja ───────────────────────────────
DROP TRIGGER IF EXISTS trg_seg_insert;
DROP TRIGGER IF EXISTS trg_seg_update;
DROP TRIGGER IF EXISTS trg_exam_insert;
DROP TRIGGER IF EXISTS trg_exam_update;
DROP TRIGGER IF EXISTS trg_vinc_insert;
DROP TRIGGER IF EXISTS trg_vinc_update;

-- Verificación antes de borrar: debe dar 0 (ninguna fila de los últimos 4 meses sin copiar)
SELECT COUNT(*) AS faltan_en_copia
FROM Dynamic_Logueo_Trabajadores o
WHERE o.Estado = 'Modificado'
  AND o.Fecha_Registro >= DATE_SUB(DATE_SUB(NOW(), INTERVAL 5 HOUR), INTERVAL 4 MONTH)
  AND NOT EXISTS (SELECT 1 FROM Dynamic_Logueo_Trabajadores_Hist h WHERE h.IdLogueo = o.IdLogueo);

-- ── 3. Borrar la tabla vieja ────────────────────────────────────────────────
DROP TABLE IF EXISTS Dynamic_Logueo_Trabajadores;

-- Verificación final (las dos primeras cifras deben ser 0)
SELECT
  (SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE()
     AND TRIGGER_NAME IN ('trg_seg_insert','trg_seg_update','trg_exam_insert','trg_exam_update','trg_vinc_insert','trg_vinc_update')) AS triggers_quedan,
  (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
     AND TABLE_NAME = 'Dynamic_Logueo_Trabajadores') AS tabla_queda,
  (SELECT COUNT(*) FROM Dynamic_Logueo_Trabajadores_Hist) AS filas_conservadas;
