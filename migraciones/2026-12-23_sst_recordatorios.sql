-- Recordatorios manuales masivos de SST. El control por trabajador evita duplicados y el historial conserva cada envío.
CREATE TABLE IF NOT EXISTS Dynamic_sst_recordatorio_control (
  identificacion VARCHAR(20) NOT NULL PRIMARY KEY,
  fecha_envio DATETIME NULL,
  usuario VARCHAR(50) NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS Dynamic_sst_recordatorios (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  identificacion VARCHAR(20) NOT NULL,
  usuario VARCHAR(50) NOT NULL,
  fecha_envio DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  estado VARCHAR(15) NOT NULL,
  documentos JSON NULL,
  motivo VARCHAR(255) NULL,
  KEY idx_sst_record_ident (identificacion, fecha_envio)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'sst', 'Recordatorios', 'Habilitar notificaciones de correo en recordatorios de SST', 'General', '1',
       'Activa el envío manual masivo de recordatorios desde Documentos de Inducción. Vacío o 0 desactiva el envío.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'sst' AND Seccion = 'Recordatorios' AND Concepto = 'Habilitar notificaciones de correo en recordatorios de SST');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'sst', 'Recordatorios', 'Roles que pueden enviar recordatorios masivos de SST', 'Rol', 'AdmSst, AnaSst, AuxSst, LiderSst, Sistema, AuxiliarRSst',
       'Roles que pueden enviar un correo por trabajador desde Documentos de Inducción, solo dentro de sus operaciones. Vacío: nadie puede enviar.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'sst' AND Seccion = 'Recordatorios' AND Concepto = 'Roles que pueden enviar recordatorios masivos de SST');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'sst', 'Recordatorios', 'Días mínimos entre recordatorios de SST', 'General', '7',
       'Días mínimos entre correos al mismo trabajador, incluso si el envío lo hace otra analista. 0 permite reenviar sin espera.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'sst' AND Seccion = 'Recordatorios' AND Concepto = 'Días mínimos entre recordatorios de SST');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'sst', 'Recordatorios', 'Máximo de trabajadores por envío de recordatorios SST', 'General', '100',
       'Máximo de trabajadores seleccionados por envío manual. El sistema limita el valor a 500 para controlar el volumen.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'sst' AND Seccion = 'Recordatorios' AND Concepto = 'Máximo de trabajadores por envío de recordatorios SST');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'sst', 'Recordatorios', 'Roles que pueden reenviar recordatorios SST antes del plazo', 'Rol', 'Sistema',
       'Roles que pueden marcar el reenvío antes del plazo mínimo. Vacío: nadie puede saltarse ese plazo.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'sst' AND Seccion = 'Recordatorios' AND Concepto = 'Roles que pueden reenviar recordatorios SST antes del plazo');
