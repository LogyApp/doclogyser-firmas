-- SST > Casos Médicos: ajustes de pruebas con el área de SST (21/12/2026)
-- 1) Separar Restricción vs Recomendación en Maestro_cm_restricciones (clasificacion).
-- 2) Ampliar fecha_compromiso_registro en Maestro_cm_compromisos a DATETIME (fecha y hora Bogotá, no editable).
-- 3) Renombrar "Comité mensual" -> "Mesa laboral mensual" y agregar "Mesa laboral extraordinaria"
--    en datos existentes y en Config_Parametros (sst / Casos Medicos).
-- Idempotente: se puede ejecutar más de una vez.

-- 1) Columna clasificacion ('Restricción' | 'Recomendación') en Maestro_cm_restricciones
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_cm_restricciones' AND COLUMN_NAME = 'clasificacion');
SET @sql := IF(@existe = 0, 'ALTER TABLE Maestro_cm_restricciones ADD COLUMN clasificacion varchar(20) NULL AFTER tipo_concepto', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Poblar registros existentes que ya tenían temporalidad como 'Restricción'
UPDATE Maestro_cm_restricciones
SET clasificacion = 'Restricción'
WHERE clasificacion IS NULL AND temporalidad IS NOT NULL AND temporalidad <> '';

-- 2) Ampliar fecha_compromiso_registro a DATETIME para conservar fecha y hora de Bogotá
ALTER TABLE Maestro_cm_compromisos MODIFY COLUMN fecha_compromiso_registro datetime NULL;

-- 3) Renombrar "Comité mensual" -> "Mesa laboral mensual" en datos migrados
UPDATE Maestro_cm_revisiones
SET tipo_revision = 'Mesa laboral mensual'
WHERE tipo_revision = 'Comité mensual';

UPDATE Maestro_cm_compromisos
SET origen = 'Mesa laboral mensual'
WHERE origen = 'Comité mensual';

-- 4) Actualizar listas en Config_Parametros (sst / Casos Medicos)
UPDATE Config_Parametros
SET Parametro = 'Quincenal, Mesa laboral mensual, Mesa laboral extraordinaria',
    Descripcion = 'Opciones (separadas por coma) de tipo de revisión o mesa laboral del caso en Casos Médicos (Quincenal, Mesa laboral mensual, Mesa laboral extraordinaria).'
WHERE Modulo = 'sst' AND Seccion = 'Casos Medicos'
  AND Concepto = 'Lista de opciones: Tipo de revisión';

UPDATE Config_Parametros
SET Parametro = 'Acta de inicio, Revisión quincenal, Mesa laboral mensual, Mesa laboral extraordinaria, Gestión con jefe, Gestión EPS/ARL/AFP, Otro'
WHERE Modulo = 'sst' AND Seccion = 'Casos Medicos'
  AND Concepto = 'Lista de opciones: Origen del compromiso';

UPDATE Config_Parametros
SET Concepto = 'Lista de opciones: Tema de la mesa laboral',
    Descripcion = 'Opciones (separadas por coma) de tema tratado en la revisión o mesa laboral en Casos Médicos.'
WHERE Modulo = 'sst' AND Seccion = 'Casos Medicos'
  AND Concepto = 'Lista de opciones: Tema del comité';

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'sst', 'Casos Medicos', 'Lista de opciones: Clasificación restricción', '', 'Restricción, Recomendación', 'Opciones (separadas por coma) para distinguir si el registro es una Restricción (con temporalidad Temporal/Permanente) o una Recomendación en Casos Médicos.' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'sst' AND Seccion = 'Casos Medicos' AND Concepto = 'Lista de opciones: Clasificación restricción');
