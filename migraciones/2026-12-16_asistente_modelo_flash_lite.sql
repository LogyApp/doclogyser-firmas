SET NAMES utf8mb4;
-- Logy: modelo gemini-3.1-flash-lite. gemini-3.5-flash respondía 503 ("alta demanda") o tardaba más
-- de 18 s el 2026-12-16; flash-lite respondió las consultas del modo global en ~10 s.
-- Para volver al anterior: Parametro = 'gemini-3.5-flash'. Se puede ejecutar más de una vez.
UPDATE Config_Parametros
   SET Parametro = 'gemini-3.1-flash-lite'
 WHERE Modulo = 'asistente' AND Seccion = 'Modelo' AND Concepto = 'Modelo Gemini'
   AND Parametro = 'gemini-3.5-flash';
