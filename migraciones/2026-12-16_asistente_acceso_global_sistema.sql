SET NAMES utf8mb4;
-- Logy: modo global para el rol Sistema (consulta de solo lectura de toda la base).
-- Requiere además el usuario de MySQL ia_sistema: scripts/asistente-permisos-sistema.js --aplicar
-- Se puede ejecutar más de una vez.
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT * FROM (
  SELECT 'asistente' AS m, 'Sistema' AS s, 'Acceso global para Sistema' AS c, '' AS co, 'SI' AS p,
         'SI: el usuario con rol Sistema puede preguntarle a Logy por cualquier dato de la plataforma (consultas SQL de solo lectura sobre toda la base, con datos reales; sin contraseñas, tokens ni secretos). NO o vacío: Sistema usa las mismas consultas limitadas que los demás roles.' AS d
  UNION ALL SELECT 'asistente', 'Sistema', 'Filas por consulta global', '', '200',
         'Máximo de filas que devuelve cada consulta del modo global de Sistema (entre 1 y 1000). Para totales Logy usa conteos y sumas. Vacío: 200.'
) AS nuevos
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros cp
                  WHERE cp.Modulo = nuevos.m AND cp.Seccion = nuevos.s AND cp.Concepto = nuevos.c);
