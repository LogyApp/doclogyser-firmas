-- Cobertura de documentación vigente. Vacío usa la fecha de actualización de cada plantilla.
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'RenovacionDocs', 'Fecha inicio del diseño vigente', 'General', '',
       'Fecha global de corte para cobertura (AAAA-MM-DD). Vacío usa la última actualización de cada plantilla. Se puede sobrescribir por documento con Concepto Fecha inicio del diseño vigente - PREFIJO.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'CloudDocs' AND Seccion = 'RenovacionDocs' AND Concepto = 'Fecha inicio del diseño vigente');
