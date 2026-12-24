-- Caja Chica: ajuste del parámetro de tope de gasto (pasa a ser umbral de alerta/filtro, sin bloqueo)
-- y roles que ven el filtro de gastos superiores al tope en Flujo de Caja.
-- Fecha: 2026-12-24
-- Se puede ejecutar más de una vez (idempotente).

UPDATE Config_Parametros
   SET Descripcion = 'Umbral en pesos para resaltar y filtrar gastos de Caja Chica en Flujo de Caja (no bloquea el registro). 0: desactiva el filtro. Vacío: 100000.'
 WHERE Modulo = 'contabilidad'
   AND Seccion = 'Caja Operativa'
   AND Concepto = 'Valor máximo permitido por gasto';

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'contabilidad', 'Caja Operativa', 'Roles que ven filtro de gastos superiores al tope', 'Lista', 'Contabilidad, Subgerente, Sistema',
       'Roles de Maestro_Usuarios que ven en Flujo de Caja el filtro rápido de gastos que superan el valor umbral configurado. Vacío: Contabilidad, Subgerente, Sistema.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros cp
   WHERE cp.Modulo = 'contabilidad'
     AND cp.Seccion = 'Caja Operativa'
     AND cp.Concepto = 'Roles que ven filtro de gastos superiores al tope'
);
