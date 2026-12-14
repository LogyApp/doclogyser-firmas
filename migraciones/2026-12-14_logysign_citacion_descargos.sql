-- LogySign: Citación a Descargos con fecha y hora de la citación y enlace de la reunión.
-- Los dos datos se guardan en Dynamic_Logysign para que el correo inmediato, el programado,
-- los recordatorios y los reenvíos los incluyan. Se puede ejecutar más de una vez.

-- 1. Columnas en Dynamic_Logysign (se agregan solo si no existen)
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Dynamic_Logysign' AND COLUMN_NAME = 'citacion_fecha');
SET @sql := IF(@existe = 0,
  'ALTER TABLE Dynamic_Logysign ADD COLUMN citacion_fecha DATETIME NULL COMMENT ''Fecha y hora de la citación a descargos (hora Colombia)''',
  'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Dynamic_Logysign' AND COLUMN_NAME = 'citacion_url');
SET @sql := IF(@existe = 0,
  'ALTER TABLE Dynamic_Logysign ADD COLUMN citacion_url VARCHAR(500) NULL COMMENT ''Enlace de la reunión de la citación a descargos (Meet, Teams, Zoom)''',
  'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- 2. Documentos que piden fecha/hora y enlace de reunión (por Prefijo de Config_Doc_Trabajador)
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'LogySign', 'Documentos con citación a descargos', '', 'CDES',
       'Prefijos de documento (separados por coma) que piden la fecha y hora de la citación y el enlace de la reunión (Meet, Teams, Zoom) al enviarlos por LogySign; esos datos se agregan al correo del trabajador. Vacío = ningún documento los pide.'
 WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                    WHERE Modulo = 'CloudDocs' AND Seccion = 'LogySign' AND Concepto = 'Documentos con citación a descargos');
