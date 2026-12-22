SET NAMES utf8mb4;
-- Logy: roles sin límite diario de mensajes (piloto: Sistema). Solo agrega una fila de Config_Parametros.
-- Se puede ejecutar más de una vez.
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'asistente', 'Limites', 'Roles sin límite de mensajes', '', 'Sistema',
       'Roles (separados por coma) a los que no se les aplica "Mensajes por dia". El tope de gasto mensual les sigue aplicando. Vacío: todos los roles tienen el límite diario.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'asistente' AND Seccion = 'Limites' AND Concepto = 'Roles sin límite de mensajes');
