-- SST › Inspecciones: SST-F-013 Inspección de Elementos de Protección Personal (EPP), versión 1 del 28/05/2026.
-- Tipo de lista nuevo 'epp': se escogen los trabajadores activos de la operación (como en Registro de participación) y,
-- a cada uno, los elementos que le aplican, con su estado (Bueno / Regular / Malo) y su uso (Lo usa / Cambiar por
-- deterioro / No lo lleva puesto). Malo, Cambiar por deterioro y No lo lleva puesto son hallazgos. Para cada cargo el
-- formulario trae los elementos de la última inspección de ese cargo (decisión de William).
-- Los 22 elementos del Excel (Maestro_Inspecciones_Item), agrupados por parte del cuerpo en grupo.
-- Datos generales: Lugar (ubicacion) y "Proceso / actividad que se realizaba" (responsable_area, con la etiqueta nueva
-- Maestro_Inspecciones_Formato.etiqueta_responsable_area). Observaciones y sugerencias. El plan de acción se arma con
-- los hallazgos. Firmas: inspector y coordinador, como las demás (sin firma de cada trabajador).
-- PDF: Maestro_Plantillas INSP_EPP (documento 82), hoja oficio VERTICAL con un bloque por trabajador: en vez de la
-- matriz del Excel con letras verticales, todo horizontal. Respaldo: src/templates/inspeccion_sst_epp.html.
-- Quién lo ve: Maestro_Menu sst / Inspeccion EPP, con los mismos roles del Ambiental (sin coordinadores), Orden 19.
-- El formato se crea APAGADO (activo = 0) y se enciende cuando el código nuevo ya esté en producción:
--   UPDATE Maestro_Inspecciones_Formato SET activo = 1 WHERE clave = 'epp';
-- Solo agrega columnas y filas. Se puede ejecutar más de una vez.

SET @c = (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_Inspecciones_Formato' AND COLUMN_NAME = 'etiqueta_responsable_area');
SET @s = IF(@c = 0, 'ALTER TABLE Maestro_Inspecciones_Formato ADD COLUMN etiqueta_responsable_area varchar(80) DEFAULT NULL COMMENT ''Nombre del campo responsable del área en este formato (vacío: Responsable del área)'' AFTER etiqueta_ubicacion', 'SELECT 1');
PREPARE e FROM @s; EXECUTE e; DEALLOCATE PREPARE e;

INSERT INTO Maestro_Inspecciones_Formato
  (clave, codigo, nombre, titulo_pdf, version, fecha_version, seccion_menu, instruccion, tipo_lista, pide_tipo, pide_ubicacion,
   pide_responsable_area, etiqueta_ubicacion, etiqueta_responsable_area, etiqueta_plan, etiqueta_observaciones, firma_1, firma_2, plantilla, orden, activo)
SELECT 'epp', 'SST-F-013', 'Inspección de EPP', 'INSPECCIÓN A ELEMENTOS DE PROTECCIÓN PERSONAL (EPP)', '1', '2026-05-28', 'Inspeccion EPP',
       'Escoja los trabajadores inspeccionados y, en cada uno, los elementos que le aplican. Califique el estado y el uso de cada elemento; los hallazgos llevan su observación.',
       'epp', 0, 1, 1, 'Lugar', 'Proceso / actividad que se realizaba', 'Plan de acción', 'Observaciones y sugerencias',
       'Coordinador', 'Inspector', 'INSP_EPP', 7, 0
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Inspecciones_Formato WHERE clave = 'epp');

