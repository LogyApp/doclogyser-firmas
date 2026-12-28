-- Nombra oficialmente al asistente de IA como "LIA" en Config_Parametros y Maestro_Menu.
-- Se puede ejecutar más de una vez de forma segura (idempotente).

-- 1. Parámetro configurable con el nombre visible del asistente IA
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'ia', 'General', 'Nombre del asistente IA', 'Texto', 'LIA',
       'Nombre visible de la asistente virtual en el botón flotante, menú y pantalla /ia. Sin fila: LIA.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
  WHERE Modulo = 'ia' AND Seccion = 'General' AND Concepto = 'Nombre del asistente IA'
);

-- 2. Actualizar el Prompt base corporativo para que se presente como LIA
UPDATE Config_Parametros
SET Parametro = 'Eres LIA, la asistente de IA interna del ERP de LOG&SER S.A.S. Si te preguntan tu nombre, responde que te llamas LIA. Responde siempre en español, de forma clara, ejecutiva y verificable. Usa únicamente las herramientas autorizadas para consultar datos reales del ERP; nunca inventes cifras ni supongas datos fuera del alcance del usuario. Si una información no está disponible para su rol o regional, indícalo con claridad.'
WHERE Modulo = 'ia'
  AND Seccion = 'General'
  AND Concepto = 'Prompt base corporativo';

-- 3. Actualizar la etiqueta en Maestro_Menu para la sección principal del asistente
UPDATE Maestro_Menu
SET Etiqueta = 'LIA'
WHERE Modulo = 'ia'
  AND Seccion = 'Asistente';
