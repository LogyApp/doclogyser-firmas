-- Caja Chica: Documentos de Reintegro (Formato 1, Formato 2 y Planilla Refrigerios/Transportes),
-- registro en Config_Doc_Trabajador (área CONTABILIDAD, nivel empresa = General),
-- plantillas en Maestro_Plantillas y parámetros de notificación en Config_Parametros.
-- Fecha: 2026-12-23
-- Se puede ejecutar más de una vez (idempotente).

-- ── 1. Columnas en Dynamic_gastos_reintegro ───────────────────────────────────
SET @c1 := (SELECT COUNT(*) FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Dynamic_gastos_reintegro' AND COLUMN_NAME = 'consecutivo');
SET @sql := IF(@c1 = 0,
  'ALTER TABLE Dynamic_gastos_reintegro ADD COLUMN consecutivo INT NULL DEFAULT NULL AFTER idreintegro',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @c2 := (SELECT COUNT(*) FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Dynamic_gastos_reintegro' AND COLUMN_NAME = 'url_formato_reintegro');
SET @sql := IF(@c2 = 0,
  'ALTER TABLE Dynamic_gastos_reintegro ADD COLUMN url_formato_reintegro VARCHAR(500) NULL DEFAULT NULL AFTER usuarioaprueba',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @c3 := (SELECT COUNT(*) FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Dynamic_gastos_reintegro' AND COLUMN_NAME = 'url_planilla_transporte');
SET @sql := IF(@c3 = 0,
  'ALTER TABLE Dynamic_gastos_reintegro ADD COLUMN url_planilla_transporte VARCHAR(500) NULL DEFAULT NULL AFTER url_formato_reintegro',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- ── 2. Config_Doc_Trabajador (área 4 = CONTABILIDAD, nivel empresa = General) ─
INSERT INTO Config_Doc_Trabajador (Prefijo, Documento, Clasificacion, Permisos, fecha_creacion, usuario, tipo_doc, area, duplicados)
SELECT x.pref, x.doc, '4. Contabilidad', 'Todos', NOW(), 'sistema', 'General', 4, 'SI'
FROM (
  SELECT 'REINCAJ' AS pref, 'Reintegro Caja Operativa' AS doc
  UNION ALL
  SELECT 'PLANRT', 'Planilla Control de Refrigerios y Transportes'
) x
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Doc_Trabajador c WHERE c.Prefijo = x.pref
);

-- ── 3. Maestro_Plantillas (Formato 1, Formato 2 y Planilla) ───────────────────
SET @id_reincaj := (SELECT Id FROM Config_Doc_Trabajador WHERE Prefijo = 'REINCAJ' LIMIT 1);
SET @id_planrt  := (SELECT Id FROM Config_Doc_Trabajador WHERE Prefijo = 'PLANRT' LIMIT 1);

INSERT INTO Maestro_Plantillas
  (nombre_proceso, id_config_doc, observaciones, codigo_formato, version_formato, fecha_version,
   clasificacion, proceso, tabla_datos, id_campo_fk, bucket_carpeta, requiere_firma_trabajador, activo, version, contenido_html)
SELECT x.np, x.icd, x.obs, 'CM01', '01', '2026-12-23', 'Contabilidad', 'Caja Operativa',
       'Dynamic_gastos_reintegro', 'idreintegro', 'contabilidad/caja-operativa', 0, 1, 1, ''
FROM (
  SELECT 'reintegro_caja_f1' AS np, @id_reincaj AS icd, 'Formato 1 Reintegro Caja Operativa (cuando incluye gastos de transporte con firma de trabajador)' AS obs
  UNION ALL
  SELECT 'reintegro_caja_f2', @id_reincaj, 'Formato 2 Solicitud de Reintegro Gastos (sin gastos de transporte con firma de trabajador)'
  UNION ALL
  SELECT 'planilla_refrigerios_transportes', @id_planrt, 'Planilla Control de Refrigerios y Transportes con firmas de trabajadores'
) x
WHERE NOT EXISTS (
  SELECT 1 FROM Maestro_Plantillas mp WHERE LOWER(mp.nombre_proceso) = LOWER(x.np)
);

-- ── 4. Config_Parametros (contabilidad / Caja Operativa) ──────────────────────
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT x.m, x.s, x.c, x.co, x.p, x.d FROM (
  SELECT 'contabilidad' m, 'Caja Operativa' s, 'Habilitar notificaciones de correo en Reintegros de Caja' c, 'Booleano' co, '1' p,
         '1: envía correo con los PDFs adjuntos (formato de reintegro y planilla de firmas) y enlace a soportes al cerrar o abrir un nuevo reintegro. 0: desactiva el envío. Vacío: 1.' d
  UNION ALL SELECT 'contabilidad', 'Caja Operativa', 'Notificación reintegro de caja - Para:', 'Lista', 'Contabilidad',
         'Roles de Maestro_Usuarios (o correos) separados por coma que reciben el correo de reintegro de caja como destinatarios principales. Vacío: Contabilidad.'
  UNION ALL SELECT 'contabilidad', 'Caja Operativa', 'Notificación reintegro de caja - Copia:', 'Lista', 'Auxiliar, AuxiliarR, Coordinador, CoordinadorR',
         'Roles de Maestro_Usuarios (o correos) separados por coma en copia del correo de reintegro de caja. Los roles de operación se resuelven según la operación de la caja. Quien cierra el reintegro siempre va en copia.'
) x
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros cp WHERE cp.Modulo = x.m AND cp.Seccion = x.s AND cp.Concepto = x.c
);
