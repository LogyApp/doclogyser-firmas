-- Borra las bitácoras viejas (anteriores a la Auditoría de cambios), por decisión de William del 2026-12-16
-- (opción 2: primero se guardan en un archivo y luego se borran).
--
-- EJECUTAR SOLO cuando Sistema_Tareas_Programadas tenga la tarea 'archivo_logueos_legado' con Resumen 'OK ...'
-- y el número de filas de cada archivo coincida con la tabla:
--   SELECT Fecha, Resumen FROM Sistema_Tareas_Programadas WHERE Tarea = 'archivo_logueos_legado';
-- El archivo queda en gs://logyser-auditoria-archivo/logueo_legado/ (un .jsonl.gz por tabla, una fila por línea).
-- Al 2026-12-16: Dynamic_Logueo_Servicios_Hist 101.325 filas (44,2 MB); Dynamic_Logueo_Trabajadores_Hist 17.425 filas (10,6 MB).
-- Se puede ejecutar más de una vez.

DROP TABLE IF EXISTS Desplegables.Dynamic_Logueo_Servicios_Hist;
DROP TABLE IF EXISTS Desplegables.Dynamic_Logueo_Trabajadores_Hist;
