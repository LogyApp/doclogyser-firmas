SET NAMES utf8mb4;
-- Tablas y columnas que necesitan las pantallas REALES de Nómina (Asistencia y Novedades) y
-- Facturación para abrir en local. Reconstruidas a partir del código, con datos ficticios.
-- SOLO base LOCAL. Se puede ejecutar más de una vez.

DELIMITER //
CREATE PROCEDURE IF NOT EXISTS local_agregar_columna(IN tabla VARCHAR(64), IN columna VARCHAR(64), IN definicion VARCHAR(300))
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tabla AND COLUMN_NAME = columna) THEN
    SET @sql = CONCAT('ALTER TABLE `', tabla, '` ADD COLUMN `', columna, '` ', definicion);
    PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
  END IF;
END //
DELIMITER ;

-- Mismo juego de caracteres en todas las tablas (evita "Illegal mix of collations" en los JOIN).
ALTER TABLE Config_Area CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE Config_Asistencia CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE Dynamic_Asistencia CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE Dynamic_Recibos CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE Dynamic_Servicios CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `Maestro_Vinculación` CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE IA_Alertas CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE IA_Bitacora CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Catálogo de novedades: columnas que lee la pantalla.
CALL local_agregar_columna('Config_Asistencia', 'Id', 'INT NOT NULL AUTO_INCREMENT UNIQUE FIRST');
CALL local_agregar_columna('Config_Asistencia', 'Fecha Final', "VARCHAR(5) NULL");
CALL local_agregar_columna('Config_Asistencia', 'TipoDocumento', 'VARCHAR(50) NULL');
CALL local_agregar_columna('Config_Asistencia', 'Soporte', "VARCHAR(5) NULL");
CALL local_agregar_columna('Config_Asistencia', 'Descripción Soporte', 'VARCHAR(300) NULL');
UPDATE Config_Asistencia SET `Fecha Final` = 'SI', Soporte = 'SI' WHERE Evento = 'Incapacidad';

-- Registros de asistencia: columnas que lee la pantalla.
CALL local_agregar_columna('Dynamic_Asistencia', 'IdRegistro', 'VARCHAR(80) NULL');
CALL local_agregar_columna('Dynamic_Asistencia', 'Prefijo Novedad', 'VARCHAR(10) NULL');
CALL local_agregar_columna('Dynamic_Asistencia', 'Disponible1', 'VARCHAR(20) NULL');
CALL local_agregar_columna('Dynamic_Asistencia', 'Tiempo Laborado', 'TIME NULL');
CALL local_agregar_columna('Dynamic_Asistencia', 'Apoyo Otra Operación', 'VARCHAR(5) NULL');
CALL local_agregar_columna('Dynamic_Asistencia', 'Operación a la que Apoya', 'VARCHAR(150) NULL');
CALL local_agregar_columna('Dynamic_Asistencia', 'Url Soporte', 'VARCHAR(500) NULL');
CALL local_agregar_columna('Dynamic_Asistencia', 'Archivo Soporte', 'VARCHAR(500) NULL');
CALL local_agregar_columna('Dynamic_Asistencia', 'Archivo Incapacidad', 'VARCHAR(500) NULL');
CALL local_agregar_columna('Dynamic_Asistencia', 'Url Historia Clinica', 'VARCHAR(500) NULL');
CALL local_agregar_columna('Dynamic_Asistencia', 'Archivo Historia Clinica', 'VARCHAR(500) NULL');
CALL local_agregar_columna('Dynamic_Asistencia', 'Trabajador2', 'VARCHAR(200) NULL');
CALL local_agregar_columna('Dynamic_Asistencia', 'Incapacidad', 'VARCHAR(100) NULL');
UPDATE Dynamic_Asistencia da JOIN Config_Asistencia ca ON ca.Novedad = da.Novedad
SET da.`Prefijo Novedad` = ca.`Prefijo Novedad`, da.IdRegistro = CONCAT('LOCAL-', da.IdAsistencia)
WHERE da.IdRegistro IS NULL;

-- Datos personales de los trabajadores (ficticios, a partir de Maestro_Vinculación).
CREATE TABLE IF NOT EXISTS `Maestro_Segmentación` (
  `Identificación` VARCHAR(30) PRIMARY KEY,
  Trabajador VARCHAR(200),
  `Primer Nombre` VARCHAR(60),
  `Segundo Nombre` VARCHAR(60),
  `Primer Apellido` VARCHAR(60),
  `Segundo Apellido` VARCHAR(60),
  `Operación` VARCHAR(150)
) DEFAULT CHARSET = utf8mb4 COLLATE utf8mb4_unicode_ci;
INSERT IGNORE INTO `Maestro_Segmentación` (`Identificación`, Trabajador, `Primer Nombre`, `Segundo Nombre`, `Primer Apellido`, `Segundo Apellido`, `Operación`)
SELECT `Identificación`, Trabajador,
       SUBSTRING_INDEX(Trabajador, ' ', 1), NULL,
       SUBSTRING_INDEX(SUBSTRING_INDEX(Trabajador, ' ', 2), ' ', -1),
       SUBSTRING_INDEX(Trabajador, ' ', -1),
       `Operación`
FROM `Maestro_Vinculación`;

