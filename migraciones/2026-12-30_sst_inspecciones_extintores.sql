-- SST › Inspecciones: cuarto formato, SST-F-009 Inspección de Extintores (versión 1 del 28/05/2026).
-- No es una lista de preguntas fijas sino una tabla de extintores que cambia por operación. El motor común aprende un
-- tercer tipo de lista, 'extintores':
--   · Cada extintor lleva tipo, clase de agente, capacidad, ubicación, fecha de recarga y próxima recarga, y se le
--     califican las condiciones (las filas de Maestro_Inspecciones_Item de este formato).
--   · Maestro_Inspecciones_Item.opciones: cómo se califica cada condición: 'BM' Bueno / Malo o 'SN' Sí / No.
--   · Un extintor con una condición mala o con la próxima recarga vencida queda No cumple y pide acciones a seguir,
--     responsable y fechas de iniciación y terminación (como el resumen del Excel).
--   · El formulario trae los extintores de la última inspección de la operación (decisión de William, 2026-12-30).
--   · Se guardan dentro de la inspección (Dynamic_Inspecciones_SST.respuestas_json): no hay tabla nueva.
-- Sugerencias del formulario (se puede escribir otro valor): Config_Parametros sst / Inspecciones.
-- PDF: Maestro_Plantillas INSP_EXTINTORES (documento 82), carta horizontal. Respaldo: src/templates/inspeccion_sst_extintores.html.
-- Quién lo ve: Maestro_Menu sst / Inspeccion Extintores, con los mismos roles del Ambiental (sin coordinadores).
-- El formato se crea INACTIVO (activo = 0): se activa cuando el código esté en producción, para que nadie lo use
-- con la versión anterior (lo que pasó con el botiquín el 2026-12-29).
-- Solo agrega columnas y filas. Se puede ejecutar más de una vez.

SET @c = (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_Inspecciones_Item' AND COLUMN_NAME = 'opciones');
SET @s = IF(@c = 0, 'ALTER TABLE Maestro_Inspecciones_Item ADD COLUMN opciones varchar(10) DEFAULT NULL COMMENT ''Listas de equipos: BM Bueno / Malo, SN Sí / No'' AFTER pide_vencimiento', 'SELECT 1');
PREPARE e FROM @s; EXECUTE e; DEALLOCATE PREPARE e;

-- ── SST-F-009 Inspección de Extintores (inactivo hasta el despliegue) ───────
INSERT INTO Maestro_Inspecciones_Formato
  (clave, codigo, nombre, titulo_pdf, version, fecha_version, seccion_menu, instruccion, tipo_lista, pide_tipo, pide_ubicacion,
   pide_responsable_area, firma_1, firma_2, plantilla, orden, activo)
SELECT 'extintores', 'SST-F-009', 'Inspección de Extintores', 'INSPECCIÓN DE EXTINTORES', '1', '2026-05-28', 'Inspeccion Extintores',
       'Revise cada extintor: confirme sus datos y fechas de recarga y califique sus condiciones. Si algo está mal o la recarga venció, escriba la acción a seguir.',
       'extintores', 0, 0, 0, 'Coordinador', 'Responsable', 'INSP_EXTINTORES', 4, 0
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Inspecciones_Formato WHERE clave = 'extintores');

INSERT IGNORE INTO Maestro_Inspecciones_Item (formato, orden, grupo, texto, opciones) VALUES
  ('extintores', 1, 'Condiciones del extintor', 'Presión', 'BM'),
  ('extintores', 2, 'Condiciones del extintor', 'Sello de garantía', 'BM'),
  ('extintores', 3, 'Condiciones del extintor', 'Manómetro', 'BM'),
  ('extintores', 4, 'Condiciones del extintor', 'Cilindro', 'BM'),
  ('extintores', 5, 'Condiciones del extintor', 'Manija', 'BM'),
  ('extintores', 6, 'Condiciones del extintor', 'Manguera', 'BM'),
  ('extintores', 7, 'Condiciones del extintor', 'Pintura', 'SN'),
  ('extintores', 8, 'Condiciones del extintor', 'Señalización', 'SN');

-- En el detalle y el PDF el plan (que se arma con las acciones de cada extintor) se llama como en el Excel
UPDATE Maestro_Inspecciones_Formato SET etiqueta_plan = 'Acciones a seguir' WHERE clave = 'extintores' AND etiqueta_plan IS NULL;

