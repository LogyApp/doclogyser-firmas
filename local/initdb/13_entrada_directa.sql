SET NAMES utf8mb4;
-- Entrada directa de los líderes al asistente, sin enlace por correo. SOLO base LOCAL.
-- Se puede ejecutar más de una vez.
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'asistente', 'Acceso', 'Verificación por correo', '', 'NO',
       'SI: el asistente se activa con un enlace que llega al correo registrado del usuario. NO: el líder entra directo desde la plataforma con su usuario, sin correo (solo los roles de "Roles con acceso al asistente"). Si se deja vacío o no existe, se pide el correo.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'asistente' AND Seccion = 'Acceso' AND Concepto = 'Verificación por correo');