-- Calendario de quincenas (formato "12. Diciembre Q2") desde hace 60 días hasta dentro de 60.
CREATE TABLE IF NOT EXISTS Maestro_Fechas (
  Fecha DATE PRIMARY KEY,
  Quincena VARCHAR(40),
  `Año` INT
) DEFAULT CHARSET = utf8mb4 COLLATE utf8mb4_unicode_ci;
INSERT IGNORE INTO Maestro_Fechas (Fecha, Quincena, `Año`)
WITH RECURSIVE dias AS (
  SELECT DATE_SUB(CURDATE(), INTERVAL 60 DAY) AS f
  UNION ALL SELECT DATE_ADD(f, INTERVAL 1 DAY) FROM dias WHERE f < DATE_ADD(CURDATE(), INTERVAL 60 DAY)
)
SELECT f,
       CONCAT(LPAD(MONTH(f), 2, '0'), '. ',
              ELT(MONTH(f), 'Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'),
              IF(DAY(f) <= 15, ' Q1', ' Q2')),
       YEAR(f)
FROM dias;

-- Bloqueos de nómina por quincena (vacía: nada bloqueado en local).
CREATE TABLE IF NOT EXISTS Bloqueo_Nomina (
  ID INT AUTO_INCREMENT PRIMARY KEY,
  Modulo VARCHAR(50),
  Quincena VARCHAR(40),
  `Año` INT,
  `Condición` VARCHAR(30),
  Datos VARCHAR(50),
  `Operación` VARCHAR(150)
) DEFAULT CHARSET = utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Traslados firmados (los lee la vista Control de Asistencia). Vacía en local.
CREATE TABLE IF NOT EXISTS Dynamic_traslados_trabajador (
  IdTraslado INT AUTO_INCREMENT PRIMARY KEY,
  `Identificación` VARCHAR(30),
  operacion_origen VARCHAR(150),
  operacion_destino VARCHAR(150),
  fecha_traslado DATE NULL,
  estado VARCHAR(30),
  estado_doc VARCHAR(30),
  fecha_aplicado_vinculacion DATETIME NULL,
  Fecha_Registro DATETIME DEFAULT CURRENT_TIMESTAMP
) DEFAULT CHARSET = utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Columnas de Maestro_Vinculación que muestra la pestaña Activos.
CALL local_agregar_columna('Maestro_Vinculación', 'Usuario', 'VARCHAR(100) NULL');
CALL local_agregar_columna('Maestro_Vinculación', 'Fecha Actualización', 'DATETIME NULL');

-- Quincena real de los registros ficticios (estaban con 'Q-LOCAL').
UPDATE Dynamic_Asistencia da JOIN Maestro_Fechas mf ON mf.Fecha = da.`Día`
SET da.Quincena = mf.Quincena WHERE da.Quincena = 'Q-LOCAL';

-- Preferencias de tema del menú superior (por usuario).
CREATE TABLE IF NOT EXISTS Maestro_Preferencias_UI (
  ID VARCHAR(100) PRIMARY KEY,
  Tema VARCHAR(20),
  ColorAcento VARCHAR(20)
) DEFAULT CHARSET = utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Impuestos que usa el Resumen de Facturación (valores ficticios de referencia).
CREATE TABLE IF NOT EXISTS Config_Impuestos (
  IdImpuesto INT AUTO_INCREMENT PRIMARY KEY,
  Concepto VARCHAR(30),
  `Operación` VARCHAR(150) NULL,
  `Valor Base` DECIMAL(14,2) NULL,
  Porcentaje FLOAT,
  Usuario VARCHAR(100),
  Fecha_Registro DATETIME DEFAULT CURRENT_TIMESTAMP
) DEFAULT CHARSET = utf8mb4 COLLATE utf8mb4_unicode_ci;
INSERT INTO Config_Impuestos (Concepto, `Valor Base`, Porcentaje, Usuario)
SELECT * FROM (SELECT 'IVA' AS c, 0 AS b, 0.19 AS p, 'local' AS u
               UNION ALL SELECT 'ReteFuente', 0, 0.04, 'local'
               UNION ALL SELECT 'ReteIVA', 0, 0.15, 'local') x
WHERE NOT EXISTS (SELECT 1 FROM Config_Impuestos);

-- Enlace a los reportes de Looker Studio de cada operación (vacío en local).
CALL local_agregar_columna('Maestro_Operaciones', 'Data_Studio', 'VARCHAR(500) NULL');

-- ReteICA por operación (el cálculo del Resumen necesita al menos una por operación).
INSERT INTO Config_Impuestos (Concepto, `Operación`, `Valor Base`, Porcentaje, Usuario)
SELECT 'ReteICA', mo.`OPERACIÓN`, 0, 0.00966, 'local' FROM Maestro_Operaciones mo
WHERE NOT EXISTS (SELECT 1 FROM Config_Impuestos ci WHERE ci.Concepto = 'ReteICA' AND ci.`Operación` = mo.`OPERACIÓN`);

-- Recibos y servicios: columnas que usa el Resumen de Facturación.
CALL local_agregar_columna('Dynamic_Recibos', 'Retefuente', 'VARCHAR(2) NULL');
CALL local_agregar_columna('Dynamic_Recibos', 'ReteIVA', 'VARCHAR(2) NULL');
CALL local_agregar_columna('Dynamic_Recibos', 'ReteICA', 'VARCHAR(2) NULL');
CALL local_agregar_columna('Dynamic_Servicios', 'Etapa', 'VARCHAR(100) NULL');