-- ── Sugerencias del formulario (Config_Parametros sst / Inspecciones) ───────
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'sst', 'Inspecciones', 'Tipos de extintor sugeridos en la inspección SST', 'Texto', 'Portátil, Satélite (rodante)',
       'Lista separada por coma que aparece como sugerencia en el campo Tipo de extintor de la inspección de extintores (SST-F-009). Se puede escribir otro valor. Vacía: sin sugerencias.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'sst' AND Seccion = 'Inspecciones' AND Concepto = 'Tipos de extintor sugeridos en la inspección SST');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'sst', 'Inspecciones', 'Agentes extintores sugeridos en la inspección SST', 'Texto', 'Multipropósito ABC (polvo químico seco), CO2, Agua a presión, Agente limpio (Solkaflam), Tipo K',
       'Lista separada por coma que aparece como sugerencia en el campo Clase de agente extintor de la inspección de extintores (SST-F-009). Se puede escribir otro valor. Vacía: sin sugerencias.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'sst' AND Seccion = 'Inspecciones' AND Concepto = 'Agentes extintores sugeridos en la inspección SST');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'sst', 'Inspecciones', 'Capacidades de extintor sugeridas en la inspección SST', 'Texto', '5 lb, 10 lb, 15 lb, 20 lb, 30 lb, 150 lb, 2,5 gal',
       'Lista separada por coma que aparece como sugerencia en el campo Capacidad de la inspección de extintores (SST-F-009). Se puede escribir otro valor. Vacía: sin sugerencias.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'sst' AND Seccion = 'Inspecciones' AND Concepto = 'Capacidades de extintor sugeridas en la inspección SST');

-- ── Diseño del PDF (Maestro_Plantillas) ─────────────────────────────────────
INSERT INTO Maestro_Plantillas
  (nombre_proceso, id_config_doc, observaciones, codigo_formato, version_formato, fecha_version,
   tabla_datos, id_campo_fk, bucket_carpeta, requiere_firma_trabajador, activo, version, contenido_html)
