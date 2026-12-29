-- ============================================================================
-- CloudDocs › RenovacionDocs (Cobertura y Renovación)
-- 1. Excluir MF (Manual de Funciones) de los obligatorios en Cobertura mientras
--    se publican los manuales de todos los cargos.
-- 2. Restringir SEOP (Normas de Seguridad en la Operación) solo a cargos cuyo
--    Grupo Nomina = 'Operativo' en Config_Cargo_Laboral.
-- Idempotente: puede ejecutarse más de una vez sin duplicar filas.
-- ============================================================================

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT
  'CloudDocs',
  'RenovacionDocs',
  'Documentos de Selección que no cuentan en cobertura',
  'General',
  'MF',
  'Prefijos de documentos de Selección (ej. MF, SEOP, POLI) separados por coma que no se exigen como obligatorios en la cobertura de documentación. Vacío: se exigen todos los aplicables.'
FROM DUAL
WHERE NOT EXISTS (
  SELECT 1
  FROM Config_Parametros
  WHERE Modulo = 'CloudDocs'
    AND Seccion = 'RenovacionDocs'
    AND Concepto = 'Documentos de Selección que no cuentan en cobertura'
);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT
  'CloudDocs',
  'RenovacionDocs',
  'Documentos de Selección solo para cargos operativos',
  'General',
  'SEOP',
  'Prefijos de documentos de Selección (ej. SEOP) separados por coma que solo se exigen a trabajadores cuyo cargo tiene Grupo Nomina = Operativo en Config_Cargo_Laboral. Vacío: aplican a todos los cargos.'
FROM DUAL
WHERE NOT EXISTS (
  SELECT 1
  FROM Config_Parametros
  WHERE Modulo = 'CloudDocs'
    AND Seccion = 'RenovacionDocs'
    AND Concepto = 'Documentos de Selección solo para cargos operativos'
);
