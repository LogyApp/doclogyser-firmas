-- Cloud Docs › Formatos: columna Proceso de cada formato. Las opciones son las áreas de Config_Area de la
-- operación configurada (Administracion): CALIDAD, COMPRAS, SST, etc. Se guarda el nombre del área.
-- Se edita en la pestaña Datos o desde la columna (con justificación) y no pasa por aprobación.
-- Se puede ejecutar más de una vez.

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_Plantillas' AND COLUMN_NAME = 'proceso');
SET @sql := IF(@c = 0, 'ALTER TABLE Maestro_Plantillas ADD COLUMN proceso VARCHAR(50) NULL COMMENT ''Proceso dueño del formato: AREA de Config_Area (operación Administracion)'' AFTER clasificacion', 'SELECT 1');
PREPARE st FROM @sql;
EXECUTE st;
DEALLOCATE PREPARE st;

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'Formatos', 'Operación de Config_Area para el proceso de los formatos', 'Operacion', 'Administracion',
       'Operación de Config_Area cuyas áreas son las opciones de la columna Proceso en Cloud Docs › Formatos (ej. Administracion: Calidad, Compras, SST...). Vacío = no se ofrecen procesos.'
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT id FROM Config_Parametros WHERE Modulo = 'CloudDocs' AND Seccion = 'Formatos' AND Concepto = 'Operación de Config_Area para el proceso de los formatos') ya);

-- Proceso se suma a los campos editables y a los que se guardan sin aprobación (solo si aún no está)
UPDATE Config_Parametros
   SET Parametro = CONCAT(Parametro, ', proceso')
 WHERE Modulo = 'CloudDocs' AND Seccion = 'Formatos'
   AND Concepto IN ('Campos editables de los formatos', 'Campos de los formatos que se guardan sin aprobación')
   AND CONCAT(',', REPLACE(LOWER(Parametro), ' ', ''), ',') NOT LIKE '%,proceso,%';

SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_Plantillas' AND COLUMN_NAME = 'proceso';
SELECT Concepto, Parametro FROM Config_Parametros
 WHERE Modulo = 'CloudDocs' AND Seccion = 'Formatos'
   AND Concepto IN ('Campos editables de los formatos', 'Campos de los formatos que se guardan sin aprobación', 'Operación de Config_Area para el proceso de los formatos');