SELECT 'INSP_EXTINTORES', 82, 'Inspección de Extintores (SST › Inspecciones). Carta horizontal: tabla de extintores con sus condiciones y resumen de acciones.', 'SST-F-009', '1', '2026-05-28',
       'Dynamic_Inspecciones_SST', 'id', 'talenthub_central', 0, 1, 1, '<style>\n  /* Plantilla de inspección de extintores (Maestro_Plantillas INSP_EXTINTORES; tipo_lista \'extintores\').\n     Hoja carta horizontal, al estilo del ATS. Una fila por extintor con sus condiciones ({{cabecera_condiciones}} y\n     {{filas_items}}) y el resumen de acciones de los que tienen hallazgos ({{filas_resumen}}). Lo llena\n     src/services/inspeccionesSst.js. Código, versión y fecha: columnas de la fila en Maestro_Plantillas. */\n  @page { size: letter landscape; margin: 7mm 8mm; }\n  .insp { font-family: Arial, Helvetica, sans-serif; color: #1e293b; font-size: 7.2pt; line-height: 1.25; }\n  .insp * { box-sizing: border-box; }\n  .insp table { width: 100%; border-collapse: collapse; }\n  .insp td, .insp th { border: 1px solid #cbd5e1; padding: 2px 4px; vertical-align: middle; }\n  .insp .sec { background: #0A315D; color: #fff; font-size: 7.6pt; font-weight: 700; padding: 2.5px 6px; letter-spacing: .3px; margin-top: 4px; text-transform: uppercase; }\n  .insp .enc td { text-align: center; }\n  .insp .enc .logo { width: 22%; background: #fff; padding: 4px; } .insp .enc .logo img { height: 38px; max-width: 150px; object-fit: contain; }\n  .insp .enc .tit { width: 58%; background: #0A315D; color: #fff; padding: 4px 8px; }\n  .insp .enc .tit .t1 { font-size: 10pt; font-weight: 700; letter-spacing: .3px; text-transform: uppercase; }\n  .insp .enc .tit .t2 { font-size: 6.8pt; color: #dbeafe; margin-top: 1px; }\n  .insp .enc .meta { width: 20%; font-size: 6.8pt; background: #f8fafc; padding: 3px 6px; }\n  .insp .enc .meta .cod { font-weight: 700; color: #0A315D; } .insp .enc .meta .rad { margin-top: 2px; font-size: 6.2pt; color: #0A315D; font-weight: 700; }\n  .insp .datos td { font-size: 7.2pt; width: 33.3%; padding: 2px 5px; }\n  .insp .lista { font-size: 6.6pt; }\n  .insp .lista thead th { background: #e2e8f0; color: #0f172a; font-weight: 700; font-size: 6.4pt; }\n  .insp .lista thead .grp { background: #1e3a8a; color: #fff; text-transform: uppercase; }\n  .insp .num { width: 3%; text-align: center; font-weight: 700; color: #475569; }\n  .insp .cen { text-align: center; }\n  .insp .lista td.cond { text-align: center; font-weight: 700; width: 5.4%; }\n  .insp .bien { color: #15803d; } .insp .mal { color: #b91c1c; background: #fef2f2; font-weight: 700; }\n  .insp .res { width: 7%; text-align: center; font-weight: 700; }\n  .insp .res-C { background: #f0fdf4; color: #15803d; } .insp .res-NC { background: #fef2f2; color: #b91c1c; }\n  .insp .resumen td { text-align: center; font-weight: 700; font-size: 7.2pt; }\n  .insp .acciones { font-size: 6.8pt; } .insp .acciones thead th { background: #e2e8f0; font-weight: 700; }\n  .insp .acciones .sub { font-size: 6.2pt; color: #64748b; }\n  .insp .caja { border: 1px solid #cbd5e1; min-height: 20px; padding: 3px 6px; white-space: pre-wrap; font-size: 7.2pt; }\n  .insp .titulo { background: #0A315D; color: #fff; font-size: 7.6pt; font-weight: 700; padding: 2.5px 6px; margin-top: 4px; text-transform: uppercase; }\n  .insp .fotos td { text-align: center; } .insp .fotos img { max-width: 140px; max-height: 100px; object-fit: contain; }\n  .insp .firmas { margin-top: 4px; page-break-inside: avoid; } .insp .firmas td { width: 50%; vertical-align: top; padding: 3px 5px; height: 66px; }\n  .insp .firmas .rol { font-size: 7pt; font-weight: 700; color: #0A315D; text-transform: uppercase; }\n  .insp .firmas .nom { font-size: 7.2pt; font-weight: 700; margin-top: 2px; }\n  .insp .firmas .img { text-align: center; margin-top: 2px; }\n  .insp .firmas img { max-height: 40px; max-width: 200px; }\n  .insp .firmas .sin { color: #94a3b8; font-size: 7pt; display: block; margin-top: 10px; }\n  .insp .firmas td.oculta { display: none; } .insp .firmas td.unica { width: 100%; }\n  .insp .pie { margin-top: 3px; text-align: center; font-size: 6.3pt; color: #64748b; }\n</style>\n\n<div class="insp">\n  <table class="enc"><tr>\n    <td class="logo"><img src="{{logo_src}}" alt="LOG&amp;SER"></td>\n    <td class="tit"><div class="t1">{{titulo}}</div><div class="t2">ESTADO Y CONDICIONES DE LOS EXTINTORES DE LA OPERACIÓN</div></td>\n    <td class="meta"><div class="cod">{{codigo_formato}}</div><div>Versión: {{version_formato}}</div><div>{{fecha_formato}}</div><div class="rad">Radicado {{radicado}}</div></td>\n  </tr></table>\n\n  <div class="sec">1. Responsable de la inspección</div>\n  <table class="datos"><tr>\n    <td><strong>Nombre:</strong> {{inspector_nombre}}</td>\n    <td><strong>Cargo:</strong> {{inspector_cargo}}</td>\n    <td><strong>Fecha de la inspección:</strong> {{fecha_inspeccion}}</td>\n  </tr><tr>\n    <td colspan="3"><strong>Operación:</strong> {{operacion}}</td>\n  </tr></table>\n\n  <div class="sec">2. Extintores y sus condiciones</div>\n  <table class="lista">\n    <thead>\n      <tr><th rowspan="2">Nº</th><th rowspan="2">Tipo de extintor</th><th rowspan="2">Clase de agente extintor</th><th rowspan="2">Capacidad</th>\n        <th colspan="2" class="grp">Fecha</th><th rowspan="2">Ubicación</th><th colspan="{{columnas_condiciones}}" class="grp">Condiciones del extintor</th><th rowspan="2">Estado</th></tr>\n      <tr><th>Recarga</th><th>Próx. recarga</th>{{cabecera_condiciones}}</tr>\n    </thead>\n    <tbody>{{filas_items}}</tbody>\n  </table>\n  <table class="resumen"><tr>\n    <td>Extintores revisados: {{total_extintores}}</td><td>En buen estado: {{total_c}}</td><td>Con hallazgos: {{total_nc}}</td>\n    <td style="color:#0A315D">Cumplimiento: {{cumplimiento}}%</td>\n  </tr></table>\n\n  <div class="sec">3. Resumen del estado de los extintores y acciones a seguir</div>\n  <table class="acciones">\n    <thead><tr><th>Nº</th><th style="text-align:left">Resumen del estado</th><th style="text-align:left">Acciones a seguir</th><th style="text-align:left">Responsable</th><th>Iniciación</th><th>Terminación</th></tr></thead>\n    <tbody>{{filas_resumen}}</tbody>\n  </table>\n\n  <div class="sec">4. {{etiqueta_observaciones}}</div>\n  <div class="caja">{{observaciones}}</div>\n\n  {{seccion_fotos}}\n\n  <table class="firmas"><tr>\n    <td class="{{clase_firma_2}}"><div class="rol">Responsable de la inspección</div><div class="nom">{{nombre_firma_2}}</div><div class="img">{{firma_2_html}}</div></td>\n    <td class="{{clase_firma_1}}"><div class="rol">Coordinador o líder de operación</div><div class="nom">{{nombre_firma_1}}</div><div class="img">{{firma_1_html}}</div></td>\n  </tr></table>\n  <div class="pie">Apoyo Logístico y Operativo S.A.S. · Radicado {{radicado}} · Documento electrónico — Ley 527 de 1999</div>\n</div>\n'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Plantillas WHERE nombre_proceso = 'INSP_EXTINTORES');