INSERT IGNORE INTO Maestro_Inspecciones_Item (formato, orden, grupo, texto) VALUES
  ('epp', 1,  'Pies', 'Botas de cuero con puntera de acero'),
  ('epp', 2,  'Pies', 'Botas de caucho amarillas (PVC)'),
  ('epp', 3,  'Cuerpo', 'Overol de dos piezas'),
  ('epp', 4,  'Cuerpo', 'Overol impermeable de dos piezas'),
  ('epp', 5,  'Cuerpo', 'Camisa'),
  ('epp', 6,  'Cuerpo', 'Pantalón jean'),
  ('epp', 7,  'Cuerpo', 'Delantal (peto) de carnaza'),
  ('epp', 8,  'Cuerpo', 'Delantal (peto) de caucho'),
  ('epp', 9,  'Cabeza', 'Casco de seguridad'),
  ('epp', 10, 'Cabeza', 'Barbuquejo'),
  ('epp', 11, 'Ojos', 'Gafas de seguridad lente claro'),
  ('epp', 12, 'Ojos', 'Gafas de seguridad lente oscuro'),
  ('epp', 13, 'Auditivo', 'Protección auditiva de inserción'),
  ('epp', 14, 'Auditivo', 'Protector auditivo tipo copa'),
  ('epp', 15, 'Cara', 'Careta de soldador full face'),
  ('epp', 16, 'Cara', 'Careta para esmerilar full face'),
  ('epp', 17, 'Respiratorio', 'Mascarillas desechables'),
  ('epp', 18, 'Respiratorio', 'Mascarilla de media cara para vapores orgánicos'),
  ('epp', 19, 'Respiratorio', 'Respirador para humos metálicos'),
  ('epp', 20, 'Manos', 'Guantes de carnaza tipo soldador'),
  ('epp', 21, 'Manos', 'Guantes cortos de carnaza / vaqueta / lona'),
  ('epp', 22, 'Manos', 'Guantes de nitrilo / neopreno');

-- ── Diseño del PDF (Maestro_Plantillas) ─────────────────────────────────────
INSERT INTO Maestro_Plantillas
  (nombre_proceso, id_config_doc, observaciones, codigo_formato, version_formato, fecha_version,
   tabla_datos, id_campo_fk, bucket_carpeta, requiere_firma_trabajador, activo, version, contenido_html)
