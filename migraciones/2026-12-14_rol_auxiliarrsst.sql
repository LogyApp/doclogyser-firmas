-- Rol nuevo AuxiliarRSst = AuxiliarR + AuxSst (Angie Sanguino tenía dos usuarios, uno por rol).
-- Se puede ejecutar más de una vez.
--
-- PARTE 1 (configuración): el rol entra en todas las listas donde ya está AuxSst o AuxiliarR.
-- Si un rol queda en dos filas de la misma sección de Maestro_Menu, el código usa el acceso más
-- amplio, así que el rol nuevo recibe la suma de los permisos de los dos.
-- Mientras ningún usuario tenga el rol, esta parte no cambia nada para nadie.

-- Config_Rol: documentos que ve = suma de los de AuxSst y AuxiliarR (AuxiliarR ve Todo en retirados)
INSERT INTO Config_Rol (ID, Rol, doc_activo, doc_retirado, doc_general)
SELECT (SELECT COALESCE(MAX(ID), 0) + 1 FROM Config_Rol), 'AuxiliarRSst',
       '1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 27, 28, 29, 30, 32, 33, 36, 38, 39, 40, 41, 43, 45, 46, 48, 49, 53, 62, 66, 67, 68, 69, 70, 71, 72, 73, 74, 94, 95',
       'Todo',
       '82, 83, 84, 85, 88, 89'
WHERE NOT EXISTS (SELECT 1 FROM Config_Rol WHERE Rol = 'AuxiliarRSst');

-- Listas de roles separadas por coma
UPDATE Config_Parametros
   SET Parametro = CONCAT(TRIM(Parametro), ', AuxiliarRSst')
 WHERE CONCAT(',', REPLACE(Parametro, ' ', ''), ',') REGEXP ',(AuxSst|AuxiliarR),'
   AND CONCAT(',', REPLACE(Parametro, ' ', ''), ',') NOT LIKE '%,AuxiliarRSst,%';

-- Mapeo Rol=Área de Logyser Educativo (formato distinto: separado por punto y coma)
UPDATE Config_Parametros
   SET Parametro = REPLACE(Parametro, 'AuxSst=SST;', 'AuxSst=SST; AuxiliarRSst=SST;')
 WHERE Modulo = 'talenthub' AND Seccion = 'LogyserEducativo' AND Concepto = 'Mapeo rol a area'
   AND Parametro NOT LIKE '%AuxiliarRSst=%';

UPDATE Maestro_Menu SET Rol = CONCAT(TRIM(Rol), ', AuxiliarRSst')
 WHERE CONCAT(',', REPLACE(Rol, ' ', ''), ',') REGEXP ',(AuxSst|AuxiliarR),'
   AND CONCAT(',', REPLACE(Rol, ' ', ''), ',') NOT LIKE '%,AuxiliarRSst,%';

UPDATE Maestro_Menu_Asistencia SET Rol = CONCAT(TRIM(Rol), ', AuxiliarRSst')
 WHERE CONCAT(',', REPLACE(Rol, ' ', ''), ',') REGEXP ',(AuxSst|AuxiliarR),'
   AND CONCAT(',', REPLACE(Rol, ' ', ''), ',') NOT LIKE '%,AuxiliarRSst,%';

UPDATE Maestro_Menu_Clientes SET Rol = CONCAT(TRIM(Rol), ', AuxiliarRSst')
 WHERE CONCAT(',', REPLACE(Rol, ' ', ''), ',') REGEXP ',(AuxSst|AuxiliarR),'
   AND CONCAT(',', REPLACE(Rol, ' ', ''), ',') NOT LIKE '%,AuxiliarRSst,%';

UPDATE Maestro_Menu_Contable SET Rol = CONCAT(TRIM(Rol), ', AuxiliarRSst')
 WHERE CONCAT(',', REPLACE(Rol, ' ', ''), ',') REGEXP ',(AuxSst|AuxiliarR),'
   AND CONCAT(',', REPLACE(Rol, ' ', ''), ',') NOT LIKE '%,AuxiliarRSst,%';

UPDATE Maestro_Menu_Servicios SET Rol = CONCAT(TRIM(Rol), ', AuxiliarRSst')
 WHERE CONCAT(',', REPLACE(Rol, ' ', ''), ',') REGEXP ',(AuxSst|AuxiliarR),'
   AND CONCAT(',', REPLACE(Rol, ' ', ''), ',') NOT LIKE '%,AuxiliarRSst,%';

