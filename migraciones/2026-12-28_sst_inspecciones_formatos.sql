-- SST › Inspecciones: una sola pestaña con una subpestaña por formato de inspección.
-- Inspecciones de Vehículos sigue igual (Dynamic_Inspecciones_Vehiculo). Los demás formatos (SST-F-07 Ambiental,
-- SST-F-08 Botiquín, SST-F-09 Extintores, ...) usan el mismo motor de lista de chequeo (C / NC / NA):
--   · Maestro_Inspecciones_Formato: un formato por fila (código, versión, nombre, sección de Maestro_Menu, firmas).
--   · Maestro_Inspecciones_Item: las preguntas de cada formato (se pueden agregar o desactivar sin tocar el código).
--   · Dynamic_Inspecciones_SST: cada inspección registrada (guarda copia de las preguntas tal como se respondieron).
-- Primer formato: SST-F-07 Inspección Ambiental, Orden y Aseo (versión 02 del 14/08/2026).
-- Solo crea tablas y agrega filas. Se puede ejecutar más de una vez.

CREATE TABLE IF NOT EXISTS Maestro_Inspecciones_Formato (
  clave varchar(40) NOT NULL COMMENT 'Identificador corto (subpestaña y URL), p. ej. ambiental',
  codigo varchar(20) NOT NULL COMMENT 'Código del formato, p. ej. SST-F-07',
  nombre varchar(120) NOT NULL COMMENT 'Nombre que se ve en pantalla',
  titulo_pdf varchar(160) NOT NULL COMMENT 'Título del encabezado del PDF',
  version varchar(10) NOT NULL,
  fecha_version date DEFAULT NULL,
  seccion_menu varchar(80) NOT NULL COMMENT 'Sección de Maestro_Menu (sst) que da acceso a la subpestaña',
  instruccion varchar(255) DEFAULT NULL COMMENT 'Texto bajo el título de la lista de chequeo',
  firma_1 varchar(60) DEFAULT 'Coordinador' COMMENT 'Quién firma a la izquierda (lo dibuja en el equipo)',
  firma_2 varchar(60) DEFAULT 'SST' COMMENT 'Quién firma a la derecha (quien registra la inspección)',
  orden int NOT NULL DEFAULT 1,
  activo tinyint(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (clave)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS Maestro_Inspecciones_Item (
  id int NOT NULL AUTO_INCREMENT,
  formato varchar(40) NOT NULL COMMENT 'Maestro_Inspecciones_Formato.clave',
  orden int NOT NULL,
  grupo varchar(120) DEFAULT NULL COMMENT 'Título del bloque de preguntas',
  texto varchar(500) NOT NULL,
  activo tinyint(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  UNIQUE KEY uq_insp_item_formato_orden (formato, orden)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS Dynamic_Inspecciones_SST (
  id varchar(36) NOT NULL,
  formato varchar(40) NOT NULL,
  codigo_formato varchar(20) NOT NULL,
  version_formato varchar(10) DEFAULT NULL,
  tipo_inspeccion varchar(20) NOT NULL COMMENT 'Planeada | No planeada',
  fecha_inspeccion date NOT NULL,
  regional varchar(80) DEFAULT NULL,
  operacion varchar(120) NOT NULL,
  inspector_usuario varchar(50) NOT NULL,
  inspector_nombre varchar(160) DEFAULT NULL,
  inspector_cargo varchar(120) DEFAULT NULL,
  firma_inspector_url varchar(500) DEFAULT NULL,
  coordinador_nombre varchar(160) DEFAULT NULL,
  firma_coordinador_url varchar(500) DEFAULT NULL,
  respuestas_json longtext NOT NULL COMMENT '[{orden, grupo, texto, resultado C|NC|NA, observacion}]',
  total_c int NOT NULL DEFAULT 0,
  total_nc int NOT NULL DEFAULT 0,
  total_na int NOT NULL DEFAULT 0,
  cumplimiento int NOT NULL DEFAULT 100 COMMENT 'Porcentaje C / (C + NC)',
  observaciones text DEFAULT NULL,
  plan_accion text DEFAULT NULL,
  fotos_json text DEFAULT NULL,
  pdf_url varchar(500) DEFAULT NULL,
  fecha_registro datetime NOT NULL COMMENT 'Hora de Bogotá, la escribe el código',
  PRIMARY KEY (id),
  KEY idx_insp_sst_formato_fecha (formato, fecha_inspeccion),
  KEY idx_insp_sst_operacion (operacion)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── SST-F-07 Inspección Ambiental, Orden y Aseo ─────────────────────────────
INSERT INTO Maestro_Inspecciones_Formato (clave, codigo, nombre, titulo_pdf, version, fecha_version, seccion_menu, instruccion, firma_1, firma_2, orden, activo)
SELECT 'ambiental', 'SST-F-07', 'Inspección Ambiental', 'INSPECCIÓN AMBIENTAL ORDEN Y ASEO', '02', '2026-08-14', 'Inspeccion Ambiental',
       'Marque con C: Cumple · NC: No cumple · NA: No aplica', 'Coordinador', 'SST', 1, 1
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Inspecciones_Formato WHERE clave = 'ambiental');

INSERT IGNORE INTO Maestro_Inspecciones_Item (formato, orden, grupo, texto) VALUES
  ('ambiental', 1,  'Aspectos ambientales', '¿Existen contenedores con código de colores para la disposición temporal de residuos y su localización es adecuada?'),
  ('ambiental', 2,  'Aspectos ambientales', '¿Las canecas se encuentran señalizadas y en buen estado?'),
  ('ambiental', 3,  'Aspectos ambientales', '¿Los trabajadores conocen claramente cómo se disponen los residuos?'),
  ('ambiental', 4,  'Aspectos ambientales', 'En muelles de carga y áreas de trabajo existen contenedores para disponer cartón, vinipel, madera y zuncho.'),
  ('ambiental', 5,  'Aspectos ambientales', '¿Se promueve el ahorro de agua y energía?'),
  ('ambiental', 6,  'Aspectos ambientales', '¿Las instalaciones están ubicadas lejos de focos de contaminación?'),
  ('ambiental', 7,  'Aspectos ambientales', 'En las instalaciones se observa control de roedores o vectores.'),
  ('ambiental', 8,  'Aspectos ambientales', 'El personal de LOGYSER es notificado frente a la programación de fumigaciones.'),
  ('ambiental', 9,  'Aspectos ambientales', 'Los puestos de trabajo están libres de obstáculos y se mantienen limpios y organizados.'),
  ('ambiental', 10, 'Aspectos ambientales', 'El consumo de alimentos se realiza en las zonas o áreas destinadas.'),
  ('ambiental', 11, 'Aspectos ambientales', 'Las áreas de trabajo cuentan con señalización de espacios libres de humo.'),
  ('ambiental', 12, 'Aspectos ambientales', 'Existen los elementos de aseo a disposición del personal del área para realizar la limpieza.');

-- ── Quién ve la subpestaña (Maestro_Menu sst / Inspeccion Ambiental) ─────────
-- Roles de SST como en ATS; los coordinadores ven las de sus operaciones porque firman la inspección.
INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'sst', 'Inspeccion Ambiental', 'AdmSst, LiderSst, Sistema, Gerencia', 1, 'Inspección Ambiental', '/sst?tab=inspeccionessst&subtab=ambiental', 11, '＋',
       'Inspección Ambiental, Orden y Aseo (SST-F-07): lista de chequeo por operación con firma del coordinador y de SST.'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Ambiental' AND Acceso = 1);

INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'sst', 'Inspeccion Ambiental', 'AuxSst, AuxiliarRSst, CoordinadorR', 2, 'Inspección Ambiental', '/sst?tab=inspeccionessst&subtab=ambiental', 11, '＋',
       'Inspección Ambiental, Orden y Aseo (SST-F-07): lista de chequeo por operación con firma del coordinador y de SST.'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Ambiental' AND Acceso = 2);

INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'sst', 'Inspeccion Ambiental', 'AnaSst, Coordinador', 3, 'Inspección Ambiental', '/sst?tab=inspeccionessst&subtab=ambiental', 11, '＋',
       'Inspección Ambiental, Orden y Aseo (SST-F-07): lista de chequeo por operación con firma del coordinador y de SST.'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Ambiental' AND Acceso = 3);

-- ── Qué se puede hacer adentro (Config_Parametros sst / Inspecciones, para todos los formatos) ──
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'sst', 'Inspecciones', 'Nombre de la pestaña Inspecciones', 'Texto', 'Inspecciones',
       'Nombre de la pestaña de SST que agrupa las inspecciones (vehículos, ambiental, botiquín, extintores, ...). Vacío: Inspecciones.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'sst' AND Seccion = 'Inspecciones' AND Concepto = 'Nombre de la pestaña Inspecciones');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'sst', 'Inspecciones', 'Roles que pueden registrar inspecciones SST', 'Rol', 'AdmSst, AnaSst, AuxSst, LiderSst, Sistema, AuxiliarRSst',
       'Roles (separados por coma) que pueden registrar inspecciones de SST por formato (ambiental, botiquín, extintores, ...). Quien la registra firma como SST. No aplica a Inspecciones de Vehículos, que tiene su propio parámetro.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'sst' AND Seccion = 'Inspecciones' AND Concepto = 'Roles que pueden registrar inspecciones SST');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'sst', 'Inspecciones', 'Roles que pueden eliminar inspecciones SST', 'Rol', 'AdmSst, LiderSst, Sistema',
       'Roles (separados por coma) que pueden eliminar inspecciones de SST por formato (ambiental, botiquín, extintores, ...). No aplica a Inspecciones de Vehículos.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'sst' AND Seccion = 'Inspecciones' AND Concepto = 'Roles que pueden eliminar inspecciones SST');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'sst', 'Inspecciones', 'Máximo de fotos de evidencia por inspección SST', 'Número', '4',
       'Cuántas fotos de evidencia se pueden adjuntar a una inspección de SST por formato (de 0 a 10). 0: no se piden fotos.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'sst' AND Seccion = 'Inspecciones' AND Concepto = 'Máximo de fotos de evidencia por inspección SST');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'sst', 'Inspecciones', 'Roles que se sugieren como coordinador en las inspecciones SST', 'Rol', 'Coordinador, CoordinadorR',
       'Roles (separados por coma) de los usuarios que se sugieren en el campo Coordinador al registrar una inspección, según la operación (o la regional para los roles terminados en R). Vacío: el nombre se escribe a mano.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'sst' AND Seccion = 'Inspecciones' AND Concepto = 'Roles que se sugieren como coordinador en las inspecciones SST');

-- Verificación
SELECT clave, codigo, nombre, version, seccion_menu, activo FROM Maestro_Inspecciones_Formato;
SELECT formato, COUNT(*) AS preguntas FROM Maestro_Inspecciones_Item GROUP BY formato;
SELECT Seccion, Rol, Acceso, Etiqueta FROM Maestro_Menu WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Ambiental';
SELECT Concepto, Parametro FROM Config_Parametros WHERE Modulo = 'sst' AND Seccion = 'Inspecciones';
