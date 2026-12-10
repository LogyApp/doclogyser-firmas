-- Auditoría de cambios, fase 6 (operación): retención mensual y alerta cuando falla un registro.
-- Código: src/services/auditoriaOperacion.js (programado en app.js, día 1 de cada mes a las 03:00 hora de Colombia).
-- Se puede ejecutar más de una vez. Si estas filas no existen, el código usa los mismos valores por defecto.
--
-- Antes de la primera retención (no habrá nada que archivar hasta diciembre de 2027) hay que crear el bucket
-- PRIVADO de archivo, por ejemplo desde Cloud Shell:
--   gcloud storage buckets create gs://logyser-auditoria-archivo --location=us-east1 \
--     --uniform-bucket-level-access --public-access-prevention
-- Si el bucket no existe, la retención no archiva ni borra nada y envía una alerta.

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT x.m, x.s, x.c, x.co, x.p, x.d FROM (
  SELECT 'configuracion' m, 'Auditoria' s, 'Meses de auditoría en línea' c, 'Número' co, '12' p,
         'Meses que se conservan en la tabla Auditoria_Cambios. Lo más antiguo se archiva en Cloud Storage el día 1 de cada mes y se borra de la tabla. Mínimo 3. Vacío: 12.' d
  UNION ALL SELECT 'configuracion', 'Auditoria', 'Bucket de archivo de auditoría', 'Texto', 'logyser-auditoria-archivo',
         'Bucket de Cloud Storage (privado) donde se guarda el archivo mensual de la auditoría, un .jsonl.gz por mes. Si no existe, no se archiva ni se borra nada. Vacío: logyser-auditoria-archivo.'
  UNION ALL SELECT 'configuracion', 'Auditoria', 'Habilitar retención de auditoría', 'Booleano', '1',
         '1: cada mes se archivan y borran de la tabla los registros con más meses de los configurados. 0: la tabla guarda todo sin límite. Vacío: 1.'
  UNION ALL SELECT 'configuracion', 'Auditoria', 'Habilitar notificaciones de correo en Auditoría', 'Booleano', '1',
         '1: se envía correo cuando falla guardar un registro de auditoría (máximo uno cada 30 minutos) o falla la retención mensual. 0: solo queda en los logs. Vacío: 1.'
  UNION ALL SELECT 'configuracion', 'Auditoria', 'Roles que reciben alertas de auditoría', 'Rol', 'Sistema',
         'Roles (Maestro_Usuarios.Rol) a cuyos correos llegan las alertas de la auditoría, separados por coma. Vacío: Sistema.'
) x
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros cp WHERE cp.Modulo = x.m AND cp.Seccion = x.s AND cp.Concepto = x.c
);
