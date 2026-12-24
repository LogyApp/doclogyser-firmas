-- Cobertura de documentación (Cloud Docs › Renovación › Cobertura por operación).
-- 1) Fecha fija de inicio del diseño vigente por documento de Selección. Antes salía de
--    Maestro_Plantillas.ultima_actualizacion, que cambia con cualquier edición de la fila.
--    Ahora el corte es la mayor entre esta fecha y fecha_version (que el editor de Formatos
--    actualiza solo al publicar una versión nueva). Valores = cortes que ya se usaban.
-- 2) Documentos SST que no cuentan en la cobertura: la Prueba de Consumo no es de firma única.
-- Se puede ejecutar más de una vez.

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'RenovacionDocs', x.Concepto, 'General', x.Parametro, x.Descripcion
FROM (
  SELECT 'Fecha inicio del diseño vigente - ACTCON' AS Concepto, '2026-11-10' AS Parametro,
         'Acta de Condiciones: lo firmado antes de esta fecha (AAAA-MM-DD) cuenta como diseño anterior en la cobertura. Una versión nueva publicada en Formatos mueve el corte sola.' AS Descripcion
  UNION ALL SELECT 'Fecha inicio del diseño vigente - CHC', '2026-11-10',
         'Consentimiento de Historia Clínica: lo firmado antes de esta fecha (AAAA-MM-DD) cuenta como diseño anterior en la cobertura. Una versión nueva publicada en Formatos mueve el corte sola.'
  UNION ALL SELECT 'Fecha inicio del diseño vigente - CS', '2026-11-10',
         'Declaración Condiciones de Salud: lo firmado antes de esta fecha (AAAA-MM-DD) cuenta como diseño anterior en la cobertura. Una versión nueva publicada en Formatos mueve el corte sola.'
  UNION ALL SELECT 'Fecha inicio del diseño vigente - SEOP', '2026-11-10',
         'Normas de Seguridad en la Operación: lo firmado antes de esta fecha (AAAA-MM-DD) cuenta como diseño anterior en la cobertura. Una versión nueva publicada en Formatos mueve el corte sola.'
  UNION ALL SELECT 'Fecha inicio del diseño vigente - TD', '2026-11-10',
         'Tratamiento de Datos Personales: lo firmado antes de esta fecha (AAAA-MM-DD) cuenta como diseño anterior en la cobertura. Una versión nueva publicada en Formatos mueve el corte sola.'
  UNION ALL SELECT 'Fecha inicio del diseño vigente - MF', '2026-11-13',
         'Manual de Funciones: lo firmado antes de esta fecha (AAAA-MM-DD) cuenta como diseño anterior en la cobertura. Una versión nueva publicada en Formatos mueve el corte sola.'
  UNION ALL SELECT 'Fecha inicio del diseño vigente - POLI', '2026-12-16',
         'Autorización Prueba de Polígrafo: lo firmado antes de esta fecha (AAAA-MM-DD) cuenta como diseño anterior en la cobertura. Una versión nueva publicada en Formatos mueve el corte sola.'
  UNION ALL SELECT 'Fecha inicio del diseño vigente - ITAL', '2026-11-13',
         'Formatos específicos Italcol: lo firmado antes de esta fecha (AAAA-MM-DD) cuenta como diseño anterior en la cobertura. Una versión nueva publicada en Formatos mueve el corte sola.'
  UNION ALL SELECT 'Documentos SST que no cuentan en cobertura', 'CPC',
         'Claves de documentos SST (CPC, ARO, EVIN, INGE, CSST, PESV) separadas por coma que no se exigen en la cobertura de documentación. CPC = Prueba de Consumo, que no es de firma única. Vacío: se exigen todos.'
) x
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros c
   WHERE c.Modulo = 'CloudDocs' AND c.Seccion = 'RenovacionDocs' AND c.Concepto = x.Concepto
);

SELECT Concepto, Parametro FROM Config_Parametros
 WHERE Modulo = 'CloudDocs' AND Seccion = 'RenovacionDocs' ORDER BY Concepto;
