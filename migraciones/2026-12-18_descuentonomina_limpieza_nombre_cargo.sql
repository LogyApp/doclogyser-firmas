-- Dynamic_descuentonomina: limpieza de nombre y cargo en autorizaciones creadas desde LogySign.
-- LogySign guardaba el trabajador como "CÉDULA ** NOMBRE" (439 registros) y 13 de septiembre quedaron sin cargo.
-- Ya ejecutada el 2026-12-18 (respaldo previo en Respaldo_descuentonomina_20261218). Se puede ejecutar de nuevo.

CREATE TABLE IF NOT EXISTS Respaldo_descuentonomina_20261218 AS
SELECT id_descuento, identificacion, nombre_trabajador, cargo, NOW() AS respaldado_en
  FROM Dynamic_descuentonomina
 WHERE nombre_trabajador LIKE '%**%' OR nombre_trabajador LIKE '%<%' OR cargo IS NULL OR cargo = '';

UPDATE Dynamic_descuentonomina d
  JOIN `Maestro_Vinculación` v ON v.`Identificación` = d.identificacion
   SET d.cargo = v.Cargo
 WHERE (d.cargo IS NULL OR d.cargo = '') AND v.Cargo IS NOT NULL AND v.Cargo <> '';

UPDATE Dynamic_descuentonomina
   SET nombre_trabajador = TRIM(REPLACE(SUBSTRING(nombre_trabajador, LOCATE('**', nombre_trabajador) + 2), '<', ' '))
 WHERE nombre_trabajador LIKE '%**%';
