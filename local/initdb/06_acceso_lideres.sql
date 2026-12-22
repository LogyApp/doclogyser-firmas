SET NAMES utf8mb4;
-- El chat del asistente es SOLO para los líderes de operación (roles Lider, Lider 1, Lider 2, Lider 3).
-- Datos 100 % FICTICIOS. Se puede ejecutar más de una vez.

INSERT IGNORE INTO Maestro_Usuarios (ID, Nombre, Colaborador, Rol, Cargo, Regional, Dispositivo, `Operación`, Email, Telefono) VALUES
  ('prueba.lider',  'Fabio Prueba Lider',  'Fabio Prueba Lider',  'Lider',   'Líder de operación', 'NORTE', 'OPERACION NORTE 1', 'OPERACION NORTE 1', 'fabio.lider@ejemplo.local',  '3000000006'),
  ('prueba.lider2', 'Gina Prueba Lider 2', 'Gina Prueba Lider 2', 'Lider 2', 'Líder de operación', 'SUR',   'OPERACION SUR 1',   'OPERACION SUR 1',   'gina.lider2@ejemplo.local',  '3000000007');

-- Acceso 3 (solo sus operaciones), como los líderes en el resto de la plataforma.
-- Maestro_Menu admite una fila por Modulo+Seccion+Acceso: se agregan los líderes a la fila de nivel 3.
UPDATE Maestro_Menu SET Rol = CONCAT(Rol, ', Lider, Lider 1, Lider 2, Lider 3')
WHERE Modulo = 'nomina' AND Seccion IN ('Retiro', 'Activo') AND Acceso = 3 AND Rol NOT LIKE '%Lider%';

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'asistente', 'Acceso', 'Roles con acceso al asistente', '', 'Lider, Lider 1, Lider 2, Lider 3',
       'Roles que pueden usar el chat del asistente IA (separados por coma). Solo los líderes de operación. Los revisores de fichas entran únicamente a aprobar fichas. Vacío: nadie usa el chat.'
FROM DUAL WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros WHERE Modulo = 'asistente' AND Seccion = 'Acceso' AND Concepto = 'Roles con acceso al asistente');

-- La lista piloto ahora es opcional y, si tiene usuarios, filtra DENTRO de los líderes.
-- En local se deja vacía: todos los líderes de prueba usan el chat.
UPDATE Config_Parametros
SET Parametro = '',
    Descripcion = 'Opcional. IDs de Maestro_Usuarios (separados por coma) para un piloto: si tiene usuarios, solo ellos, y solo si su rol está en "Roles con acceso al asistente", usan el chat. Vacío: todos los líderes.'
WHERE Modulo = 'asistente' AND Seccion = 'Acceso' AND Concepto = 'Usuarios piloto';
