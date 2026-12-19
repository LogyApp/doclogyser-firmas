-- ============================================================================
-- Limpieza total de Autorizaciones de Descuento Anticipadas + traslado de la
-- pestaña Autorizaciones de Descuento de Cloud Docs a Nómina (enseguida de
-- Informes Disciplinarios).
-- Autorizado expresamente por William el 2026-12-18 tras revisión con Jurídica.
--
-- RESPALDO VERIFICADO EN CLOUD STORAGE ANTES DE BORRAR:
--   gs://logyser-auditoria-archivo/respaldos_descuentos_anticipados_2026-12-18/
--   - bd/Dynamic_descuentonomina_anticipadas.jsonl.gz      (445 filas)
--   - bd/Maestro_docTrabajador_anticipadas.jsonl.gz        (437 filas vinculadas)
--   - bd/Maestro_Plantillas_anticipadas.jsonl.gz           (2 plantillas)
--   - bd/Dynamic_Logysign_id_descuento_auto.jsonl.gz       (484 referencias)
--   - bd/manifest.json
--   - pdfs/*.pdf                                           (437 PDFs movidos desde talenthub_central)
--
-- Idempotente: puede ejecutarse más de una vez sin error.
-- ============================================================================

-- 1. Desvincular referencias en Dynamic_Logysign
UPDATE `Dynamic_Logysign`
SET `id_descuento_auto` = NULL
WHERE `id_descuento_auto` IS NOT NULL;

-- 2. Eliminar de Maestro_docTrabajador las filas vinculadas por recurso a autorizaciones
--    Anticipadas (las 437 filas históricas vinculadas por Doc/Url fueron eliminadas por PK
--    en el mismo proceso tras respaldarlas en gs://logyser-auditoria-archivo/...).
DELETE m
FROM `Maestro_docTrabajador` m
INNER JOIN `Dynamic_descuentonomina` d
  ON m.`recurso` = d.`id_descuento`
WHERE d.`tipo_descuento` = 'Anticipada';

-- 3. Eliminar todos los registros de Autorización de Descuento Anticipada
DELETE FROM `Dynamic_descuentonomina`
WHERE `tipo_descuento` = 'Anticipada';

-- 4. Eliminar las plantillas de descuento anticipado en Maestro_Plantillas
--    (se conserva únicamente 'descuento_especifico')
DELETE FROM `Maestro_Plantillas`
WHERE `nombre_proceso` IN ('descuento_anticipado', 'descuento_especifico_anticipada');

-- 5. Trasladar la pestaña DescuentoNomina en Maestro_Menu de 'clouddocs' a 'nomina'
--    (Orden 15, enseguida de InformesDisciplinarios Orden 14, con los mismos roles
--     y niveles de acceso 1=todo, 2=regional, 3=operación).
DELETE FROM `Maestro_Menu`
WHERE `Modulo` = 'clouddocs' AND `Seccion` = 'DescuentoNomina';

INSERT IGNORE INTO `Maestro_Menu`
  (`Modulo`, `Seccion`, `Rol`, `Acceso`, `Etiqueta`, `Url`, `Orden`, `Icono`, `Descripcion`)
VALUES
  (
    'nomina',
    'DescuentoNomina',
    'Sistema, Juridica, Directorth, Nomina, Control, Contabilidad, Facturación, Cuentas, Selección, Selección Centro, CoorSelección, Contratación, Generalista, Asistencial, Calidad, Archivo, Inventario, AuxInventario, LiderSst, AdmSst, AnaSst, AuxSst, subgerente, Gerencia',
    1,
    'Autorizaciones de Descuento',
    '/nomina?tab=descuentonomina',
    15,
    '◈',
    'Autorizaciones de descuento por nómina (solo específicas) — acceso general.'
  ),
  (
    'nomina',
    'DescuentoNomina',
    'AuxiliarR, CoordinadorR, AuxiliarRSst',
    2,
    'Autorizaciones de Descuento',
    '/nomina?tab=descuentonomina',
    15,
    '◈',
    'Autorizaciones de descuento por nómina (solo específicas) — acceso por regional.'
  ),
  (
    'nomina',
    'DescuentoNomina',
    'Auxiliar, Coordinador, AuxInv',
    3,
    'Autorizaciones de Descuento',
    '/nomina?tab=descuentonomina',
    15,
    '◈',
    'Autorizaciones de descuento por nómina (solo específicas) — acceso por operación.'
  );

-- 6. Migrar Config_Parametros de DescuentoNomina al módulo 'nomina' y limpiar
--    el parámetro obsoleto de roles solo-Anticipada y el acoplamiento con LogySign.
DELETE FROM `Config_Parametros`
WHERE `Seccion` = 'DescuentoNomina'
  AND `Concepto` = 'Roles que solo gestionan autorizaciones Anticipadas';

UPDATE `Config_Parametros`
SET `Modulo` = 'nomina'
WHERE `Modulo` = 'CloudDocs'
  AND `Seccion` = 'DescuentoNomina';

UPDATE `Config_Parametros`
SET `Parametro` = ''
WHERE `Modulo` = 'CloudDocs'
  AND `Seccion` = 'LogySign'
  AND `Concepto` = 'Documentos que se envían con la Autorización de Descuento';
