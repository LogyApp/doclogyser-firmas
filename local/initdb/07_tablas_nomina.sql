SET NAMES utf8mb4;
-- Tablas de Nómina (vinculación y asistencia) reconstruidas a partir de las consultas del código
-- (src/routes/nomina.js, src/services/asistenciaService.js). Solo las columnas que se usan.
-- Datos 100 % FICTICIOS. Solo para la base LOCAL de Docker.

-- accesoNomina.js filtra el nivel 3 por Dispositivo contra estas dos columnas.
ALTER TABLE Maestro_Operaciones
  ADD COLUMN SOCIODEMOGRAFICA VARCHAR(150) NULL,
  ADD COLUMN MODALIDAD VARCHAR(150) NULL;
UPDATE Maestro_Operaciones SET SOCIODEMOGRAFICA = `OPERACIÓN`;

CREATE TABLE IF NOT EXISTS Config_Area (
  ID INT PRIMARY KEY,
  AREA VARCHAR(150),
  `OPERACIÓN` VARCHAR(150),
  ADMINISTRATIVO VARCHAR(5)
) DEFAULT CHARSET = utf8mb4;

CREATE TABLE IF NOT EXISTS `Maestro_Vinculación` (
  `Id Vinculación` INT AUTO_INCREMENT PRIMARY KEY,
  `Identificación` VARCHAR(30),
  `Regional` VARCHAR(100),
  `Operación` VARCHAR(150),
  `Trabajador` VARCHAR(200),
  `Cargo` VARCHAR(150),
  `Area` INT NULL,
  `Fecha de Ingreso` DATE,
  `Fecha de Retiro` DATE NULL,
  `Motivo del Retiro` VARCHAR(150) NULL,
  `Estado` VARCHAR(30),
  `Salario` DECIMAL(14,2) NULL,
  `Auxilio de Transporte` DECIMAL(14,2) NULL
) DEFAULT CHARSET = utf8mb4;

CREATE TABLE IF NOT EXISTS Config_Asistencia (
  Novedad VARCHAR(100) PRIMARY KEY,
  Evento VARCHAR(100),
  Color VARCHAR(20),
  `Prefijo Novedad` VARCHAR(10)
) DEFAULT CHARSET = utf8mb4;

CREATE TABLE IF NOT EXISTS Dynamic_Asistencia (
  IdAsistencia VARCHAR(60) PRIMARY KEY,
  Origen VARCHAR(150),
  `Operación` VARCHAR(150),
  `Cédula` VARCHAR(30),
  Nombre VARCHAR(200),
  Trabajador VARCHAR(200),
  `Día` DATE,
  Novedad VARCHAR(100),
  `Hora Llegada` TIME NULL,
  `Hora Salida` TIME NULL,
  Area VARCHAR(20) NULL,
  Quincena VARCHAR(20),
  Estado VARCHAR(30),
  `Cod Diagnostico` VARCHAR(10) NULL,
  Diagnostico VARCHAR(300) NULL,
  `Url Incapacidad` VARCHAR(500) NULL,
  Observaciones VARCHAR(500) NULL,
  `Fecha Registro` DATETIME,
  Usuario VARCHAR(100),
  KEY idx_origen_dia (Origen, `Día`)
) DEFAULT CHARSET = utf8mb4;

-- ── Datos ficticios ─────────────────────────────────────────────────────────────────────
INSERT INTO Config_Area (ID, AREA, `OPERACIÓN`, ADMINISTRATIVO) VALUES
  (1, 'Bodega',     'OPERACION NORTE 1', 'V'),
  (2, 'Despachos',  'OPERACION NORTE 1', 'V'),
  (3, 'Bodega',     'OPERACION NORTE 2', 'V'),
  (4, 'Cargue',     'OPERACION SUR 1',   'V');

