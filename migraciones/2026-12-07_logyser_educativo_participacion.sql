-- ============================================================================
-- Migración: Integración Logyser Educativo -> Registro de Participación (SST y TalentHub)
-- Fecha: 2026-12-07
-- Descripción:
--   1. Agrega columna edu_curso_id en Dynamic_formato_asistencia para vincular
--      los registros de participación generados desde cursos de Logyser Educativo.
--   2. Agrega columna generar_registro_participacion en Edu_Cursos.
--   3. Inserta en Config_Parametros (talenthub / LogyserEducativo) las plantillas
--      de tema/objetivo y los roles autorizados para gestionar en cada operación
--      los borradores generados desde Logyser Educativo.
-- Script idempotente (puede ejecutarse más de una vez de forma segura).
-- ============================================================================

-- 1. Columna edu_curso_id en Dynamic_formato_asistencia
SET @col_dfa := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = DATABASE()
     AND TABLE_NAME = 'Dynamic_formato_asistencia'
     AND COLUMN_NAME = 'edu_curso_id'
);
SET @sql_dfa := IF(@col_dfa = 0,
  'ALTER TABLE Dynamic_formato_asistencia ADD COLUMN edu_curso_id INT NULL AFTER es_borrador, ADD INDEX idx_dfa_edu_curso_id (edu_curso_id)',
  'SELECT 1'
);
PREPARE stmt_dfa FROM @sql_dfa;
EXECUTE stmt_dfa;
DEALLOCATE PREPARE stmt_dfa;

-- 2. Columna generar_registro_participacion en Edu_Cursos
SET @col_edu := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = DATABASE()
     AND TABLE_NAME = 'Edu_Cursos'
     AND COLUMN_NAME = 'generar_registro_participacion'
);
SET @sql_edu := IF(@col_edu = 0,
  'ALTER TABLE Edu_Cursos ADD COLUMN generar_registro_participacion TINYINT(1) NOT NULL DEFAULT 0 AFTER fecha_programacion',
  'SELECT 1'
);
PREPARE stmt_edu FROM @sql_edu;
EXECUTE stmt_edu;
DEALLOCATE PREPARE stmt_edu;

-- 3. Parámetros en Config_Parametros (todos con Descripcion)
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'talenthub', 'LogyserEducativo', 'Plantilla tema registro participacion educativo', 'General',
       'Socialización capacitación virtual: {titulo}',
       'Plantilla del campo Tema al generar registros de participación desde Logyser Educativo. Usa {titulo} para insertar el nombre del curso. Si se deja vacía, usa el título del curso.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
   WHERE Modulo = 'talenthub' AND Seccion = 'LogyserEducativo'
     AND Concepto = 'Plantilla tema registro participacion educativo'
);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'talenthub', 'LogyserEducativo', 'Plantilla objetivo registro participacion educativo', 'General',
       'Informar y retroalimentar a los colaboradores asignados sobre la habilitación de la capacitación "{titulo}" en el Portal del Empleado (digital.logyser.com/empleado, pestaña Capacitaciones), indicando los pasos de ingreso para su realización oportuna.',
       'Texto por defecto del campo Objetivo en los registros de participación creados desde Logyser Educativo. Admite {titulo} y {url}. Si queda vacía, usa el texto estándar del sistema.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
   WHERE Modulo = 'talenthub' AND Seccion = 'LogyserEducativo'
     AND Concepto = 'Plantilla objetivo registro participacion educativo'
);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'talenthub', 'LogyserEducativo', 'Roles gestionan registros educativos en SST', 'General',
       'AdmSst, AnaSst, AuxSst, Calidad, LiderSst, Sistema',
       'Roles que pueden editar, enviar enlaces de firma y generar el PDF de los registros de participación en SST generados desde Logyser Educativo dentro de sus operaciones asignadas.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
   WHERE Modulo = 'talenthub' AND Seccion = 'LogyserEducativo'
     AND Concepto = 'Roles gestionan registros educativos en SST'
);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'talenthub', 'LogyserEducativo', 'Roles gestionan registros educativos en TalentHub', 'General',
       'Coordinador, CoordinadorR, Auxiliar, AuxiliarR, Contratación, CoorSelección, Directorth, Selección, Selección Centro, Generalista, Calidad, Nomina, Facturación, Contabilidad, Cuentas, Inventario, Juridica, LiderSst, AdmSst, AnaSst, AuxSst, Asistencial, Archivo, subgerente, Sistema',
       'Roles que pueden editar, enviar enlaces de firma y generar el PDF de los registros de participación en TalentHub generados desde Logyser Educativo dentro de sus operaciones asignadas.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
   WHERE Modulo = 'talenthub' AND Seccion = 'LogyserEducativo'
     AND Concepto = 'Roles gestionan registros educativos en TalentHub'
);
