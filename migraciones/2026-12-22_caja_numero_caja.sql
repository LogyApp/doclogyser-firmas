-- Caja Operativa: número de caja menor de cada responsable (lista "Control cajas menores 2026" de Contabilidad).
-- El CO no se guarda: la pantalla lo toma de Maestro_Operaciones.`CODIGO CO SIESA` según la operación.
-- Se puede ejecutar más de una vez.

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_responsablegastos' AND COLUMN_NAME = 'numero_caja');
SET @sql := IF(@existe = 0,
  'ALTER TABLE Maestro_responsablegastos ADD COLUMN numero_caja INT NULL AFTER idresponsable',
  'SELECT ''numero_caja ya existe''');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- Números de la lista de Contabilidad (la caja de Cedi Yumbo queda como 17: en la lista venía repetido el 18).
-- Se identifica cada caja por su idresponsable (sin datos personales en el repositorio).
UPDATE Maestro_responsablegastos r
  JOIN (
    SELECT 'e6af87e7-763d-456c-be08-1988acce3d27' AS idr, 1 AS n UNION ALL
    SELECT '1361760c-4078-4dc2-8773-ce38da9b9a18', 2 UNION ALL
    SELECT 'a1257395-8446-43bc-800d-c0734a0bb85e', 3 UNION ALL
    SELECT '2583078a-829a-4a8a-b7f5-111aec003366', 4 UNION ALL
    SELECT '398d2739-080c-4c83-a73c-720819dd9c17', 5 UNION ALL
    SELECT '24163bfa-d618-4f16-ad10-0adfc25de8ee', 6 UNION ALL
    SELECT '5eb56964-2567-41e3-ad1f-8fc6db5d1bbd', 7 UNION ALL
    SELECT '2009de8b-2ff2-4839-a04b-14ca25047bb7', 8 UNION ALL
    SELECT 'bbdda062-ab4e-4882-b7bb-42cd23cac5aa', 9 UNION ALL
    SELECT '9a6a38ec-2ac0-40bb-ae63-2307749b1704', 10 UNION ALL
    SELECT '1653f28d-bd27-490d-bab4-4ddb23c880d6', 11 UNION ALL
    SELECT '60a3d8af-4e34-4532-b94b-02ae2bcddac2', 12 UNION ALL
    SELECT 'a1d39ae8-bbd5-4244-94b8-977a06329dca', 13 UNION ALL
    SELECT '6b98f583-ada9-4dea-ab20-d8efda902854', 14 UNION ALL
    SELECT '9e16c074-01fd-4713-9aa6-ceed67510b4b', 15 UNION ALL
    SELECT 'ac4d52b3-5156-48ba-a1de-bd0b138fc7fd', 16 UNION ALL
    SELECT 'ab28a635-5a2a-4516-9991-d584f5546400', 17 UNION ALL
    SELECT '24d11e41-ea3f-4c29-b648-74db688a8f87', 18
  ) l ON l.idr = r.idresponsable
   SET r.numero_caja = l.n
 WHERE r.numero_caja IS NULL;