INSERT INTO `Maestro_Vinculación`
  (`Identificación`, Regional, `Operación`, Trabajador, Cargo, Area, `Fecha de Ingreso`, `Fecha de Retiro`, `Motivo del Retiro`, Estado, Salario, `Auxilio de Transporte`) VALUES
  ('900000001', 'NORTE', 'OPERACION NORTE 1', 'Andrés Ficticio Uno',     'Auxiliar de bodega',  1, '2025-03-01', NULL, NULL, 'Activo', 1750905, 200000),
  ('900000002', 'NORTE', 'OPERACION NORTE 1', 'Beatriz Ficticia Dos',    'Auxiliar de bodega',  1, '2025-06-15', NULL, NULL, 'Activo', 1750905, 200000),
  ('900000003', 'NORTE', 'OPERACION NORTE 1', 'Carlos Ficticio Tres',    'Conductor',           2, '2024-11-20', NULL, NULL, 'Activo', 2100000, 200000),
  ('900000004', 'NORTE', 'OPERACION NORTE 1', 'Diana Ficticia Cuatro',   'Montacarguista',      1, '2026-01-10', NULL, NULL, 'Activo', 1900000, 200000),
  ('900000005', 'NORTE', 'OPERACION NORTE 1', 'Esteban Ficticio Cinco',  'Auxiliar de despachos', 2, '2026-08-01', NULL, NULL, 'Activo', 1750905, 200000),
  ('900000006', 'NORTE', 'OPERACION NORTE 2', 'Fernanda Ficticia Seis',  'Auxiliar de bodega',  3, '2025-02-01', NULL, NULL, 'Activo', 1750905, 200000),
  ('900000007', 'NORTE', 'OPERACION NORTE 2', 'Gabriel Ficticio Siete',  'Auxiliar de bodega',  3, '2025-09-09', NULL, NULL, 'Activo', 1750905, 200000),
  ('900000008', 'SUR',   'OPERACION SUR 1',   'Helena Ficticia Ocho',    'Auxiliar de cargue',  4, '2025-04-04', NULL, NULL, 'Activo', 1750905, 200000),
  ('900000009', 'SUR',   'OPERACION SUR 1',   'Iván Ficticio Nueve',     'Conductor',           4, '2024-07-07', NULL, NULL, 'Activo', 2100000, 200000),
  ('900000010', 'NORTE', 'OPERACION NORTE 1', 'Julia Ficticia Diez',     'Auxiliar de bodega',  1, '2024-01-15', '2026-11-30', 'Renuncia', 'Retirado', 1750905, 200000);

INSERT INTO Config_Asistencia (Novedad, Evento, Color, `Prefijo Novedad`) VALUES
  ('Asistencia',            'Asistencia',  '#C8E6C9', 'AS'),
  ('Falta injustificada',   'Ausencia',    '#FFCDD2', 'FI'),
  ('Permiso remunerado',    'Permiso',     '#FFF9C4', 'PR'),
  ('Vacaciones',            'Vacaciones',  '#BBDEFB', 'VA'),
  ('Incapacidad general',   'Incapacidad', '#E1BEE7', 'IG'),
  ('Descanso',              'Descanso',    '#EEEEEE', 'DE');

