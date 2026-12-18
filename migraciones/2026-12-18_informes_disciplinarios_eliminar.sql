-- Nómina › Informes Disciplinarios: roles que pueden eliminar un informe registrado (por defecto Sistema).
-- Si la fila no existe, el código usa 'Sistema'. Se puede ejecutar más de una vez.
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'nomina', 'Informes Disciplinarios', 'Roles que pueden eliminar informes disciplinarios', 'Rol', 'Sistema',
       'Roles (separados por coma) que ven el botón Eliminar en el detalle de un informe disciplinario registrado. Borra el informe, sus evidencias, su historial, su documento en Cloud Docs y su PDF, y queda en la Auditoría de cambios. Si se deja vacío nadie puede eliminar.'
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                   WHERE Modulo = 'nomina' AND Seccion = 'Informes Disciplinarios' AND Concepto = 'Roles que pueden eliminar informes disciplinarios');
