#!/bin/bash
# Usuarios de MySQL del asistente, SOLO en la base local.
#   ia_lectura  : únicamente SELECT sobre las tablas de negocio que usan sus herramientas.
#   ia_registro : escribe solo en las tablas IA_* del asistente (se le dan permisos al crearlas, fase 1).
set -euo pipefail

mysql --default-character-set=utf8mb4 -uroot -p"${MYSQL_ROOT_PASSWORD}" "${MYSQL_DATABASE}" <<SQL
CREATE USER IF NOT EXISTS 'ia_lectura'@'%' IDENTIFIED BY '${IA_LECTURA_PASSWORD}';
CREATE USER IF NOT EXISTS 'ia_registro'@'%' IDENTIFIED BY '${IA_REGISTRO_PASSWORD}';

GRANT SELECT ON \`${MYSQL_DATABASE}\`.Maestro_Usuarios    TO 'ia_lectura'@'%';
GRANT SELECT ON \`${MYSQL_DATABASE}\`.Maestro_Operaciones TO 'ia_lectura'@'%';
GRANT SELECT ON \`${MYSQL_DATABASE}\`.Maestro_Menu        TO 'ia_lectura'@'%';
GRANT SELECT ON \`${MYSQL_DATABASE}\`.Config_Parametros   TO 'ia_lectura'@'%';

FLUSH PRIVILEGES;
SQL
