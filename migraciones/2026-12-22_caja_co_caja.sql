-- Caja Operativa: CO propio de la caja menor cuando es distinto al de su operación.
-- Ej.: la caja de Administración (Antioquia) usa el CO 100 en SIESA, aunque la operación
-- "Administracion" tiene el CO 901 para todo lo demás. Si queda vacío, se usa el CO de la operación.
-- Se puede ejecutar más de una vez.

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_responsablegastos' AND COLUMN_NAME = 'co_caja');
SET @sql := IF(@existe = 0,
  'ALTER TABLE Maestro_responsablegastos ADD COLUMN co_caja VARCHAR(10) NULL AFTER numero_caja',
  'SELECT ''co_caja ya existe''');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- Caja 1 (Administración, Antioquia): CO 100.
UPDATE Maestro_responsablegastos
   SET co_caja = '100'
 WHERE idresponsable = 'e6af87e7-763d-456c-be08-1988acce3d27' AND co_caja IS NULL;
