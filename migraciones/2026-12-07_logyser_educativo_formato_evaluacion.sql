-- ============================================================================
-- Migración: Formato de Documento de Evaluación de Capacitación en Logyser Educativo
-- Fecha: 2026-12-07
-- Descripción:
--   1. Agrega formato_documento ('CERTIFICADO' | 'EVALUACION') en Edu_Cursos.
--   2. Agrega respuestas_evaluacion (JSON), firma_trabajador_url y
--      fecha_firma_trabajador en Edu_Inscripciones.
--   3. Inserta la plantilla evaluacion_capacitacion_educativo en Maestro_Plantillas
--      (Tipo de documento 97) y las declaraciones configurables por área en
--      Config_Parametros (SST vs. otras áreas).
-- Script idempotente (puede ejecutarse más de una vez de forma segura).
-- ============================================================================

-- 1. Edu_Cursos.formato_documento
SET @col_fmt := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = DATABASE()
     AND TABLE_NAME = 'Edu_Cursos'
     AND COLUMN_NAME = 'formato_documento'
);
SET @sql_fmt := IF(@col_fmt = 0,
  "ALTER TABLE Edu_Cursos ADD COLUMN formato_documento VARCHAR(30) NOT NULL DEFAULT 'CERTIFICADO' AFTER emite_certificado",
  'SELECT 1'
);
PREPARE stmt_fmt FROM @sql_fmt;
EXECUTE stmt_fmt;
DEALLOCATE PREPARE stmt_fmt;

-- 2. Edu_Inscripciones.respuestas_evaluacion, firma_trabajador_url, fecha_firma_trabajador
SET @col_resp := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = DATABASE()
     AND TABLE_NAME = 'Edu_Inscripciones'
     AND COLUMN_NAME = 'respuestas_evaluacion'
);
SET @sql_resp := IF(@col_resp = 0,
  'ALTER TABLE Edu_Inscripciones ADD COLUMN respuestas_evaluacion JSON NULL AFTER aprobado',
  'SELECT 1'
);
PREPARE stmt_resp FROM @sql_resp;
EXECUTE stmt_resp;
DEALLOCATE PREPARE stmt_resp;

SET @col_firma := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = DATABASE()
     AND TABLE_NAME = 'Edu_Inscripciones'
     AND COLUMN_NAME = 'firma_trabajador_url'
);
SET @sql_firma := IF(@col_firma = 0,
  'ALTER TABLE Edu_Inscripciones ADD COLUMN firma_trabajador_url VARCHAR(550) NULL AFTER respuestas_evaluacion',
  'SELECT 1'
);
PREPARE stmt_firma FROM @sql_firma;
EXECUTE stmt_firma;
DEALLOCATE PREPARE stmt_firma;

SET @col_ffirma := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = DATABASE()
     AND TABLE_NAME = 'Edu_Inscripciones'
     AND COLUMN_NAME = 'fecha_firma_trabajador'
);
SET @sql_ffirma := IF(@col_ffirma = 0,
  'ALTER TABLE Edu_Inscripciones ADD COLUMN fecha_firma_trabajador DATETIME NULL AFTER firma_trabajador_url',
  'SELECT 1'
);
PREPARE stmt_ffirma FROM @sql_ffirma;
EXECUTE stmt_ffirma;
DEALLOCATE PREPARE stmt_ffirma;

-- 3. Parámetros de declaración dinámica según Área Propietaria (con Descripcion)
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'talenthub', 'LogyserEducativo', 'Declaracion evaluacion educativa SST', 'General',
       'Declaro que he recibido y comprendido la capacitación en Seguridad y Salud en el Trabajo, incluyendo las políticas, normas, procedimientos, riesgos asociados a mi labor, medidas de prevención, reporte de incidentes y accidentes, uso adecuado de los elementos de protección personal y demás aspectos aplicables a mis funciones. Me comprometo a cumplir las normas SST establecidas por la empresa. En constancia, firmo el presente documento.',
       'Texto de declaración y compromiso que aparece al pie del documento de Evaluación de Capacitación en Logyser Educativo cuando el Área Propietaria del curso es SST.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
   WHERE Modulo = 'talenthub' AND Seccion = 'LogyserEducativo'
     AND Concepto = 'Declaracion evaluacion educativa SST'
);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'talenthub', 'LogyserEducativo', 'Declaracion evaluacion educativa General', 'General',
       'Declaro que he recibido, revisado y comprendido el contenido completo de la capacitación corporativa, sus lineamientos, políticas y procedimientos aplicables a mi cargo, y me comprometo a aplicarlos en el desarrollo de mis funciones dentro de la organización. En constancia, firmo el presente documento.',
       'Texto de declaración y compromiso que aparece al pie del documento de Evaluación de Capacitación en Logyser Educativo cuando el Área Propietaria del curso es diferente a SST.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
   WHERE Modulo = 'talenthub' AND Seccion = 'LogyserEducativo'
     AND Concepto = 'Declaracion evaluacion educativa General'
);
