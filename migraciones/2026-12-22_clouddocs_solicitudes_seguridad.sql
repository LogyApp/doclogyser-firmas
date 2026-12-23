-- Cloud Docs · Solicitudes de acceso (seguridad, fase 3)
-- 1. Fecha_Autorizacion en Maestro_docTrabajador y Maestro_docEmpresa: cuándo se autorizó el acceso
--    (Visualizar = OK). Con ella el acceso vence según "Días de vigencia del acceso autorizado".
-- 2. Accesos ya autorizados: toman la fecha de hoy, para que venzan contando desde esta migración.
--    Desde esta versión un acceso autorizado vale solo para quien lo solicitó (Usuario_Solicitud).
-- 3. Parámetros nuevos en Config_Parametros (CloudDocs / Solicitudes).
-- Se puede ejecutar más de una vez.

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_docTrabajador' AND COLUMN_NAME = 'Fecha_Autorizacion');
SET @sql := IF(@existe = 0,
  'ALTER TABLE Maestro_docTrabajador ADD COLUMN Fecha_Autorizacion DATETIME NULL',
  'SELECT ''Maestro_docTrabajador.Fecha_Autorizacion ya existe''');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_docEmpresa' AND COLUMN_NAME = 'Fecha_Autorizacion');
SET @sql := IF(@existe = 0,
  'ALTER TABLE Maestro_docEmpresa ADD COLUMN Fecha_Autorizacion DATETIME NULL',
  'SELECT ''Maestro_docEmpresa.Fecha_Autorizacion ya existe''');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

UPDATE Maestro_docTrabajador SET Fecha_Autorizacion = NOW()
 WHERE Visualizar = 'OK' AND Fecha_Autorizacion IS NULL;
UPDATE Maestro_docEmpresa SET Fecha_Autorizacion = NOW()
 WHERE Visualizar = 'OK' AND Fecha_Autorizacion IS NULL;

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'Solicitudes', 'Roles que pueden gestionar solicitudes', 'Rol', 'Archivo, Sistema, Asistencial',
       'Roles que pueden autorizar, rechazar o revocar solicitudes de acceso a documentos restringidos (además necesitan ver la pestaña Solicitudes en Maestro_Menu). Separados por coma. Si se deja vacío, nadie puede gestionarlas.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'CloudDocs' AND Seccion = 'Solicitudes' AND Concepto = 'Roles que pueden gestionar solicitudes');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'Solicitudes', 'Días de vigencia del acceso autorizado', 'Numero', '',
       'Días que dura el acceso a un documento restringido después de autorizado (Visualizar = OK). Al vencer, el documento vuelve a pedir solicitud. Si se deja vacío o en 0, el acceso no vence.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'CloudDocs' AND Seccion = 'Solicitudes' AND Concepto = 'Días de vigencia del acceso autorizado');

-- 4. Vigencia de 30 días para los accesos autorizados (solo si el parámetro sigue vacío).
UPDATE Config_Parametros SET Parametro = '30'
 WHERE Modulo = 'CloudDocs' AND Seccion = 'Solicitudes'
   AND Concepto = 'Días de vigencia del acceso autorizado' AND (Parametro IS NULL OR Parametro = '');
