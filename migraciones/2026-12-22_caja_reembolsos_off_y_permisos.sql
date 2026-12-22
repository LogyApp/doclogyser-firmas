-- Caja Operativa:
-- 1) Se retira la subpestaña Reembolsos (los trabajadores ya no solicitan reembolsos; los responsables
--    registran el gasto y el trabajador firma). Antes de borrar sus filas de Maestro_Menu se guarda copia.
-- 2) Quién crea, edita y elimina responsables de caja pasa a Config_Parametros.
-- Se puede ejecutar más de una vez.

CREATE TABLE IF NOT EXISTS Maestro_Menu_bk_20261222_caja_reembolsos AS
  SELECT * FROM Maestro_Menu WHERE Modulo = 'contabilidad' AND Seccion = 'Caja_Reembolsos';

DELETE FROM Maestro_Menu WHERE Modulo = 'contabilidad' AND Seccion = 'Caja_Reembolsos';

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'contabilidad', 'Caja Operativa', 'Roles que pueden crear y editar responsables de caja', 'Rol', 'Sistema, Contabilidad',
       'Roles que crean, editan (botón ✏️) y eliminan responsables de caja en Contabilidad › Caja Operativa › Responsables. Lista separada por coma; si no existe la fila se usa Sistema, Contabilidad.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
   WHERE Modulo = 'contabilidad' AND Seccion = 'Caja Operativa' AND Concepto = 'Roles que pueden crear y editar responsables de caja'
);

-- 3) Responsables pasa a ser la lista de cajas (se abre cada caja para registrar gastos) y va primero;
--    Flujo de Caja pasa a ser la lista de todos los gastos.
UPDATE Maestro_Menu
   SET Orden = 10,
       Descripcion = REPLACE(Descripcion, SUBSTRING_INDEX(Descripcion, ' Acceso ', 1),
                     'Caja Operativa › Responsables: Cajas por responsable con saldos de la quincena; al abrir una caja se registran y validan sus gastos.')
 WHERE Modulo = 'contabilidad' AND Seccion = 'Caja_Responsables';
UPDATE Maestro_Menu
   SET Orden = 11,
       Descripcion = REPLACE(Descripcion, SUBSTRING_INDEX(Descripcion, ' Acceso ', 1),
                     'Caja Operativa › Flujo de Caja: Todos los gastos de las cajas con filtros, validación de operación y contable, y firmas.')
 WHERE Modulo = 'contabilidad' AND Seccion = 'Caja_Flujo';
