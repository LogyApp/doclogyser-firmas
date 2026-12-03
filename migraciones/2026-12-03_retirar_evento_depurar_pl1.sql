-- Retira el evento evt_depurar_pl1_servicios y el procedimiento DepurarPL1Servicios.
-- Su trabajo pasó al código (src/services/placasDepuracion.js, 21:00 hora de Colombia), que además
-- unifica las placas repetidas en vez de fallar con el índice único uq_placa_nit (fallaba desde abril de 2026).
-- EJECUTAR SOLO DESPUÉS de que el código esté en producción y William lo confirme.
-- Respaldo de las definiciones: migraciones/respaldos/2026-12-03_respaldo_evento_depurar_pl1.sql
-- Se puede ejecutar más de una vez.

DROP EVENT IF EXISTS Desplegables.evt_depurar_pl1_servicios;
DROP PROCEDURE IF EXISTS Desplegables.DepurarPL1Servicios;
