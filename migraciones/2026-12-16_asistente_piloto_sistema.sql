SET NAMES utf8mb4;
-- Logy: piloto solo con el rol Sistema.
-- La identidad sale del enlace de la página (?usuario=), sin inicio de sesión; el rol decide si
-- puede usar el asistente ("Roles con acceso al asistente"). Para abrirlo a los líderes, cambiar
-- ese parámetro a: Lider, Lider 1, Lider 2, Lider 3 (o los roles que se decidan).
-- Se puede ejecutar más de una vez: solo cambia la fila si aún tiene el valor inicial de los líderes.
UPDATE Config_Parametros
   SET Parametro = 'Sistema',
       Descripcion = 'Roles que pueden usar el chat del asistente IA (separados por coma). Piloto: solo Sistema. Para abrirlo a los líderes: Lider, Lider 1, Lider 2, Lider 3. Vacío: nadie usa el chat.'
 WHERE Modulo = 'asistente' AND Seccion = 'Acceso' AND Concepto = 'Roles con acceso al asistente'
   AND Parametro = 'Lider, Lider 1, Lider 2, Lider 3';