SELECT 'INSP_EPP', 82, 'Inspección de Elementos de Protección Personal (SST › Inspecciones). Hoja oficio vertical con un bloque por trabajador.', 'SST-F-013', '1', '2026-05-28',
       'Dynamic_Inspecciones_SST', 'id', 'talenthub_central', 0, 1, 1, '<style>\n  /* SST-F-013 Inspección de Elementos de Protección Personal (Maestro_Plantillas INSP_EPP), al estilo del ATS. En vez\n     de la matriz del Excel (con los nombres de los elementos en letra vertical), un bloque por trabajador con los\n     elementos que le aplican, todo en horizontal. Hoja oficio vertical. Los bloques (tbody.trab),\n     firmas, fotos y datos los llena src/services/inspeccionesSst.js. Código, versión y fecha del formato:\n     columnas codigo_formato, version_formato y fecha_version de la fila en Maestro_Plantillas. */\n  @page { size: legal portrait; margin: 6mm 8mm 6mm 8mm; }\n  .insp { font-family: Arial, Helvetica, sans-serif; color: #1e293b; font-size: 7.3pt; line-height: 1.25; }\n  .insp * { box-sizing: border-box; }\n  .insp table { width: 100%; border-collapse: collapse; }\n  .insp td, .insp th { border: 1px solid #cbd5e1; padding: 3px 5px; vertical-align: middle; }\n  .insp .sec { background: #0A315D; color: #fff; font-size: 7.6pt; font-weight: 700; padding: 2.5px 6px; letter-spacing: .3px; margin-top: 3px; text-transform: uppercase; }\n  .insp .enc td { text-align: center; }\n  .insp .enc .logo { width: 25%; background: #fff; padding: 4px; } .insp .enc .logo img { height: 40px; max-width: 150px; object-fit: contain; }\n  .insp .enc .tit { width: 55%; background: #0A315D; color: #fff; padding: 4px 8px; }\n  .insp .enc .tit .t1 { font-size: 9pt; font-weight: 700; letter-spacing: .3px; text-transform: uppercase; }\n  .insp .enc .tit .t2 { font-size: 6.8pt; color: #dbeafe; margin-top: 1px; }\n  .insp .enc .meta { width: 20%; font-size: 6.8pt; background: #f8fafc; padding: 3px 6px; }\n  .insp .enc .meta .cod { font-weight: 700; color: #0A315D; } .insp .enc .meta .rad { margin-top: 2px; font-size: 6.2pt; color: #0A315D; font-weight: 700; }\n  .insp .datos td { font-size: 7.2pt; width: 50%; padding: 2px 5px; }\n  .insp .datos .crit { background: #fffbeb; color: #92400e; font-size: 6.6pt; font-style: italic; }\n  .insp .lista { font-size: 6.8pt; }\n  .insp .lista td { padding: 1px 5px; }\n  .insp .lista thead th { background: #e2e8f0; color: #0f172a; font-weight: 700; }\n  .insp .lista .grupo { background: #1e3a8a; color: #fff; font-weight: 700; font-size: 6.9pt; text-transform: uppercase; padding: 1.5px 6px; }\n  .insp .lista .grupo::before { content: "2." attr(data-n) "  "; }\n  .insp .lista .num { width: 5%; text-align: center; font-weight: 700; color: #475569; }\n  .insp .lista .res { width: 11%; text-align: center; font-weight: 700; }\n  .insp .res-C { background: #f0fdf4; color: #15803d; } .insp .res-NC { background: #fef2f2; color: #b91c1c; } .insp .res-NA { background: #f1f5f9; color: #475569; }\n  .insp .lista .obs { width: 27%; font-size: 6.4pt; color: #475569; }\n  .insp .lista tbody.trab { page-break-inside: avoid; }\n  .insp .lista .trab-hd { background: #1e3a8a; color: #fff; font-weight: 700; font-size: 7pt; padding: 2px 6px; }\n  .insp .lista .trab-hd span { font-weight: 400; color: #dbeafe; }\n  .insp .lista .parte { width: 14%; color: #475569; font-weight: 700; }\n  .insp .lista .est, .insp .lista .uso { width: 14%; text-align: center; font-weight: 700; }\n  .insp .est-B, .insp .uso-C { color: #15803d; } .insp .est-R { color: #b45309; } .insp .est-X { color: #94a3b8; }\n  .insp .est-M, .insp .uso-CD, .insp .uso-NP { color: #b91c1c; background: #fef2f2; }\n  .insp .resumen td { text-align: center; font-weight: 700; font-size: 7.2pt; }\n  .insp .caja { border: 1px solid #cbd5e1; min-height: 22px; padding: 4px 6px; white-space: pre-wrap; font-size: 7.2pt; }\n  .insp .titulo { background: #0A315D; color: #fff; font-size: 7.6pt; font-weight: 700; padding: 3.5px 6px; margin-top: 4px; text-transform: uppercase; }\n  .insp .fotos td { text-align: center; } .insp .fotos img { max-width: 150px; max-height: 110px; object-fit: contain; }\n  .insp .firmas { margin-top: 4px; page-break-inside: avoid; } .insp .firmas td { width: 50%; vertical-align: top; padding: 3px 5px; height: 70px; }\n  .insp .firmas .rol { font-size: 7pt; font-weight: 700; color: #0A315D; text-transform: uppercase; }\n  .insp .firmas .nom { font-size: 7.2pt; font-weight: 700; margin-top: 2px; }\n  .insp .firmas .img { text-align: center; margin-top: 4px; }\n  .insp .firmas img { max-height: 42px; max-width: 200px; }\n  .insp .firmas .sin { color: #94a3b8; font-size: 7pt; display: block; margin-top: 10px; }\n  .insp .firmas td.oculta { display: none; } .insp .firmas td.unica { width: 100%; }\n  .insp .pie { margin-top: 3px; text-align: center; font-size: 6.3pt; color: #64748b; }\n</style>\n\n<div class="insp">\n  <!-- ENCABEZADO OFICIAL -->\n  <table class="enc"><tr>\n    <td class="logo"><img src="{{logo_src}}" alt="LOG&amp;SER"></td>\n    <td class="tit"><div class="t1">{{titulo}}</div><div class="t2">ESTADO Y USO DE LOS EPP POR TRABAJADOR</div></td>\n    <td class="meta"><div class="cod">{{codigo_formato}}</div><div>Versión: {{version_formato}}</div><div>{{fecha_formato}}</div><div class="rad">Radicado {{radicado}}</div></td>\n  </tr></table>\n\n  <!-- 1. DATOS GENERALES -->\n  <div class="sec">1. Datos generales</div>\n  <table class="datos">\n    <tr><td><strong>Centro de trabajo:</strong> {{operacion}}</td><td><strong>Fecha:</strong> {{fecha_inspeccion}}</td></tr>\n    <tr><td><strong>Inspector:</strong> {{inspector_nombre}}</td><td><strong>{{etiqueta_ubicacion}}:</strong> {{ubicacion}}</td></tr>\n    <tr><td><strong>Cargo del inspector:</strong> {{inspector_cargo}}</td><td><strong>Trabajadores inspeccionados:</strong> {{total_trabajadores}}</td></tr>\n    <tr><td colspan="2"><strong>{{etiqueta_responsable}}:</strong> {{responsable_area}}</td></tr>\n    <tr><td colspan="2" class="crit"><strong>Calificación del EPP:</strong> Bueno · Regular · Malo. <strong>Uso por parte del trabajador:</strong> Lo usa · Cambiar por deterioro · No lo lleva puesto. Malo, cambiar por deterioro y no lo lleva puesto son hallazgos.</td></tr>\n  </table>\n\n  <!-- 2. LISTA DE VERIFICACIÓN POR SECCIONES -->\n  <div class="sec">2. Elementos de protección por trabajador</div>\n  <table class="lista">\n    <thead><tr><th style="text-align:left">Parte del cuerpo</th><th style="text-align:left">Elemento</th><th>Estado</th><th>Uso</th><th style="text-align:left">Observación</th></tr></thead>\n    {{filas_items}}\n  </table>\n  <table class="resumen"><tr>\n    <td>Trabajadores: {{total_trabajadores}}</td><td>Elementos sin hallazgos: {{total_c}}</td><td>Elementos con hallazgos: {{total_nc}}</td>\n    <td style="color:#0A315D">Cumplimiento: {{cumplimiento}}%</td>\n  </tr></table>\n\n  <!-- 3 y 4. CONDICIONES INSEGURAS Y ACCIONES -->\n  <div class="sec">3. {{etiqueta_plan}}</div>\n  <div class="caja">{{plan_accion}}</div>\n  <div class="sec">4. {{etiqueta_observaciones}}</div>\n  <div class="caja">{{observaciones}}</div>\n\n  <!-- REGISTRO FOTOGRÁFICO (si hay) -->\n  {{seccion_fotos}}\n\n  <!-- FIRMAS -->\n  <table class="firmas"><tr>\n    <td class="{{clase_firma_2}}"><div class="rol">Inspeccionó</div><div class="nom">{{nombre_firma_2}}</div><div class="img">{{firma_2_html}}</div></td>\n    <td class="{{clase_firma_1}}"><div class="rol">Coordinador o líder de operación</div><div class="nom">{{nombre_firma_1}}</div><div class="img">{{firma_1_html}}</div></td>\n  </tr></table>\n  <div class="pie">Apoyo Logístico y Operativo S.A.S. · Radicado {{radicado}} · Documento electrónico — Ley 527 de 1999</div>\n</div>\n'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Plantillas WHERE nombre_proceso = 'INSP_EPP');

