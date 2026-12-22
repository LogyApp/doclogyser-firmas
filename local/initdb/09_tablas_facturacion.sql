SET NAMES utf8mb4;
-- Tablas de Facturación reconstruidas a partir de GET /api/resumen (src/routes/facturacion.js).
-- Solo las columnas que usa el resumen. Datos 100 % FICTICIOS. Solo para la base LOCAL.

CREATE TABLE IF NOT EXISTS Dynamic_Recibos (
  IdRecibo VARCHAR(40) PRIMARY KEY,
  `Operación` VARCHAR(150),
  `Cliente a Facturar` VARCHAR(200),
  Nit VARCHAR(30)
) DEFAULT CHARSET = utf8mb4;

CREATE TABLE IF NOT EXISTS Dynamic_Servicios (
  IdServicio VARCHAR(40) PRIMARY KEY,
  IdRecibo VARCHAR(40),
  `Hora Inicio` DATETIME,
  Cantidad DECIMAL(12,2),
  `Valor Unitario` DECIMAL(14,2),
  `Forma De Pago` INT,
  Area INT NULL,
  KEY idx_recibo (IdRecibo)
) DEFAULT CHARSET = utf8mb4;

INSERT INTO Dynamic_Recibos (IdRecibo, `Operación`, `Cliente a Facturar`, Nit) VALUES
  ('R-L-1', 'OPERACION NORTE 1', 'Cliente Ficticio A', '800000001'),
  ('R-L-2', 'OPERACION NORTE 1', 'Cliente Ficticio B', '800000002'),
  ('R-L-3', 'OPERACION NORTE 2', 'Cliente Ficticio C', '800000003'),
  ('R-L-4', 'OPERACION SUR 1',   'Cliente Ficticio D', '800000004');

-- Forma De Pago: 1 = efectivo, 2 = transferencia, 3 = crédito.
INSERT INTO Dynamic_Servicios (IdServicio, IdRecibo, `Hora Inicio`, Cantidad, `Valor Unitario`, `Forma De Pago`, Area) VALUES
  ('S-L-1', 'R-L-1', NOW(),                      2,  50000, 1, 1),
  ('S-L-2', 'R-L-1', NOW(),                      1, 120000, 2, 1),
  ('S-L-3', 'R-L-2', NOW() - INTERVAL 1 DAY,     3, 100000, 3, 2),
  ('S-L-4', 'R-L-2', NOW() - INTERVAL 40 DAY,    1, 999000, 1, 2),
  ('S-L-5', 'R-L-3', NOW(),                      5,  10000, 1, 3),
  ('S-L-6', 'R-L-4', NOW(),                      1, 700000, 3, 4);

-- Los líderes ven Facturación > Resumen con acceso 3 (sus operaciones), como en la migración
-- 2026-11-19_facturacion_menu_resumen.sql.
INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden)
SELECT 'facturacion', 'Resumen', 'Auxiliar, Coordinador, Lider, Lider 1, Lider 2, Lider 3', 3, 'Resumen', '/facturacion?tab=resumen', 1 FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'facturacion' AND Seccion = 'Resumen' AND Acceso = 3);

-- La IA solo lee las columnas que necesita el resumen (sin cliente ni NIT).
GRANT SELECT (IdRecibo, `Operación`) ON Dynamic_Recibos TO 'ia_lectura'@'%';
GRANT SELECT (IdServicio, IdRecibo, `Hora Inicio`, Cantidad, `Valor Unitario`, `Forma De Pago`) ON Dynamic_Servicios TO 'ia_lectura'@'%';
