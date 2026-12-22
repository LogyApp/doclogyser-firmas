-- Caja Operativa pasa a llamarse "Caja Chica" (pedido de Contabilidad).
-- Solo cambia textos visibles (descripciones). Se conservan las claves que usa el código:
-- Maestro_Menu.Seccion (Caja_*), Config_Parametros.Seccion = 'Caja Operativa', la ruta /cajaoperativa y las tablas.
-- Se puede ejecutar más de una vez.

UPDATE Maestro_Menu
   SET Descripcion = REPLACE(Descripcion, 'Caja Operativa', 'Caja Chica')
 WHERE Modulo = 'contabilidad' AND Seccion LIKE 'Caja\_%' AND Descripcion LIKE '%Caja Operativa%';

UPDATE Config_Parametros
   SET Descripcion = REPLACE(Descripcion, 'Caja Operativa', 'Caja Chica')
 WHERE Modulo = 'contabilidad' AND Seccion = 'Caja Operativa' AND Descripcion LIKE '%Caja Operativa%';
