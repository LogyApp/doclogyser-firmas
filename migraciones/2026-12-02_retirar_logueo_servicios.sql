-- Fase 2 de la Auditoría de cambios: retirar la bitácora vieja de Facturación (Dynamic_Logueo_Servicios, ~976 MB).
-- Desde la fase 1 los cambios de recibos y servicios quedan en Auditoria_Cambios (src/services/auditoria.js).
--
-- EJECUTAR SOLO DESPUÉS de que el código de la fase 2 esté en producción (auditoría de transferencias,
-- bloqueo masivo y firma del cliente), y con la confirmación de William.
--
-- Se conserva: las filas "Modificado" de los últimos 4 meses, en Dynamic_Logueo_Servicios_Hist.
-- Se pierde:   las filas "Nuevo" (la creación ya queda en las tablas de recibos y servicios) y las
--              "Modificado" de hace más de 4 meses; las vistas Logueo_Servicios y Auditoria_Servicios (AppSheet).
-- Respaldo de triggers y vistas: migraciones/respaldos/2026-12-02_respaldo_logueo_servicios.sql
-- Se puede ejecutar más de una vez.

-- ── 1. Copia de los últimos 4 meses ("Modificado") ──────────────────────────
CREATE TABLE IF NOT EXISTS Dynamic_Logueo_Servicios_Hist LIKE Dynamic_Logueo_Servicios;

-- Fecha_Registro está en hora de Colombia (NOW() del servidor está en UTC)
INSERT IGNORE INTO Dynamic_Logueo_Servicios_Hist
SELECT * FROM Dynamic_Logueo_Servicios
WHERE Estado = 'Modificado'
  AND Fecha_Registro >= DATE_SUB(DATE_SUB(NOW(), INTERVAL 5 HOUR), INTERVAL 4 MONTH);

-- Verificación: las dos cifras deben coincidir antes de seguir
SELECT
  (SELECT COUNT(*) FROM Dynamic_Logueo_Servicios WHERE Estado = 'Modificado'
     AND Fecha_Registro >= DATE_SUB(DATE_SUB(NOW(), INTERVAL 5 HOUR), INTERVAL 4 MONTH)) AS origen,
  (SELECT COUNT(*) FROM Dynamic_Logueo_Servicios_Hist) AS copia;

-- ── 2. Dejar de escribir en la bitácora vieja ───────────────────────────────
DROP TRIGGER IF EXISTS logueo_recibos_insert;
DROP TRIGGER IF EXISTS logueo_recibos_update;
DROP TRIGGER IF EXISTS logueo_servicios_insert;
DROP TRIGGER IF EXISTS logueo_servicios_update;

-- ── 3. Vistas de AppSheet que leían la tabla ────────────────────────────────
DROP VIEW IF EXISTS Logueo_Servicios;
DROP VIEW IF EXISTS Auditoria_Servicios;

-- ── 4. Borrar la tabla vieja (libera ~976 MB) ───────────────────────────────
DROP TABLE IF EXISTS Dynamic_Logueo_Servicios;

-- Verificación final (las cuatro cifras deben ser 0, y la copia debe tener filas)
SELECT
  (SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE()
     AND TRIGGER_NAME IN ('logueo_recibos_insert','logueo_recibos_update','logueo_servicios_insert','logueo_servicios_update')) AS triggers_quedan,
  (SELECT COUNT(*) FROM information_schema.VIEWS WHERE TABLE_SCHEMA = DATABASE()
     AND TABLE_NAME IN ('Logueo_Servicios','Auditoria_Servicios')) AS vistas_quedan,
  (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
     AND TABLE_NAME = 'Dynamic_Logueo_Servicios') AS tabla_queda,
  (SELECT COUNT(*) FROM Dynamic_Logueo_Servicios_Hist) AS filas_conservadas;
