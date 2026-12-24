-- Caja Chica: valor máximo permitido por gasto individual (por defecto $100.000).
-- Fecha: 2026-12-23
-- Se puede ejecutar más de una vez (idempotente).

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'contabilidad', 'Caja Operativa', 'Valor máximo permitido por gasto', 'Número', '100000',
       'Valor máximo en pesos permitido al registrar o editar un gasto individual de Caja Chica. 0: sin límite. Vacío: 100000.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros cp
   WHERE cp.Modulo = 'contabilidad'
     AND cp.Seccion = 'Caja Operativa'
     AND cp.Concepto = 'Valor máximo permitido por gasto'
);
