-- SST › Inspecciones: segundo formato, SST-F-08 Inspección de Botiquín de Primeros Auxilios (versión 0 del 28/05/2026).
-- El botiquín no es una lista de Cumple / No cumple / No aplica sola: cada elemento lleva cantidad requerida, fecha
-- de vencimiento y cantidad encontrada. Por eso el motor común aprende un segundo tipo de lista:
--   · Maestro_Inspecciones_Formato.tipo_lista: 'chequeo' (Ambiental, como hasta ahora) o 'elementos' (Botiquín).
--   · Maestro_Inspecciones_Formato.pide_tipo: 1 pide Planeada / No planeada (Ambiental); 0 no lo pide (Botiquín).
--   · Maestro_Inspecciones_Formato.pide_ubicacion: 1 pide la ubicación (dónde está el botiquín).
--   · Maestro_Inspecciones_Item.unidad: cantidad requerida (p. ej. '1 Paquete * 20 unidades').
--   · Maestro_Inspecciones_Item.pide_vencimiento: 1 pide la fecha de vencimiento del elemento.
--   · Dynamic_Inspecciones_SST.ubicacion.
-- Un elemento vencido o sin existencias no puede quedar como Cumple.
-- PDF: Maestro_Plantillas INSP_BOTIQUIN (documento 82, Inspecciones SST). Respaldo: src/templates/inspeccion_sst_elementos.html.
-- Quién lo ve: Maestro_Menu sst / Inspeccion Botiquin, con los mismos roles del Ambiental (sin coordinadores).
-- Registrar y eliminar: los mismos parámetros de Config_Parametros sst / Inspecciones (no se agregan filas).
-- Solo agrega columnas y filas. Se puede ejecutar más de una vez.

