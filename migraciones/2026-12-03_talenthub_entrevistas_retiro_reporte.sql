-- Talent Hub › Entrevistas de Retiro: descarga del reporte en Excel o CSV (botón verde junto a la campana).
-- Quién puede descargar y cuántas filas se permiten: Config_Parametros talenthub / Entrevistas de Retiro
-- (src/services/entrevistasRetiro.js). El reporte siempre respeta las operaciones que el rol puede ver.
-- Si una fila no existe, el código usa estos mismos valores por defecto.
-- Solo agrega filas. Se puede ejecutar más de una vez.

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'talenthub', 'Entrevistas de Retiro', 'Roles que pueden descargar reporte de entrevistas de retiro', 'Rol',
       'Sistema, CoorSelección, Directorth, Juridica, Nomina',
       'Roles (separados por coma) que ven el botón de descarga en Talent Hub › Entrevistas de Retiro y pueden bajar el reporte en Excel o CSV (las entrevistas filtradas o todas, de las operaciones que el rol puede ver). Vacío = nadie puede descargar.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'talenthub' AND Seccion = 'Entrevistas de Retiro' AND Concepto = 'Roles que pueden descargar reporte de entrevistas de retiro');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'talenthub', 'Entrevistas de Retiro', 'Límite de filas reporte Excel - Entrevistas de Retiro', 'Filas', '10000',
       'Máximo de filas para descargar el reporte de Entrevistas de Retiro en Excel; si pasa, solo se permite CSV.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'talenthub' AND Seccion = 'Entrevistas de Retiro' AND Concepto = 'Límite de filas reporte Excel - Entrevistas de Retiro');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'talenthub', 'Entrevistas de Retiro', 'Límite de filas reporte CSV - Entrevistas de Retiro', 'Filas', '100000',
       'Máximo de filas para descargar el reporte de Entrevistas de Retiro en CSV.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'talenthub' AND Seccion = 'Entrevistas de Retiro' AND Concepto = 'Límite de filas reporte CSV - Entrevistas de Retiro');

-- Verificación
SELECT id, Concepto, Condicion, Parametro FROM Config_Parametros
WHERE Modulo = 'talenthub' AND Seccion = 'Entrevistas de Retiro' ORDER BY id;
