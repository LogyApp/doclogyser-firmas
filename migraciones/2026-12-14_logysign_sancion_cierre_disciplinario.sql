-- LogySign: Cierre Proceso Disciplinario con sanción programada (opcional): fecha inicial y final
-- de la suspensión. Se guardan en Dynamic_Logysign para que el correo inmediato, el programado,
-- los recordatorios y los reenvíos las incluyan. Se puede ejecutar más de una vez.

-- 1. Columnas en Dynamic_Logysign (se agregan solo si no existen)
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Dynamic_Logysign' AND COLUMN_NAME = 'sancion_fecha_inicio');
SET @sql := IF(@existe = 0,
  'ALTER TABLE Dynamic_Logysign ADD COLUMN sancion_fecha_inicio DATE NULL COMMENT ''Primer día de la suspensión programada en el cierre del proceso disciplinario''',
  'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Dynamic_Logysign' AND COLUMN_NAME = 'sancion_fecha_fin');
SET @sql := IF(@existe = 0,
  'ALTER TABLE Dynamic_Logysign ADD COLUMN sancion_fecha_fin DATE NULL COMMENT ''Último día de la suspensión programada en el cierre del proceso disciplinario''',
  'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- 2. Documentos que permiten programar la sanción (por Prefijo de Config_Doc_Trabajador)
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'LogySign', 'Documentos con sanción programada', '', 'CPDIS',
       'Prefijos de documento (separados por coma) que muestran la opción "Programar sanción" al enviarlos por LogySign: si se marca, se piden la fecha inicial y final de la suspensión y se agregan al correo del trabajador. Vacío = ningún documento la muestra.'
 WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                    WHERE Modulo = 'CloudDocs' AND Seccion = 'LogySign' AND Concepto = 'Documentos con sanción programada');
