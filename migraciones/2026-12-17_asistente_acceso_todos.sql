SET NAMES utf8mb4;
-- Logy: abrir el chat a todos los usuarios (cualquier rol asignado), entrando por el enlace ?usuario=.
-- Requiere el código que entiende "Todos" en rolConAcceso (src/services/asistente/config.js).
-- Para volver al piloto: cambiar Parametro a 'Sistema'.
-- Se puede ejecutar más de una vez: solo cambia la fila si aún tiene el valor del piloto.
UPDATE Config_Parametros
   SET Parametro = 'Todos',
       Descripcion = 'Roles que pueden usar el chat del asistente IA (separados por coma). Todos (o *): cualquier usuario con un rol asignado. Piloto: Sistema. Vacío: nadie usa el chat.'
 WHERE Modulo = 'asistente' AND Seccion = 'Acceso' AND Concepto = 'Roles con acceso al asistente'
   AND Parametro = 'Sistema';
