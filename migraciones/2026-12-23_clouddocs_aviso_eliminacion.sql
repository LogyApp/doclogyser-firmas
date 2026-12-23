-- Cloud Docs · Aviso por correo cuando se elimina un documento (pestañas Todo y Doc. Retiros)
-- Se puede ejecutar más de una vez.

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'Eliminaciones', 'Habilitar notificaciones de correo en Eliminaciones', 'Booleano', '1',
       'Enciende (1) o apaga (0) el correo que avisa cuando alguien elimina un documento en Cloud Docs. Si se deja vacío o en 0, no se envía.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'CloudDocs' AND Seccion = 'Eliminaciones' AND Concepto = 'Habilitar notificaciones de correo en Eliminaciones');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'Eliminaciones', 'Aviso de documento eliminado - Para:', 'Rol', 'Archivo',
       'Roles que reciben el aviso cuando se elimina un documento (documento, trabajador, motivo y quién lo eliminó). Quien elimina va en copia. Separados por coma. Si se deja vacío, no se envía a nadie.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'CloudDocs' AND Seccion = 'Eliminaciones' AND Concepto = 'Aviso de documento eliminado - Para:');
