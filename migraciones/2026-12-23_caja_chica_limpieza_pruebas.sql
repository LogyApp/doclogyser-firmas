-- Caja Chica: limpieza de los datos de prueba para empezar las pruebas del flujo por reintegros
-- (confirmado por William el 2026-12-23). Se conservan responsables (Maestro_responsablegastos)
-- y proveedores (Maestro_proveedorcompra).
-- 1) Guarda una copia de cada tabla (tablas _respaldo_20261223b).
-- 2) Borra solo lo registrado ANTES del 2026-12-23 13:45, así que si se vuelve a ejecutar
--    no toca los datos nuevos. La quincena actual de cada caja se vuelve a crear sola al abrir Caja Chica.
-- Los soportes en Cloud Storage (Caja_Operativa/...) no se borran.
-- Se puede ejecutar más de una vez.

-- 1. Respaldo
CREATE TABLE IF NOT EXISTS Dynamic_gastos_respaldo_20261223b           AS SELECT * FROM Dynamic_gastos;
CREATE TABLE IF NOT EXISTS Dynamic_gasto_trabajador_respaldo_20261223b AS SELECT * FROM Dynamic_gasto_trabajador;
CREATE TABLE IF NOT EXISTS Dynamic_gastos_reintegro_respaldo_20261223b AS SELECT * FROM Dynamic_gastos_reintegro;
CREATE TABLE IF NOT EXISTS Dynamic_gastos_periodo_respaldo_20261223b   AS SELECT * FROM Dynamic_gastos_periodo;

-- 2. Borrado de los datos de prueba
DELETE FROM Dynamic_gasto_trabajador WHERE fecha_registro < '2026-12-23 13:45:00';
DELETE FROM Dynamic_gastos           WHERE fecha_registro < '2026-12-23 13:45:00';
DELETE FROM Dynamic_gastos_reintegro WHERE fecha_registro < '2026-12-23 13:45:00';
DELETE FROM Dynamic_gastos_periodo   WHERE fecha_registro < '2026-12-23 13:45:00';

-- 3. Verificación: quedan 0 filas antiguas y los respaldos con los conteos anteriores
SELECT 'gastos' AS tabla, (SELECT COUNT(*) FROM Dynamic_gastos) AS quedan, (SELECT COUNT(*) FROM Dynamic_gastos_respaldo_20261223b) AS respaldo
UNION ALL SELECT 'gasto_trabajador', (SELECT COUNT(*) FROM Dynamic_gasto_trabajador), (SELECT COUNT(*) FROM Dynamic_gasto_trabajador_respaldo_20261223b)
UNION ALL SELECT 'reintegros', (SELECT COUNT(*) FROM Dynamic_gastos_reintegro), (SELECT COUNT(*) FROM Dynamic_gastos_reintegro_respaldo_20261223b)
UNION ALL SELECT 'periodos', (SELECT COUNT(*) FROM Dynamic_gastos_periodo), (SELECT COUNT(*) FROM Dynamic_gastos_periodo_respaldo_20261223b)
UNION ALL SELECT 'responsables (no se borran)', (SELECT COUNT(*) FROM Maestro_responsablegastos), NULL
UNION ALL SELECT 'proveedores (no se borran)', (SELECT COUNT(*) FROM Maestro_proveedorcompra), NULL;
