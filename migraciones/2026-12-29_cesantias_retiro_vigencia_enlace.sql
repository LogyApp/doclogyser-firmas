-- Vigencia del enlace "Autorizar cesantías" que recibe el trabajador que se retira.
-- Antes era fijo en el código (120 horas = 5 días). Se puede ejecutar más de una vez.
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'nomina', 'Cesantias', 'Días de vigencia del enlace de autorización de cesantías por retiro', 'Número', '30',
       'Días que dura el enlace del correo de retiro para que el trabajador autorice o solicite sus cesantías. Al enviar o reenviar el correo, si al enlace le queda menos de la mitad de este tiempo, se crea uno nuevo con el tiempo completo. Si se deja vacía o la fila no existe, dura 5 días.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
  WHERE Modulo = 'nomina' AND Seccion = 'Cesantias' AND Concepto = 'Días de vigencia del enlace de autorización de cesantías por retiro'
);
