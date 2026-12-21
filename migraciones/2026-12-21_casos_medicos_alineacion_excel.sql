-- SST > Casos Médicos: alineación con la matriz SST-F-054 actualizada al 18/12/2026.
-- 1) Nuevos campos en Maestro_casosmedicos: tipo_pago_nomina, clasificacion_cargo_funciones, estado_caso.
-- 2) Nuevo campo en Maestro_bitacora_cmedicos: cumplido (Sí / No / Parcial).
-- 3) Catálogos de Tipo de Evento y Tipo de Contacto alineados con el Excel (sin borrar IDs existentes).
-- 4) Listas nuevas y actualizadas en Config_Parametros (sst / Casos Medicos) con Descripcion.
-- Idempotente: se puede ejecutar más de una vez.

-- 1) Nuevos campos en Maestro_casosmedicos
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_casosmedicos' AND COLUMN_NAME = 'tipo_pago_nomina');
SET @sql := IF(@existe = 0, 'ALTER TABLE Maestro_casosmedicos ADD COLUMN tipo_pago_nomina varchar(40) NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_casosmedicos' AND COLUMN_NAME = 'clasificacion_cargo_funciones');
SET @sql := IF(@existe = 0, 'ALTER TABLE Maestro_casosmedicos ADD COLUMN clasificacion_cargo_funciones varchar(60) NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_casosmedicos' AND COLUMN_NAME = 'estado_caso');
SET @sql := IF(@existe = 0, 'ALTER TABLE Maestro_casosmedicos ADD COLUMN estado_caso varchar(40) NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Poblar estado_caso en filas existentes donde aún está vacío
UPDATE Maestro_casosmedicos
SET estado_caso = IF(estado_general_id = 2, 'Cerrado', 'Activo')
WHERE estado_caso IS NULL;

-- 2) Nuevo campo cumplido en Maestro_bitacora_cmedicos
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_bitacora_cmedicos' AND COLUMN_NAME = 'cumplido');
SET @sql := IF(@existe = 0, 'ALTER TABLE Maestro_bitacora_cmedicos ADD COLUMN cumplido varchar(20) NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 3) Nuevas opciones en catálogos de BD (sin borrar las existentes por integridad referencial)
INSERT INTO Config_Tipo_Evento (nombre)
SELECT 'ACCIDENTE DE TRÁNSITO LABORAL' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Tipo_Evento WHERE UPPER(nombre) = 'ACCIDENTE DE TRÁNSITO LABORAL');

INSERT INTO Config_Tipo_Evento (nombre)
SELECT 'ACCIDENTE DE TRÁNSITO COMÚN' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Tipo_Evento WHERE UPPER(nombre) = 'ACCIDENTE DE TRÁNSITO COMÚN');

INSERT INTO Config_Tipo_Evento (nombre)
SELECT 'OTRO' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Tipo_Evento WHERE UPPER(nombre) = 'OTRO');

INSERT INTO Config_Tipo_Contacto (tipo)
SELECT 'Reunión trabajador' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Tipo_Contacto WHERE LOWER(tipo) = 'reunión trabajador');

INSERT INTO Config_Tipo_Contacto (tipo)
SELECT 'Reunión jefe' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Tipo_Contacto WHERE LOWER(tipo) = 'reunión jefe');

-- 4) Listas nuevas y actualizadas en Config_Parametros (sst / Casos Medicos)
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'sst', 'Casos Medicos', 'Lista de opciones: Tipo de pago de nómina', '', 'DESTAJO, HH - FACTURADO, ASUME LOGYSER', 'Opciones (separadas por coma) de quién asume la nómina del trabajador en Casos Médicos (matriz SST-F-054). Vacía: usa las opciones por defecto.' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'sst' AND Seccion = 'Casos Medicos' AND Concepto = 'Lista de opciones: Tipo de pago de nómina');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'sst', 'Casos Medicos', 'Lista de opciones: Clasificación cargo y funciones', '', 'Mismo cargo y funciones, Con modificación o reubicación, No aplica (incapacitado/ausente)', 'Opciones (separadas por coma) de clasificación de continuidad laboral del trabajador en Casos Médicos. Alimenta el KPI de continuidad laboral.' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'sst' AND Seccion = 'Casos Medicos' AND Concepto = 'Lista de opciones: Clasificación cargo y funciones');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'sst', 'Casos Medicos', 'Lista de opciones: Estado del caso', '', 'Activo, En seguimiento, En proceso de calificación, Cerrado', 'Opciones (separadas por coma) del estado detallado del caso médico (matriz SST-F-054). "Cerrado" equivale a caso cerrado; los demás a caso abierto.' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'sst' AND Seccion = 'Casos Medicos' AND Concepto = 'Lista de opciones: Estado del caso');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'sst', 'Casos Medicos', 'Lista de opciones: Cumplido', '', 'Sí, No, Parcial', 'Opciones (separadas por coma) de cumplimiento del compromiso en los seguimientos de Casos Médicos.' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'sst' AND Seccion = 'Casos Medicos' AND Concepto = 'Lista de opciones: Cumplido');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'sst', 'Casos Medicos', 'Lista de opciones: Tipo de evento', '', 'Accidente de trabajo, Enfermedad laboral, Enfermedad común, Accidente común, Accidente de tránsito laboral, Accidente de tránsito común, Otro', 'Opciones visibles (separadas por coma) del selector Tipo de Evento en Casos Médicos, alineadas con la matriz SST-F-054.' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'sst' AND Seccion = 'Casos Medicos' AND Concepto = 'Lista de opciones: Tipo de evento');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'sst', 'Casos Medicos', 'Lista de opciones: Tipo de gestión', '', 'Llamada, Correo, Reunión trabajador, Reunión jefe, Cita medicina laboral, Inspección puesto, APT, Gestión EPS, Gestión ARL, Gestión AFP, Verificación restricciones, Otro', 'Opciones visibles (separadas por coma) del selector Tipo de Gestión en la bitácora de seguimientos de Casos Médicos (matriz SST-F-054).' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'sst' AND Seccion = 'Casos Medicos' AND Concepto = 'Lista de opciones: Tipo de gestión');

-- Agregar nueva opción a Motivo de reprogramación si aún no está presente
UPDATE Config_Parametros
SET Parametro = CONCAT(Parametro, ', Ajuste del periodo de seguimiento noviembre–diciembre 2026')
WHERE Modulo = 'sst' AND Seccion = 'Casos Medicos'
  AND Concepto = 'Lista de opciones: Motivo de reprogramación'
  AND Parametro NOT LIKE '%noviembre%';
