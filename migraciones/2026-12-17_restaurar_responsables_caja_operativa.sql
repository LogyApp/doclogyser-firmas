-- ============================================================================
-- Restauración de responsables de Caja Operativa (Maestro_responsablegastos)
-- Origen verificado en Cloud Storage:
--   gs://logyser-auditoria-archivo/respaldos_bd/2026-12-17/datos/Maestro_responsablegastos_respaldo_20261112.jsonl.gz
--
-- Restaura los 16 responsables faltantes (con sus datos de banco, número de
-- cuenta y base autorizada) y completa el número de cuenta faltante en el
-- registro existente de Cedi Yumbo (identificación 79804034).
-- Idempotente: puede ejecutarse más de una vez sin duplicar filas.
-- ============================================================================

INSERT IGNORE INTO `Maestro_responsablegastos`
  (`idresponsable`, `identificacion`, `regional`, `operacionprincipal`, `banco`, `numerocuenta`, `base_autorizada`, `observaciones`, `usuario`, `fecha_registro`)
VALUES
  ('1361760c-4078-4dc2-8773-ce38da9b9a18', '1037648165', 'ANTIOQUIA',          'Cedi Vegas',          'BANCOLOMBIA', '4745540011334585',  800000.00, NULL, 'Sistema', '2026-07-17 02:04:13'),
  ('2009de8b-2ff2-4839-a04b-14ca25047bb7', '1007365477', 'CENTRO',             'Cedi Funza',          'BANCOLOMBIA', '4745540073215904', 1000000.00, NULL, 'Sistema', '2026-07-17 02:07:05'),
  ('24163bfa-d618-4f16-ad10-0adfc25de8ee', '1043662683', 'CARIBE',             'Cedi Caribe',         'BANCOLOMBIA', '4745540018537586',  800000.00, NULL, 'Sistema', '2026-07-17 02:06:12'),
  ('2583078a-829a-4a8a-b7f5-111aec003366', '1039451799', 'ANTIOQUIA',          'Pepsico DC Hub',      'BANCOLOMBIA', '4745540099827790',  200000.00, NULL, 'Sistema', '2026-07-17 02:05:19'),
  ('398d2739-080c-4c83-a73c-720819dd9c17', '1047994036', 'ANTIOQUIA',          'Italcol La Estrella', 'BANCOLOMBIA', '4745540058143691',  200000.00, NULL, 'Sistema', '2026-07-17 02:05:49'),
  ('5eb56964-2567-41e3-ad1f-8fc6db5d1bbd', '1069468359', 'CENTRO',             'Cedi Av 68',          'BANCOLOMBIA', '4745540023909945',  400000.00, NULL, 'Sistema', '2026-07-17 02:06:32'),
  ('60a3d8af-4e34-4532-b94b-02ae2bcddac2', '1071331361', 'PACKING',            'Packing',             'BANCOLOMBIA', '4745540065610336',  200000.00, NULL, 'Sistema', '2026-07-17 02:08:41'),
  ('6b98f583-ada9-4dea-ab20-d8efda902854', '1098704387', 'SANTANDER',          'Cedi Bmanga',         'BANCOLOMBIA', '4745540007563254',  700000.00, NULL, 'Sistema', '2026-07-17 02:09:34'),
  ('9a6a38ec-2ac0-40bb-ae63-2307749b1704', '1016069034', 'CENTRO',             'Italcol Mosquera',    'BANCOLOMBIA', '4745540067196862',  300000.00, NULL, 'Sistema', '2026-07-17 02:08:08'),
  ('9e16c074-01fd-4713-9aa6-ceed67510b4b', '88221033',   'NORTE DE SANTANDER', 'D1 Cúcuta',           'BANCOLOMBIA', '4745540050438818',  400000.00, NULL, 'Sistema', '2026-07-17 02:09:59'),
  ('a1257395-8446-43bc-800d-c0734a0bb85e', '1001415776', 'ANTIOQUIA',          'Pepsico Guarne',      'BANCOLOMBIA', '4745540003117931',  400000.00, NULL, 'Sistema', '2026-07-17 02:04:41'),
  ('a1d39ae8-bbd5-4244-94b8-977a06329dca', '1004668841', 'RISARALDA',          'Cedi Pereira',        'BANCOLOMBIA', '4745540009336725',  600000.00, NULL, 'Sistema', '2026-07-17 02:09:12'),
  ('ac4d52b3-5156-48ba-a1de-bd0b138fc7fd', '91183666',   'SANTANDER',          'D1 Bucaramanga',      'BANCOLOMBIA', '4745540007563254',  500000.00, NULL, 'Sistema', '2026-07-17 02:10:22'),
  ('bbdda062-ab4e-4882-b7bb-42cd23cac5aa', '79697231',   'CENTRO',             'Cedi Latam',          'BANCOLOMBIA', '4745540049926055',  300000.00, NULL, 'Sistema', '2026-07-17 02:07:26'),
  ('e6af87e7-763d-456c-be08-1988acce3d27', '42764528',   'ANTIOQUIA',          'Administracion',      'BANCOLOMBIA', '4745540040984293', 1000000.00, NULL, 'Sistema', '2026-07-17 02:01:23'),
  ('ee078ad4-4264-4974-a0f8-e9759e8196d4', '71763415',   'SANTANDER',          'Saceites Bmanga',     'BANCOLOMBIA', '4745540081985456',  300000.00, NULL, 'Sistema', '2026-07-17 02:10:57');

-- Completar el número de cuenta que quedó vacío en el registro actual de Cedi Yumbo (79804034)
UPDATE `Maestro_responsablegastos`
SET `numerocuenta` = '4745540066835247'
WHERE `idresponsable` = 'ab28a635-5a2a-4516-9991-d584f5546400'
  AND `identificacion` = '79804034'
  AND (`numerocuenta` IS NULL OR TRIM(`numerocuenta`) = '');