SET @c = (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_Inspecciones_Formato' AND COLUMN_NAME = 'tipo_lista');
SET @s = IF(@c = 0, 'ALTER TABLE Maestro_Inspecciones_Formato ADD COLUMN tipo_lista varchar(20) NOT NULL DEFAULT ''chequeo'' COMMENT ''chequeo: Cumple / No cumple / No aplica · elementos: además cantidad y vencimiento'' AFTER instruccion', 'SELECT 1');
PREPARE e FROM @s; EXECUTE e; DEALLOCATE PREPARE e;

SET @c = (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_Inspecciones_Formato' AND COLUMN_NAME = 'pide_tipo');
SET @s = IF(@c = 0, 'ALTER TABLE Maestro_Inspecciones_Formato ADD COLUMN pide_tipo tinyint(1) NOT NULL DEFAULT 1 COMMENT ''1: pide Planeada / No planeada'' AFTER tipo_lista', 'SELECT 1');
PREPARE e FROM @s; EXECUTE e; DEALLOCATE PREPARE e;

SET @c = (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_Inspecciones_Formato' AND COLUMN_NAME = 'pide_ubicacion');
SET @s = IF(@c = 0, 'ALTER TABLE Maestro_Inspecciones_Formato ADD COLUMN pide_ubicacion tinyint(1) NOT NULL DEFAULT 0 COMMENT ''1: pide la ubicación inspeccionada'' AFTER pide_tipo', 'SELECT 1');
PREPARE e FROM @s; EXECUTE e; DEALLOCATE PREPARE e;

SET @c = (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_Inspecciones_Item' AND COLUMN_NAME = 'unidad');
SET @s = IF(@c = 0, 'ALTER TABLE Maestro_Inspecciones_Item ADD COLUMN unidad varchar(120) DEFAULT NULL COMMENT ''Cantidad requerida (listas de elementos)'' AFTER texto', 'SELECT 1');
PREPARE e FROM @s; EXECUTE e; DEALLOCATE PREPARE e;

SET @c = (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_Inspecciones_Item' AND COLUMN_NAME = 'pide_vencimiento');
SET @s = IF(@c = 0, 'ALTER TABLE Maestro_Inspecciones_Item ADD COLUMN pide_vencimiento tinyint(1) NOT NULL DEFAULT 0 COMMENT ''1: pide fecha de vencimiento'' AFTER unidad', 'SELECT 1');
PREPARE e FROM @s; EXECUTE e; DEALLOCATE PREPARE e;

SET @c = (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Dynamic_Inspecciones_SST' AND COLUMN_NAME = 'ubicacion');
SET @s = IF(@c = 0, 'ALTER TABLE Dynamic_Inspecciones_SST ADD COLUMN ubicacion varchar(160) DEFAULT NULL COMMENT ''Ubicación inspeccionada (p. ej. dónde está el botiquín)'' AFTER operacion', 'SELECT 1');
PREPARE e FROM @s; EXECUTE e; DEALLOCATE PREPARE e;

-- ── SST-F-08 Inspección de Botiquín ─────────────────────────────────────────
INSERT INTO Maestro_Inspecciones_Formato
  (clave, codigo, nombre, titulo_pdf, version, fecha_version, seccion_menu, instruccion, tipo_lista, pide_tipo, pide_ubicacion, firma_1, firma_2, plantilla, orden, activo)
SELECT 'botiquin', 'SST-F-08', 'Inspección de Botiquín', 'INSPECCIÓN DE BOTIQUÍN DE PRIMEROS AUXILIOS', '0', '2026-05-28', 'Inspeccion Botiquin',
       'Revise cada elemento: escriba la cantidad encontrada y la fecha de vencimiento, y marque Cumple, No cumple o No aplica. Un elemento vencido o sin existencias no cumple.',
       'elementos', 0, 1, 'Coordinador', 'Responsable', 'INSP_BOTIQUIN', 2, 1
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Inspecciones_Formato WHERE clave = 'botiquin');

INSERT IGNORE INTO Maestro_Inspecciones_Item (formato, orden, grupo, texto, unidad, pide_vencimiento) VALUES
  ('botiquin', 1,  'Relación de elementos del botiquín portátil', 'Gasas limpias', '1 Paquete * 20 unidades', 1),
  ('botiquin', 2,  'Relación de elementos del botiquín portátil', 'Esparadrapo de tela rollo de 4" o micropore', '1 unidad', 1),
  ('botiquin', 3,  'Relación de elementos del botiquín portátil', 'Bajalenguas', '1 Paquete * 20 unidades', 1),
  ('botiquin', 4,  'Relación de elementos del botiquín portátil', 'Guantes de látex para examen', '1 Caja * 100 unidades', 1),
  ('botiquin', 5,  'Relación de elementos del botiquín portátil', 'Venda elástica 2 x 5 yardas', '1 unidad', 0),
  ('botiquin', 6,  'Relación de elementos del botiquín portátil', 'Venda elástica 3 x 5 yardas', '1 unidad', 0),
  ('botiquin', 7,  'Relación de elementos del botiquín portátil', 'Venda elástica 5 x 5 yardas', '1 unidad', 0),
  ('botiquin', 8,  'Relación de elementos del botiquín portátil', 'Venda de algodón 3 x 5 yardas', '1 unidad', 0),
  ('botiquin', 9,  'Relación de elementos del botiquín portátil', 'Venda de algodón 5 x 5 yardas', '1 unidad', 0),
  ('botiquin', 10, 'Relación de elementos del botiquín portátil', 'Yodopovidona (jabón quirúrgico)', '1 Frasco * 120 ml', 1),
  ('botiquin', 11, 'Relación de elementos del botiquín portátil', 'Solución salina 250 cc o 500 cc', '1 unidad', 1),
  ('botiquin', 12, 'Relación de elementos del botiquín portátil', 'Termómetro digital', '1 unidad', 0),
  ('botiquin', 13, 'Relación de elementos del botiquín portátil', 'Alcohol antiséptico frasco por 275 ml', '1 Frasco * 275 ml', 1),
  ('botiquin', 14, 'Relación de elementos del botiquín portátil', 'Tijera', '1 unidad', 0),
  ('botiquin', 15, 'Relación de elementos del botiquín portátil', 'Gafas de seguridad transparentes', '1 unidad', 0),
  ('botiquin', 16, 'Relación de elementos del botiquín portátil', 'Tapabocas desechables', '1 caja', 1),
  ('botiquin', 17, 'Relación de elementos del botiquín portátil', 'Manual de primeros auxilios', '1 unidad', 0),
  ('botiquin', 18, 'Relación de elementos del botiquín portátil', 'Linterna', '1 unidad', 0),
  ('botiquin', 19, 'Relación de elementos del botiquín portátil', 'Curas', '1 Caja * 20 unidades', 1),
  ('botiquin', 20, 'Relación de elementos del botiquín portátil', 'Apósitos oculares', '10 unidades', 1),
  ('botiquin', 21, 'Relación de elementos del botiquín portátil', 'Bolsa roja', '1 unidad', 0),
  ('botiquin', 22, 'Relación de elementos del botiquín portátil', 'Esfero', '1 unidad', 0),
  ('botiquin', 23, 'Relación de elementos del botiquín portátil', 'Jabón antibacterial', '1 unidad', 1);

-- ── Diseño del PDF (Maestro_Plantillas) ─────────────────────────────────────
INSERT INTO Maestro_Plantillas
  (nombre_proceso, id_config_doc, observaciones, codigo_formato, version_formato, fecha_version,
   tabla_datos, id_campo_fk, bucket_carpeta, requiere_firma_trabajador, activo, version, contenido_html)
SELECT 'INSP_BOTIQUIN', 82, 'Inspección de Botiquín de Primeros Auxilios (SST › Inspecciones). Plantilla de listas por elementos.', 'SST-F-08', '0', '2026-05-28',
       'Dynamic_Inspecciones_SST', 'id', 'talenthub_central', 0, 1, 1, '<style>\n  /* Plantilla de inspecciones SST por elementos (botiquín y similares; Maestro_Plantillas, nombre_proceso INSP_<CLAVE>).\n     Cada elemento: unidad requerida, fecha de vencimiento, cantidad encontrada, estado y observación.\n     Las filas, firmas, fotos y datos los llena src/services/inspeccionesSst.js. Código, versión y fecha del formato:\n     columnas codigo_formato, version_formato y fecha_version de la fila en Maestro_Plantillas. */\n  @page { size: A4; margin: 12mm 11mm; }\n  .insp { font-family: "Segoe UI", Roboto, Arial, sans-serif; color: #0f172a; font-size: 8.6pt; }\n  .insp * { box-sizing: border-box; }\n  .insp table { width: 100%; border-collapse: collapse; }\n  .insp td, .insp th { border: 1px solid #94a3b8; padding: 4px 6px; vertical-align: middle; }\n  .insp .enc td { text-align: center; }\n  .insp .enc .logo { width: 24%; } .insp .enc .logo img { height: 44px; max-width: 160px; object-fit: contain; }\n  .insp .enc .tit { font-size: 11pt; font-weight: 800; color: #000b59; background: #e6edf7; text-transform: uppercase; }\n  .insp .enc .meta { width: 20%; font-size: 8pt; text-align: left; line-height: 1.5; }\n  .insp .datos { margin-top: 6px; } .insp .datos td { font-size: 8.4pt; } .insp .datos .lbl { font-weight: 700; background: #f1f5f9; white-space: nowrap; width: 1%; }\n  .insp .lista { margin-top: 6px; } .insp .lista th { background: #000b59; color: #fff; font-size: 7.8pt; }\n  .insp .lista .stit { background: #e6edf7; color: #000b59; font-weight: 800; font-size: 8.4pt; text-transform: uppercase; text-align: center; }\n  .insp .lista td { padding: 2px 5px; font-size: 8pt; }\n  .insp .lista .num { width: 26px; text-align: center; font-weight: 700; }\n  .insp .lista .uni { width: 112px; font-size: 7.6pt; }\n  .insp .lista .ven { width: 70px; text-align: center; font-size: 7.6pt; }\n  .insp .lista .can { width: 52px; text-align: right; font-weight: 700; }\n  .insp .lista .res { width: 66px; text-align: center; font-weight: 800; font-size: 7.6pt; }\n  .insp .res-C { color: #15803d; background: #f0fdf4; } .insp .res-NC { color: #b91c1c; background: #fef2f2; } .insp .res-NA { color: #475569; }\n  .insp .lista .obs { width: 24%; font-size: 7.8pt; color: #334155; }\n  .insp .resumen { margin-top: 6px; } .insp .resumen td { text-align: center; font-weight: 700; }\n  .insp .titulo { margin-top: 8px; font-weight: 800; color: #000b59; font-size: 8.6pt; text-transform: uppercase; border-bottom: 1.5px solid #f55400; padding-bottom: 2px; }\n  .insp .caja { border: 1px solid #94a3b8; min-height: 30px; padding: 6px 8px; margin-top: 4px; white-space: pre-wrap; }\n  .insp .fotos { margin-top: 4px; } .insp .fotos td { text-align: center; border: 1px solid #cbd5e1; } .insp .fotos img { max-width: 160px; max-height: 120px; object-fit: contain; }\n  .insp .elaboro { margin-top: 8px; } .insp .elaboro td { font-size: 8.2pt; } .insp .elaboro .lbl { font-weight: 700; background: #f1f5f9; width: 1%; white-space: nowrap; }\n  .insp .firmas { margin-top: 8px; page-break-inside: avoid; } .insp .firmas td { width: 50%; text-align: center; height: 84px; vertical-align: bottom; }\n  .insp .firmas img { max-height: 58px; max-width: 200px; display: block; margin: 0 auto 4px; }\n  .insp .firmas .sin { color: #94a3b8; font-size: 7.5pt; display: block; margin-bottom: 8px; }\n  .insp .firmas .rol { border-top: 1.5px solid #000b59; padding-top: 3px; font-weight: 800; color: #000b59; }\n  .insp .firmas td.oculta { display: none; } .insp .firmas td.unica { width: 100%; }\n  .insp .firmas .nom { font-size: 7.8pt; color: #334155; }\n  .insp .pie { margin-top: 8px; text-align: center; font-size: 6.8pt; color: #94a3b8; }\n</style>\n\n<div class="insp">\n  <table class="enc"><tr>\n    <td class="logo" rowspan="3"><img src="{{logo_src}}" alt="LOG&amp;SER"></td>\n    <td class="tit" rowspan="3">{{titulo}}</td>\n    <td class="meta"><b>{{codigo_formato}}</b></td>\n  </tr><tr><td class="meta">Versión: {{version_formato}}</td></tr>\n  <tr><td class="meta">{{fecha_formato}}</td></tr></table>\n\n  <table class="datos"><tr>\n    <td class="lbl">Responsable:</td><td>{{inspector_nombre}}</td>\n    <td class="lbl">Fecha:</td><td>{{fecha_inspeccion}}</td>\n  </tr><tr>\n    <td class="lbl">Operación:</td><td>{{operacion}}</td>\n    <td class="lbl">Ubicación:</td><td>{{ubicacion}}</td>\n  </tr></table>\n\n  <table class="lista">\n    <thead>\n      <tr><td colspan="7" class="stit">{{titulo_lista}}</td></tr>\n      <tr><th>Ítem</th><th style="text-align:left">Elemento</th><th style="text-align:left">Unidad</th><th>F. vencimiento</th><th>Cantidad</th><th>Estado</th><th style="text-align:left">Observaciones</th></tr>\n    </thead>\n    <tbody>{{filas_items}}</tbody>\n  </table>\n\n  <table class="resumen"><tr>\n    <td>Cumple: {{total_c}}</td><td>No cumple: {{total_nc}}</td><td>No aplica: {{total_na}}</td>\n    <td style="color:#000b59">Cumplimiento: {{cumplimiento}}%</td>\n  </tr></table>\n\n  {{seccion_observaciones}}\n  <div class="titulo">Plan de acción</div>\n  <div class="caja">{{plan_accion}}</div>\n  {{seccion_fotos}}\n\n  <table class="elaboro"><tr>\n    <td class="lbl">Elaboró:</td><td>{{inspector_nombre}}</td>\n    <td class="lbl">Cargo:</td><td>{{inspector_cargo}}</td>\n  </tr></table>\n\n  <table class="firmas"><tr>\n    <td class="{{clase_firma_2}}">{{firma_2_html}}<div class="rol">Firma {{rol_firma_2}}</div><div class="nom">{{nombre_firma_2}}</div></td>\n    <td class="{{clase_firma_1}}">{{firma_1_html}}<div class="rol">Firma {{rol_firma_1}}</div><div class="nom">{{nombre_firma_1}}</div></td>\n  </tr></table>\n  <div class="pie">Apoyo Logístico y Operativo S.A.S. · Radicado {{radicado}} · Documento electrónico — Ley 527 de 1999</div>\n</div>\n'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Plantillas WHERE nombre_proceso = 'INSP_BOTIQUIN');

-- ── Quién ve la subpestaña (Maestro_Menu sst / Inspeccion Botiquin): los mismos roles del Ambiental ──
INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'sst', 'Inspeccion Botiquin', 'AdmSst, LiderSst, Sistema, Gerencia', 1, 'Inspección de Botiquín', '/sst?tab=inspeccionessst&subtab=botiquin', 12, '＋',
       'Inspección de Botiquín de Primeros Auxilios (SST-F-08): elementos, cantidades y vencimientos por operación, con firma del responsable y del coordinador.'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Botiquin' AND Acceso = 1);

INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'sst', 'Inspeccion Botiquin', 'AuxSst, AuxiliarRSst', 2, 'Inspección de Botiquín', '/sst?tab=inspeccionessst&subtab=botiquin', 12, '＋',
       'Inspección de Botiquín de Primeros Auxilios (SST-F-08): elementos, cantidades y vencimientos por operación, con firma del responsable y del coordinador.'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Botiquin' AND Acceso = 2);

INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'sst', 'Inspeccion Botiquin', 'AnaSst', 3, 'Inspección de Botiquín', '/sst?tab=inspeccionessst&subtab=botiquin', 12, '＋',
       'Inspección de Botiquín de Primeros Auxilios (SST-F-08): elementos, cantidades y vencimientos por operación, con firma del responsable y del coordinador.'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Botiquin' AND Acceso = 3);

-- Verificación
SELECT clave, codigo, version, tipo_lista, pide_tipo, pide_ubicacion, firma_1, firma_2, plantilla FROM Maestro_Inspecciones_Formato;
SELECT formato, COUNT(*) AS elementos, SUM(pide_vencimiento) AS con_vencimiento FROM Maestro_Inspecciones_Item GROUP BY formato;
SELECT nombre_proceso, id_config_doc, codigo_formato, version_formato, LENGTH(contenido_html) AS largo FROM Maestro_Plantillas WHERE nombre_proceso LIKE 'INSP_%';
SELECT ID, Seccion, Acceso, Rol FROM Maestro_Menu WHERE Modulo = 'sst' AND Seccion LIKE 'Inspeccion %';
