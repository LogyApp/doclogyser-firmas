SET NAMES utf8mb4;
-- Logy: puede cambiar el color y el modo (claro/oscuro) de su propio panel cuando el usuario se lo pida.
-- Solo agrega una fila de Config_Parametros (Modulo = 'asistente'). Se puede ejecutar más de una vez.
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'asistente', 'Acceso', 'Logy puede cambiar su apariencia', '', 'SI',
       'SI: el usuario puede pedirle a Logy otro color o el modo claro/oscuro de su panel (solo cambia el chat de esa persona en su navegador; no toca datos ni la plataforma). NO o vacío: el panel conserva los colores corporativos.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'asistente' AND Seccion = 'Acceso' AND Concepto = 'Logy puede cambiar su apariencia');