-- Asistencia de "hoy" y de los días anteriores (fechas relativas para que siempre haya datos recientes).
INSERT INTO Dynamic_Asistencia
  (IdAsistencia, Origen, `Operación`, `Cédula`, Nombre, Trabajador, `Día`, Novedad, `Hora Llegada`, `Hora Salida`, Area, Quincena, Estado, `Cod Diagnostico`, Diagnostico, `Url Incapacidad`, Observaciones, `Fecha Registro`, Usuario) VALUES
  ('AS-L-1', 'OPERACION NORTE 1', 'OPERACION NORTE 1', '900000001', 'Andrés Ficticio Uno',    'Andrés Ficticio Uno',    CURDATE(), 'Asistencia',          '06:58', NULL,    '1', 'Q-LOCAL', 'Registrado', NULL, NULL, NULL, NULL, NOW(), 'prueba.lider'),
  ('AS-L-2', 'OPERACION NORTE 1', 'OPERACION NORTE 1', '900000002', 'Beatriz Ficticia Dos',   'Beatriz Ficticia Dos',   CURDATE(), 'Asistencia',          '07:05', NULL,    '1', 'Q-LOCAL', 'Registrado', NULL, NULL, NULL, NULL, NOW(), 'prueba.lider'),
  ('AS-L-3', 'OPERACION NORTE 1', 'OPERACION NORTE 1', '900000003', 'Carlos Ficticio Tres',   'Carlos Ficticio Tres',   CURDATE(), 'Incapacidad general', NULL,    NULL,    '2', 'Q-LOCAL', 'Registrado', 'J00', 'Diagnóstico ficticio', 'https://ejemplo.local/inc.pdf', NULL, NOW(), 'prueba.lider'),
  ('AS-L-4', 'OPERACION NORTE 1', 'OPERACION NORTE 1', '900000001', 'Andrés Ficticio Uno',    'Andrés Ficticio Uno',    CURDATE() - INTERVAL 1 DAY, 'Asistencia', '07:00', '16:00', '1', 'Q-LOCAL', 'Registrado', NULL, NULL, NULL, NULL, NOW(), 'prueba.lider'),
  ('AS-L-5', 'OPERACION NORTE 1', 'OPERACION NORTE 1', '900000004', 'Diana Ficticia Cuatro',  'Diana Ficticia Cuatro',  CURDATE() - INTERVAL 1 DAY, 'Falta injustificada', NULL, NULL, '1', 'Q-LOCAL', 'Registrado', NULL, NULL, NULL, NULL, NOW(), 'prueba.lider'),
  ('AS-L-6', 'OPERACION NORTE 1', 'OPERACION NORTE 1', '900000005', 'Esteban Ficticio Cinco', 'Esteban Ficticio Cinco', CURDATE() - INTERVAL 2 DAY, 'Permiso remunerado',  NULL, NULL, '2', 'Q-LOCAL', 'Registrado', NULL, NULL, NULL, NULL, NOW(), 'prueba.lider'),
  ('AS-L-7', 'OPERACION NORTE 2', 'OPERACION NORTE 2', '900000006', 'Fernanda Ficticia Seis', 'Fernanda Ficticia Seis', CURDATE(), 'Asistencia',          '06:50', NULL,    '3', 'Q-LOCAL', 'Registrado', NULL, NULL, NULL, NULL, NOW(), 'otro'),
  ('AS-L-8', 'OPERACION SUR 1',   'OPERACION SUR 1',   '900000008', 'Helena Ficticia Ocho',   'Helena Ficticia Ocho',   CURDATE(), 'Vacaciones',          NULL,    NULL,    '4', 'Q-LOCAL', 'Registrado', NULL, NULL, NULL, NULL, NOW(), 'prueba.lider2');

-- Maestro_Menu: los líderes ven Asistencia y Activos de Nómina con acceso 3 (sus operaciones).
INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden)
SELECT 'nomina', 'Asistencia', 'Auxiliar, Coordinador, Lider, Lider 1, Lider 2, Lider 3, AnaSst', 3, 'Asistencia y Novedades', '/nomina?tab=asistenciaynovedades', 3 FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'nomina' AND Seccion = 'Asistencia' AND Acceso = 3);

-- En la base LOCAL se encienden las consultas de datos para probar la fase 3.
UPDATE Config_Parametros SET Parametro = 'SI'
WHERE Modulo = 'asistente' AND Seccion = 'Gobierno' AND Concepto = 'Consultas de datos habilitadas';

-- ── Permisos de la IA: lectura POR COLUMNA ──────────────────────────────────────────────
-- Sin Salario ni Auxilio de Transporte (salarios y pagos siempre bloqueados) y sin
-- diagnósticos ni soportes médicos (salud bloqueada hasta Jurídica). Aunque el código
-- de la IA tuviera un error, MySQL no entregaría esas columnas.
GRANT SELECT (`Id Vinculación`, `Identificación`, Regional, `Operación`, Trabajador, Cargo, Area,
              `Fecha de Ingreso`, `Fecha de Retiro`, `Motivo del Retiro`, Estado)
  ON `Maestro_Vinculación` TO 'ia_lectura'@'%';
GRANT SELECT (IdAsistencia, Origen, `Operación`, `Cédula`, Nombre, Trabajador, `Día`, Novedad,
              `Hora Llegada`, `Hora Salida`, Area, Quincena, Estado, `Fecha Registro`)
  ON Dynamic_Asistencia TO 'ia_lectura'@'%';
GRANT SELECT ON Config_Asistencia TO 'ia_lectura'@'%';
GRANT SELECT ON Config_Area TO 'ia_lectura'@'%';
