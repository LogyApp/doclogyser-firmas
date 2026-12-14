-- Usuario dedicado para la aplicación (app_logyser) + blindaje de Auditoria_Cambios
-- Fecha: 2026-12-14
--
-- Objetivo:
--   1. Reemplazar el uso de `root` en la aplicación por un usuario propio (`app_logyser`)
--      con solo permisos de lectura y escritura de datos (SELECT, INSERT, UPDATE, DELETE)
--      sobre `Desplegables.*`, sin permisos DDL (CREATE, ALTER, DROP, TRIGGER, SUPER, GRANT).
--   2. Garantizar a nivel de base de datos que `Auditoria_Cambios` sea solo para agregar
--      y leer (append-only): ningún usuario puede hacer UPDATE y `app_logyser` tampoco
--      puede hacer DELETE ni quitar los triggers.
--
-- Nota de seguridad:
--   La contraseña NO se guarda en este archivo. Antes de ejecutar los GRANT por primera vez,
--   crear el usuario con una contraseña aleatoria fuerte:
--     CREATE USER IF NOT EXISTS 'app_logyser'@'%'
--       IDENTIFIED WITH mysql_native_password BY '<CONTRASEÑA_FUERTE>';
--
-- Retención mensual (src/services/auditoriaOperacion.js):
--   Solo `root` o un usuario dedicado `retencion_auditoria` puede borrar registros antiguos
--   ya archivados en Cloud Storage. La primera retención ocurrirá en diciembre de 2027.

-- 1. Permisos mínimos para el usuario de la aplicación
GRANT SELECT, INSERT, UPDATE, DELETE ON `Desplegables`.* TO 'app_logyser'@'%';
FLUSH PRIVILEGES;

-- 2. Triggers de inmutabilidad en Auditoria_Cambios
DELIMITER $$

DROP TRIGGER IF EXISTS `trg_auditoria_cambios_no_update`$$
CREATE TRIGGER `trg_auditoria_cambios_no_update`
BEFORE UPDATE ON `Auditoria_Cambios`
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000'
    SET MESSAGE_TEXT = 'Auditoria_Cambios es inmutable: no se permite UPDATE';
END$$

DROP TRIGGER IF EXISTS `trg_auditoria_cambios_no_delete`$$
CREATE TRIGGER `trg_auditoria_cambios_no_delete`
BEFORE DELETE ON `Auditoria_Cambios`
FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) NOT IN ('root', 'retencion_auditoria') THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'Auditoria_Cambios es de solo agregar: el usuario de la app no puede borrar registros';
  END IF;
END$$

DELIMITER ;
