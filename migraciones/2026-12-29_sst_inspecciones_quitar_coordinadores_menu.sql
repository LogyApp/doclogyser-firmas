-- Quita Coordinador y CoordinadorR de la subpestaña Inspección Ambiental (Maestro_Menu).
-- Los coordinadores firman por el enlace de WhatsApp, sin entrar al módulo.
-- Cuando se autorice que hagan inspecciones, se agregan de nuevo aquí y en
-- Config_Parametros 'Roles que pueden registrar inspecciones SST'.
-- Se puede ejecutar más de una vez.

UPDATE Maestro_Menu SET Rol = 'AuxSst, AuxiliarRSst'
 WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Ambiental' AND Acceso = 2
   AND Rol = 'AuxSst, AuxiliarRSst, CoordinadorR';

UPDATE Maestro_Menu SET Rol = 'AnaSst'
 WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Ambiental' AND Acceso = 3
   AND Rol = 'AnaSst, Coordinador';
