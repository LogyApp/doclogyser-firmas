-- Cloud Docs › Renovación de documentos: quién puede eliminar una renovación (2026-12-21).
-- Se puede ejecutar más de una vez.
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'RenovacionDocs', 'Roles que pueden eliminar renovaciones', 'Rol', 'Sistema',
       'Roles que ven el botón Eliminar renovación. Al eliminar, los documentos pendientes salen del portal del trabajador, los ya firmados se conservan en su carpeta y el seguimiento queda en Auditoría. Vacío: nadie puede eliminar; sin fila: solo Sistema.'
FROM DUAL
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
  WHERE Modulo = 'CloudDocs' AND Seccion = 'RenovacionDocs' AND Concepto = 'Roles que pueden eliminar renovaciones'
);
