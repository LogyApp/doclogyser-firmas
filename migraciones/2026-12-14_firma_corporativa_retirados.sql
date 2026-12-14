-- Maestro_firma_corporativa: quitar personal retirado y alinear Trabajador con Maestro_Segmentación.
-- Sin datos personales en el archivo: todo se resuelve contra Maestro_Segmentación.
-- Se puede ejecutar más de una vez.

-- 1. Trabajador con texto distinto al de Maestro_Segmentación (misma cédula, Activo).
--    Caso encontrado: un nombre escrito con letras griegas que se ven iguales a las latinas.
UPDATE Maestro_firma_corporativa f
  JOIN `Maestro_Segmentación` s
    ON s.`Identificación` = f.Identificacion AND s.Estado = 'Activo'
   SET f.Trabajador = s.Trabajador
 WHERE f.Trabajador <> s.Trabajador;

-- 2. Personal retirado: la cédula está Retirado en Maestro_Segmentación y no tiene ningún registro Activo.
--    Respaldo previo en Maestro_firma_corporativa_respaldo_2026_12_14.
CREATE TABLE IF NOT EXISTS Maestro_firma_corporativa_respaldo_2026_12_14 AS
SELECT f.* FROM Maestro_firma_corporativa f
 WHERE EXISTS (SELECT 1 FROM `Maestro_Segmentación` s
                WHERE s.`Identificación` = f.Identificacion AND s.Estado = 'Retirado')
   AND NOT EXISTS (SELECT 1 FROM `Maestro_Segmentación` s
                    WHERE s.`Identificación` = f.Identificacion AND s.Estado = 'Activo');

DELETE f FROM Maestro_firma_corporativa f
  JOIN Maestro_firma_corporativa_respaldo_2026_12_14 r ON r.Identificacion = f.Identificacion;
