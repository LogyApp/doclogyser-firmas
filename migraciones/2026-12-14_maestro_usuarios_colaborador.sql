-- Maestro_Usuarios: la columna Colaborador debe coincidir con Maestro_Segmentación.Trabajador
-- (excepto el Rol Sistema). Se puede ejecutar más de una vez.

-- 1. Victor Carreño - 716: tenía doble espacio antes de "**" y el nombre sin el segundo apellido.
--    Misma cédula (1102376585), activo en Maestro_Segmentación.
UPDATE Maestro_Usuarios
   SET Colaborador = '1102376585 ** VICTOR ALFONSO CARREÑO MANOSALVA'
 WHERE ID = 'Victor Carreño - 716'
   AND Colaborador = '1102376585  ** VICTOR ALFONSO CARREÑO';

-- 2. Victor Perez - 601: tenía el Colaborador de Roberto Rendon (9956218), que tiene su propio usuario.
UPDATE Maestro_Usuarios
   SET Colaborador = '14570587 ** VICTOR DANIEL PEREZ URREGO'
 WHERE ID = 'Victor Perez - 601'
   AND Colaborador = '9956218 ** ROBERTO ANTONIO RENDON POSADA';

-- 3. Usuarios retirados en Maestro_Segmentación (confirmado por William el 2026-12-14).
--    Respaldo previo en la tabla Maestro_Usuarios_respaldo_2026_12_14.
CREATE TABLE IF NOT EXISTS Maestro_Usuarios_respaldo_2026_12_14 AS
SELECT * FROM Maestro_Usuarios
 WHERE ID IN ('Humberto Gonzalez - 304', 'Katy Lopez - 324', 'Valeria Osorio - 601', 'Victoria Silva - 703');

DELETE FROM Maestro_Usuarios
 WHERE ID IN ('Humberto Gonzalez - 304', 'Katy Lopez - 324', 'Valeria Osorio - 601', 'Victoria Silva - 703');
