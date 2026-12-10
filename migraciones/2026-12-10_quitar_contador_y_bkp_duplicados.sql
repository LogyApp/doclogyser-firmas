-- Limpieza confirmada por William el 2026-12-10. Se puede ejecutar más de una vez.
--
-- 1. Columnas Contador y Contador2 de Dynamic_Registro_Asistencia: vacías en las 15.503 filas
--    (revisado el 2026-12-10), sin uso en el código, triggers, vistas ni procedimientos.
--    Como estaban vacías, no se pierde ningún dato.
-- 2. bkp_maestro_doc_duplicados_20261202 (45.527 filas, 17,5 MB): copia de respaldo tomada al borrar los
--    duplicados de Maestro_docTrabajador el 2026-12-02. Pasaron 8 días sin problemas.

SET @sql = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = 'Desplegables'
                         AND TABLE_NAME = 'Dynamic_Registro_Asistencia' AND COLUMN_NAME = 'Contador'),
             'ALTER TABLE Desplegables.Dynamic_Registro_Asistencia DROP COLUMN Contador', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @sql = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = 'Desplegables'
                         AND TABLE_NAME = 'Dynamic_Registro_Asistencia' AND COLUMN_NAME = 'Contador2'),
             'ALTER TABLE Desplegables.Dynamic_Registro_Asistencia DROP COLUMN Contador2', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

DROP TABLE IF EXISTS Desplegables.bkp_maestro_doc_duplicados_20261202;