-- ── Quién ve la subpestaña (Maestro_Menu sst / Inspeccion EPP): los mismos roles del Ambiental ──
INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'sst', 'Inspeccion EPP', 'AdmSst, LiderSst, Sistema, Gerencia', 1, 'Inspección de EPP', '/sst?tab=inspeccionessst&subtab=epp', 19, '🦺',
       'Inspección de Elementos de Protección Personal (SST-F-013): estado y uso de los EPP de cada trabajador de la operación, con firma del inspector y del coordinador.'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'sst' AND Seccion = 'Inspeccion EPP' AND Acceso = 1);

INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'sst', 'Inspeccion EPP', 'AuxSst, AuxiliarRSst', 2, 'Inspección de EPP', '/sst?tab=inspeccionessst&subtab=epp', 19, '🦺',
       'Inspección de Elementos de Protección Personal (SST-F-013): estado y uso de los EPP de cada trabajador de la operación, con firma del inspector y del coordinador.'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'sst' AND Seccion = 'Inspeccion EPP' AND Acceso = 2);

INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'sst', 'Inspeccion EPP', 'AnaSst', 3, 'Inspección de EPP', '/sst?tab=inspeccionessst&subtab=epp', 19, '🦺',
       'Inspección de Elementos de Protección Personal (SST-F-013): estado y uso de los EPP de cada trabajador de la operación, con firma del inspector y del coordinador.'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'sst' AND Seccion = 'Inspeccion EPP' AND Acceso = 3);

-- Verificación
SELECT clave, codigo, version, tipo_lista, pide_ubicacion, pide_responsable_area, etiqueta_ubicacion, etiqueta_responsable_area, etiqueta_observaciones, plantilla, orden, activo FROM Maestro_Inspecciones_Formato WHERE clave = 'epp';
SELECT grupo, COUNT(*) AS elementos FROM Maestro_Inspecciones_Item WHERE formato = 'epp' GROUP BY grupo ORDER BY MIN(orden);
SELECT nombre_proceso, codigo_formato, version_formato, LENGTH(contenido_html) AS largo FROM Maestro_Plantillas WHERE nombre_proceso = 'INSP_EPP';
SELECT ID, Seccion, Acceso, Rol, Orden FROM Maestro_Menu WHERE Modulo = 'sst' AND Seccion = 'Inspeccion EPP';
