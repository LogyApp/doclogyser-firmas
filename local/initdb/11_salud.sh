#!/bin/bash
# Fase 5 (salud), SOLO en la base local. Se puede ejecutar más de una vez.
#   - Agrega `Fecha Final` a Dynamic_Asistencia (existe en producción; faltaba en el esquema local).
#   - Crea ia_salud: el ÚNICO usuario que puede leer el diagnóstico, y solo esas columnas.
#     No puede leer nombres, cédulas, soportes médicos (Url Incapacidad) ni escribir nada.
#     Si este usuario no existe (p. ej. en producción sin aprobación de Jurídica), la salud
#     queda bloqueada desde MySQL aunque alguien cambie "Habilitar salud" a SI.
#   - Marca en la bitácora las consultas que devolvieron datos de salud.
set -euo pipefail

mysql --default-character-set=utf8mb4 -uroot -p"${MYSQL_ROOT_PASSWORD}" "${MYSQL_DATABASE}" <<SQL
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Dynamic_Asistencia' AND COLUMN_NAME = 'Fecha Final');
SET @sql := IF(@existe = 0, 'ALTER TABLE Dynamic_Asistencia ADD COLUMN \`Fecha Final\` DATE NULL AFTER \`Día\`', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- La incapacidad ficticia dura 4 días desde su fecha.
UPDATE Dynamic_Asistencia SET \`Fecha Final\` = DATE_ADD(\`Día\`, INTERVAL 3 DAY)
WHERE IdAsistencia = 'AS-L-3' AND \`Fecha Final\` IS NULL;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'IA_Bitacora' AND COLUMN_NAME = 'salud');
SET @sql := IF(@existe = 0, 'ALTER TABLE IA_Bitacora ADD COLUMN salud TINYINT(1) NOT NULL DEFAULT 0 COMMENT ''1 si la consulta devolvió datos de salud'' AFTER personas', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

CREATE USER IF NOT EXISTS 'ia_salud'@'%' IDENTIFIED BY '${IA_SALUD_PASSWORD}';
GRANT SELECT (IdAsistencia, Origen, \`Día\`, \`Fecha Final\`, Novedad, \`Cod Diagnostico\`, Diagnostico)
  ON \`${MYSQL_DATABASE}\`.Dynamic_Asistencia TO 'ia_salud'@'%';
GRANT SELECT ON \`${MYSQL_DATABASE}\`.Config_Asistencia TO 'ia_salud'@'%';

-- ia_lectura puede ver la fecha final (no es un dato médico), pero sigue sin diagnóstico.
GRANT SELECT (\`Fecha Final\`) ON \`${MYSQL_DATABASE}\`.Dynamic_Asistencia TO 'ia_lectura'@'%';

UPDATE Config_Parametros
SET Descripcion = 'Permite que el asistente muestre a los líderes el tipo, las fechas y el diagnóstico (código y descripción) de las incapacidades de sus operaciones. Nunca los soportes médicos. Requiere además el usuario de MySQL ia_salud. Debe seguir en NO hasta la aprobación de Jurídica (Ley 1581).'
WHERE Modulo = 'asistente' AND Seccion = 'Datos' AND Concepto = 'Habilitar salud';

FLUSH PRIVILEGES;
SQL
