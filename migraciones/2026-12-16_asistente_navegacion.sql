SET NAMES utf8mb4;
-- Logy: navegación entre pestañas. Logy puede abrirle al usuario una pestaña de su menú
-- (Maestro_Menu según su rol); no modifica datos. Se puede ejecutar más de una vez.
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'asistente', 'Acceso', 'Navegación entre pestañas', '', 'SI',
       'SI: cuando el usuario se lo pide, Logy le abre una pestaña de la plataforma, solo entre las que su rol tiene en el menú (Maestro_Menu), y el panel sigue abierto con la conversación. No modifica datos. NO o vacío: Logy solo explica dónde está cada pestaña.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'asistente' AND Seccion = 'Acceso' AND Concepto = 'Navegación entre pestañas');
