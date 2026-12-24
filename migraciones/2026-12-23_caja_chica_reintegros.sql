-- Caja Chica: el flujo de caja se agrupa por Reintegros (pedido de William, 2026-12-23).
-- Cada gasto queda amarrado al reintegro con el que se recupera (Dynamic_gastos.idreintegro):
--   * Los gastos nuevos quedan "En curso" (idreintegro NULL).
--   * Al solicitar un reintegro, todos los gastos "En curso" de esa caja quedan amarrados a él.
--   * El valor del reintegro = lo gastado - lo ya reintegrado (base autorizada - saldo del responsable).
--     Ya no depende del 60% de uso. Los gastos "No aplica" no cuentan.
-- Se puede ejecutar más de una vez.

-- 1. Columna idreintegro en Dynamic_gastos (solo si no existe)
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Dynamic_gastos' AND COLUMN_NAME = 'idreintegro');
SET @sql := IF(@existe = 0,
  'ALTER TABLE Dynamic_gastos ADD COLUMN idreintegro varchar(36) NULL DEFAULT NULL AFTER idperiodo, ADD KEY idx_dg_idreintegro (idreintegro)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 2. Respaldo de los reintegros antes de corregir su valor
CREATE TABLE IF NOT EXISTS Dynamic_gastos_reintegro_respaldo_20261223 AS SELECT * FROM Dynamic_gastos_reintegro;

-- 3. Datos existentes: los gastos registrados antes de la solicitud de un reintegro de su caja
--    quedan amarrados a ese reintegro (si hay varios, al primero que se solicitó después del gasto).
--    fecha_registro de las dos tablas usa el mismo reloj, por eso se comparan entre sí.
UPDATE Dynamic_gastos g
  JOIN Dynamic_gastos_periodo p ON p.idperiodo = g.idperiodo
   SET g.idreintegro = (
     SELECT r.idreintegro FROM Dynamic_gastos_reintegro r
      WHERE r.idresponsable = p.idresponsable AND r.fecha_registro >= g.fecha_registro
      ORDER BY r.fecha_registro ASC LIMIT 1)
 WHERE g.idreintegro IS NULL
   AND EXISTS (SELECT 1 FROM Dynamic_gastos_reintegro r2
                WHERE r2.idresponsable = p.idresponsable AND r2.fecha_registro >= g.fecha_registro);

-- 4. El reintegro de prueba de la caja 17 (aprobado por $1.000.000 con la regla del 60%) pasa a valer
--    la suma de sus gastos amarrados que cuentan (sin "No aplica"). Solo si aún tiene el valor anterior.
UPDATE Dynamic_gastos_reintegro r
   SET r.valor = (SELECT COALESCE(SUM(g.valor), 0) FROM Dynamic_gastos g
                   WHERE g.idreintegro = r.idreintegro
                     AND g.valida_operacion <> 'No aplica' AND g.valida_contable <> 'No aplica'),
       r.observaciones_aprobador = CONCAT_WS(' ', r.observaciones_aprobador,
         '[2026-12-23] Valor corregido de $1.000.000 a la suma de sus gastos (cambio a reintegros por gastos).')
 WHERE r.idreintegro = 'aca15146-75c7-466d-a1f9-b001202b186d'
   AND r.valor = 1000000.00;

-- 5. Textos del menú: el Flujo de Caja ahora se agrupa por reintegro
UPDATE Maestro_Menu
   SET Descripcion = REPLACE(Descripcion, 'Todos los gastos de las cajas con filtros,', 'Gastos de las cajas agrupados por reintegro, con filtros,')
 WHERE Modulo = 'contabilidad' AND Seccion = 'Caja_Flujo'
   AND Descripcion LIKE '%Todos los gastos de las cajas con filtros,%';

UPDATE Maestro_Menu
   SET Descripcion = REPLACE(Descripcion, 'Solicitud y aprobación de reintegros de caja', 'Solicitud y aprobación de reintegros de caja; el valor es lo gastado por la caja')
 WHERE Modulo = 'contabilidad' AND Seccion = 'Caja_Reintegros'
   AND Descripcion NOT LIKE '%lo gastado por la caja%';

-- 6. Verificación
SELECT r.idreintegro, m.numero_caja, r.estado, r.valor,
       (SELECT COUNT(*) FROM Dynamic_gastos g WHERE g.idreintegro = r.idreintegro) AS gastos_amarrados
  FROM Dynamic_gastos_reintegro r JOIN Maestro_responsablegastos m ON m.idresponsable = r.idresponsable;
SELECT COUNT(*) AS gastos_en_curso FROM Dynamic_gastos WHERE idreintegro IS NULL;