UPDATE Maestro_Menu_Sociodemografica SET Rol = CONCAT(TRIM(Rol), ', AuxiliarRSst')
 WHERE CONCAT(',', REPLACE(Rol, ' ', ''), ',') REGEXP ',(AuxSst|AuxiliarR),'
   AND CONCAT(',', REPLACE(Rol, ' ', ''), ',') NOT LIKE '%,AuxiliarRSst,%';

UPDATE Maestro_Menu_Solicitudes SET Rol = CONCAT(TRIM(Rol), ', AuxiliarRSst')
 WHERE CONCAT(',', REPLACE(Rol, ' ', ''), ',') REGEXP ',(AuxSst|AuxiliarR),'
   AND CONCAT(',', REPLACE(Rol, ' ', ''), ',') NOT LIKE '%,AuxiliarRSst,%';

-- Donde el rol nuevo quedó en dos filas de la misma sección, se deja solo en la de acceso más
-- amplio (la que el código ya usaba), para no llenar el registro de avisos de "rol en dos filas".
-- inventario / Actas: queda en la fila ID 32 (acceso 2); se quita de la ID 35 (acceso 5)
UPDATE Maestro_Menu SET Rol = 'AuxSst' WHERE ID = 35 AND Rol = 'AuxSst, AuxiliarRSst';
-- inventario / ArtÍculos: queda en la fila ID 40 (acceso 4); se quita de la ID 38 (acceso 2)
UPDATE Maestro_Menu SET Rol = 'AuxiliarR, CoordinadorR' WHERE ID = 38 AND Rol = 'AuxiliarR, CoordinadorR, AuxiliarRSst';
-- inventario / DotacionLey: queda en la fila ID 42 (acceso 2); se quita de la ID 45 (acceso 5)
UPDATE Maestro_Menu SET Rol = 'AuxSst' WHERE ID = 45 AND Rol = 'AuxSst, AuxiliarRSst';
-- inventario / Inventario: queda en la fila ID 48 (acceso 2); se quita de la ID 51 (acceso 5)
UPDATE Maestro_Menu SET Rol = 'AuxSst' WHERE ID = 51 AND Rol = 'AuxSst, AuxiliarRSst';
-- inventario / Kardex: queda en la fila ID 54 (acceso 2); se quita de la ID 57 (acceso 5)
UPDATE Maestro_Menu SET Rol = 'AuxSst' WHERE ID = 57 AND Rol = 'AuxSst, AuxiliarRSst';
-- inventario / Solicitudes: queda en la fila ID 60 (acceso 2); se quita de la ID 63 (acceso 5)
UPDATE Maestro_Menu SET Rol = 'AuxSst' WHERE ID = 63 AND Rol = 'AuxSst, AuxiliarRSst';
-- inventario / pendienteRecibir: queda en la fila ID 66 (acceso 2); se quita de la ID 69 (acceso 5)
UPDATE Maestro_Menu SET Rol = 'AuxSst' WHERE ID = 69 AND Rol = 'AuxSst, AuxiliarRSst';
-- inventario / Reportes: queda en la fila ID 174 (acceso 2); se quita de la ID 177 (acceso 5)
UPDATE Maestro_Menu SET Rol = 'AuxSst' WHERE ID = 177 AND Rol = 'AuxSst, AuxiliarRSst';
-- inventario / Historial: queda en la fila ID 180 (acceso 2); se quita de la ID 183 (acceso 5)
UPDATE Maestro_Menu SET Rol = 'AuxSst' WHERE ID = 183 AND Rol = 'AuxSst, AuxiliarRSst';

-- PARTE 2 (usuario): ejecutar DESPUÉS de que el código con AuxiliarRSst esté en producción.
-- Angie Sanguino - 709 queda con el rol nuevo y se quita su otro usuario (- 704, AuxSst),
-- con respaldo previo.
CREATE TABLE IF NOT EXISTS Maestro_Usuarios_respaldo_2026_12_14_angie AS
  SELECT * FROM Maestro_Usuarios WHERE ID = 'Angie Sanguino - 704';
UPDATE Maestro_Usuarios SET Rol = 'AuxiliarRSst' WHERE ID = 'Angie Sanguino - 709' AND Rol = 'AuxiliarR';
DELETE FROM Maestro_Usuarios WHERE ID = 'Angie Sanguino - 704';