-- ── Quién ve la subpestaña (Maestro_Menu sst / Inspeccion Extintores): los mismos roles del Ambiental ──
INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'sst', 'Inspeccion Extintores', 'AdmSst, LiderSst, Sistema, Gerencia', 1, 'Inspección de Extintores', '/sst?tab=inspeccionessst&subtab=extintores', 14, '🧯',
       'Inspección de Extintores (SST-F-009): estado, recargas y condiciones de los extintores de cada operación, con acciones a seguir y firma del responsable y del coordinador.'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Extintores' AND Acceso = 1);

INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'sst', 'Inspeccion Extintores', 'AuxSst, AuxiliarRSst', 2, 'Inspección de Extintores', '/sst?tab=inspeccionessst&subtab=extintores', 14, '🧯',
       'Inspección de Extintores (SST-F-009): estado, recargas y condiciones de los extintores de cada operación, con acciones a seguir y firma del responsable y del coordinador.'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Extintores' AND Acceso = 2);

INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'sst', 'Inspeccion Extintores', 'AnaSst', 3, 'Inspección de Extintores', '/sst?tab=inspeccionessst&subtab=extintores', 14, '🧯',
       'Inspección de Extintores (SST-F-009): estado, recargas y condiciones de los extintores de cada operación, con acciones a seguir y firma del responsable y del coordinador.'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Extintores' AND Acceso = 3);

-- Después del despliegue (lo ejecuta la IA cuando el código esté en producción):
--   UPDATE Maestro_Inspecciones_Formato SET activo = 1 WHERE clave = 'extintores';

-- Verificación
SELECT clave, codigo, version, tipo_lista, plantilla, activo FROM Maestro_Inspecciones_Formato;
SELECT orden, texto, opciones FROM Maestro_Inspecciones_Item WHERE formato = 'extintores' ORDER BY orden;
SELECT Concepto, Parametro FROM Config_Parametros WHERE Modulo = 'sst' AND Seccion = 'Inspecciones' AND Concepto LIKE '%extintor%';
SELECT nombre_proceso, codigo_formato, LENGTH(contenido_html) AS largo FROM Maestro_Plantillas WHERE nombre_proceso = 'INSP_EXTINTORES';
SELECT ID, Seccion, Acceso, Rol FROM Maestro_Menu WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Extintores';
