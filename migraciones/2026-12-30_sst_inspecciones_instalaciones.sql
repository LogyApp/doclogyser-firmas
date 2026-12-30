-- SST › Inspecciones: quinto formato, SST-F-010 Inspección de Instalaciones Físicas (versión 1 del 28/05/2026).
-- Es una lista de chequeo (33 puntos en 3 secciones) con otra escala: Bueno / Regular / Malo / No aplica.
--   · Maestro_Inspecciones_Formato.escala: 'BRM' para esta escala; vacía = Cumple / No cumple / No aplica (los demás).
--   · Regular y Malo cuentan como hallazgo (No cumple en los totales) y piden, como el Excel: valoración del riesgo
--     (A, B, C), anomalía detectada, fecha proyectada de revisión y responsable del cierre. La fecha de cierre es opcional.
--   · El plan de acción se arma solo con los hallazgos. «Lugar de inspección» usa el campo Ubicación.
-- PDF: Maestro_Plantillas INSP_INSTALACIONES (documento 82), carta horizontal. Respaldo: src/templates/inspeccion_sst_instalaciones.html.
-- Quién lo ve: Maestro_Menu sst / Inspeccion Instalaciones, con los mismos roles del Ambiental (sin coordinadores).
-- El formato se crea INACTIVO (activo = 0): se activa cuando el código esté en producción.
-- Solo agrega columnas y filas. Se puede ejecutar más de una vez.

SET @c = (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_Inspecciones_Formato' AND COLUMN_NAME = 'escala');
SET @s = IF(@c = 0, 'ALTER TABLE Maestro_Inspecciones_Formato ADD COLUMN escala varchar(10) DEFAULT NULL COMMENT ''Escala de calificación: BRM Bueno / Regular / Malo; vacía Cumple / No cumple / No aplica'' AFTER tipo_lista', 'SELECT 1');
PREPARE e FROM @s; EXECUTE e; DEALLOCATE PREPARE e;

-- ── SST-F-010 Inspección de Instalaciones Físicas (inactivo hasta el despliegue) ───────
INSERT INTO Maestro_Inspecciones_Formato
  (clave, codigo, nombre, titulo_pdf, version, fecha_version, seccion_menu, instruccion, tipo_lista, escala, pide_tipo, pide_ubicacion,
   pide_responsable_area, etiqueta_ubicacion, etiqueta_observaciones, firma_1, firma_2, plantilla, orden, activo)
SELECT 'instalaciones', 'SST-F-010', 'Inspección de Instalaciones Físicas', 'INSPECCIÓN DE INSTALACIONES FÍSICAS', '1', '2026-05-28', 'Inspeccion Instalaciones',
       'Califique cada punto como Bueno, Regular, Malo o No aplica. En Regular o Malo indique la valoración del riesgo, la anomalía, la fecha de revisión y quién la corrige.',
       'chequeo', 'BRM', 0, 1, 0, 'Lugar de inspección', 'Observaciones', 'Coordinador', 'Responsable', 'INSP_INSTALACIONES', 5, 0
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Inspecciones_Formato WHERE clave = 'instalaciones');

INSERT IGNORE INTO Maestro_Inspecciones_Item (formato, orden, grupo, texto) VALUES
  ('instalaciones', 1, 'Instalaciones', 'Pisos'),
  ('instalaciones', 2, 'Instalaciones', 'Techos'),
  ('instalaciones', 3, 'Instalaciones', 'Paredes'),
  ('instalaciones', 4, 'Instalaciones', 'Puertas'),
  ('instalaciones', 5, 'Instalaciones', 'Escaleras'),
  ('instalaciones', 6, 'Instalaciones', 'Pintura'),
  ('instalaciones', 7, 'Instalaciones', 'Ventanas'),
  ('instalaciones', 8, 'Instalaciones', 'Estado de muebles y archivadores'),
  ('instalaciones', 9, 'Instalaciones', 'Ventilación'),
  ('instalaciones', 10, 'Instalaciones', 'Humedad'),
  ('instalaciones', 11, 'Instalaciones', 'Iluminación (lámparas)'),
  ('instalaciones', 12, 'Instalaciones', 'Señalización'),
  ('instalaciones', 13, 'Instalaciones', 'Instalaciones eléctricas'),
  ('instalaciones', 14, 'Instalaciones', 'Drenajes y alcantarillas'),
  ('instalaciones', 15, 'Instalaciones', 'Estado de los baños'),
  ('instalaciones', 16, 'Instalaciones', 'Estado de las cocinas'),
  ('instalaciones', 17, 'Instalaciones', 'Fuentes de agua potable'),
  ('instalaciones', 18, 'Instalaciones', 'Alfombras'),
  ('instalaciones', 19, 'Instalaciones', 'Zonas de almacenamiento'),
  ('instalaciones', 20, 'Instalaciones', 'Cortinas y persianas'),
  ('instalaciones', 21, 'Sistema de emergencia', 'Instrucciones de emergencia'),
  ('instalaciones', 22, 'Sistema de emergencia', 'Salida de emergencia señalizada'),
  ('instalaciones', 23, 'Sistema de emergencia', 'Rutas de evacuación señalizadas'),
  ('instalaciones', 24, 'Sistema de emergencia', 'Sistema de comunicación funcionando'),
  ('instalaciones', 25, 'Sistema de emergencia', 'Teléfonos de emergencia publicados'),
  ('instalaciones', 26, 'Sistema de emergencia', 'Extintores recargados y señalizados'),
  ('instalaciones', 27, 'Sistema de emergencia', 'Equipos eléctricos con polo a tierra'),
  ('instalaciones', 28, 'Sistema de emergencia', 'Botiquín de primeros auxilios'),
  ('instalaciones', 29, 'Sistema de emergencia', 'Equipos contra incendios'),
  ('instalaciones', 30, 'Áreas y condiciones de trabajo', 'Sillas'),
  ('instalaciones', 31, 'Áreas y condiciones de trabajo', 'Pantallas de visualización'),
  ('instalaciones', 32, 'Áreas y condiciones de trabajo', 'Escritorios'),
  ('instalaciones', 33, 'Áreas y condiciones de trabajo', 'Gabeteros y archivadores');

-- ── Diseño del PDF (Maestro_Plantillas) ─────────────────────────────────────
INSERT INTO Maestro_Plantillas
  (nombre_proceso, id_config_doc, observaciones, codigo_formato, version_formato, fecha_version,
   tabla_datos, id_campo_fk, bucket_carpeta, requiere_firma_trabajador, activo, version, contenido_html)
SELECT 'INSP_INSTALACIONES', 82, 'Inspección de Instalaciones Físicas (SST › Inspecciones). Carta horizontal: escala Bueno / Regular / Malo con valoración del riesgo y cierre de anomalías.', 'SST-F-010', '1', '2026-05-28',
       'Dynamic_Inspecciones_SST', 'id', 'talenthub_central', 0, 1, 1, '<style>\n  /* Plantilla de inspección de instalaciones físicas (Maestro_Plantillas INSP_INSTALACIONES; escala Bueno / Regular / Malo).\n     Hoja carta horizontal, al estilo del ATS. Por cada punto: estado (B, R, M, NA), valoración del riesgo (A, B, C), anomalía,\n     fechas de revisión (proyectada y cierre) y responsable del cierre ({{filas_items}}). Lo llena src/services/inspeccionesSst.js. */\n  @page { size: letter landscape; margin: 7mm 8mm; }\n  .insp { font-family: Arial, Helvetica, sans-serif; color: #1e293b; font-size: 7.2pt; line-height: 1.25; }\n  .insp * { box-sizing: border-box; }\n  .insp table { width: 100%; border-collapse: collapse; }\n  .insp td, .insp th { border: 1px solid #cbd5e1; padding: 2px 4px; vertical-align: middle; }\n  .insp .sec { background: #0A315D; color: #fff; font-size: 7.6pt; font-weight: 700; padding: 2.5px 6px; letter-spacing: .3px; margin-top: 4px; text-transform: uppercase; }\n  .insp .enc td { text-align: center; }\n  .insp .enc .logo { width: 22%; background: #fff; padding: 4px; } .insp .enc .logo img { height: 38px; max-width: 150px; object-fit: contain; }\n  .insp .enc .tit { width: 58%; background: #0A315D; color: #fff; padding: 4px 8px; }\n  .insp .enc .tit .t1 { font-size: 10pt; font-weight: 700; letter-spacing: .3px; text-transform: uppercase; }\n  .insp .enc .tit .t2 { font-size: 6.8pt; color: #dbeafe; margin-top: 1px; }\n  .insp .enc .meta { width: 20%; font-size: 6.8pt; background: #f8fafc; padding: 3px 6px; }\n  .insp .enc .meta .cod { font-weight: 700; color: #0A315D; } .insp .enc .meta .rad { margin-top: 2px; font-size: 6.2pt; color: #0A315D; font-weight: 700; }\n  .insp .datos td { font-size: 7.2pt; width: 33.3%; padding: 2px 5px; }\n  .insp .lista { font-size: 6.6pt; }\n  .insp .lista thead th { background: #e2e8f0; color: #0f172a; font-weight: 700; font-size: 6.4pt; }\n  .insp .lista thead .grp { background: #1e3a8a; color: #fff; text-transform: uppercase; }\n  .insp .num { width: 3%; text-align: center; font-weight: 700; color: #475569; }\n  .insp .cen { text-align: center; }\n  .insp .lista td.cond { text-align: center; font-weight: 700; width: 5.4%; }\n  .insp .bien { color: #15803d; } .insp .mal { color: #b91c1c; background: #fef2f2; font-weight: 700; }\n  .insp .res { width: 7%; text-align: center; font-weight: 700; }\n  .insp .res-C { background: #f0fdf4; color: #15803d; } .insp .res-NC { background: #fef2f2; color: #b91c1c; }\n  .insp .resumen td { text-align: center; font-weight: 700; font-size: 7.2pt; }\n  .insp .acciones { font-size: 6.8pt; } .insp .acciones thead th { background: #e2e8f0; font-weight: 700; }\n  .insp .acciones .sub { font-size: 6.2pt; color: #64748b; }\n  .insp .caja { border: 1px solid #cbd5e1; min-height: 20px; padding: 3px 6px; white-space: pre-wrap; font-size: 7.2pt; }\n  .insp .titulo { background: #0A315D; color: #fff; font-size: 7.6pt; font-weight: 700; padding: 2.5px 6px; margin-top: 4px; text-transform: uppercase; }\n  .insp .fotos td { text-align: center; } .insp .fotos img { max-width: 140px; max-height: 100px; object-fit: contain; }\n  .insp .firmas { margin-top: 4px; page-break-inside: avoid; } .insp .firmas td { width: 50%; vertical-align: top; padding: 3px 5px; height: 66px; }\n  .insp .firmas .rol { font-size: 7pt; font-weight: 700; color: #0A315D; text-transform: uppercase; }\n  .insp .firmas .nom { font-size: 7.2pt; font-weight: 700; margin-top: 2px; }\n  .insp .firmas .img { text-align: center; margin-top: 2px; }\n  .insp .firmas img { max-height: 40px; max-width: 200px; }\n  .insp .firmas .sin { color: #94a3b8; font-size: 7pt; display: block; margin-top: 10px; }\n  .insp .firmas td.oculta { display: none; } .insp .firmas td.unica { width: 100%; }\n  .insp .pie { margin-top: 3px; text-align: center; font-size: 6.3pt; color: #64748b; }\n  .insp .lista td { padding: 0 4px; line-height: 1.05; font-size: 6.2pt; }\n  .insp .lista thead th { padding: 1px 3px; }\n  .insp .firmas td { height: 48px; } .insp .firmas img { max-height: 30px; }\n  .insp .sec { margin-top: 3px; padding: 2px 6px; } .insp .enc .logo img { height: 32px; } .insp .datos td { padding: 1.5px 5px; }\n  .insp .crit td { font-size: 6.4pt; padding: 1.5px 5px; } .insp .crit b { color: #0A315D; }\n  .insp .lista td.desc { width: 22%; } .insp .lista td.m { width: 2.6%; text-align: center; font-weight: 700; }\n  .insp .lista td.on-B { background: #f0fdf4; color: #15803d; } .insp .lista td.on-R { background: #fffbeb; color: #b45309; }\n  .insp .lista td.on-M { background: #fef2f2; color: #b91c1c; } .insp .lista td.on-NA { background: #f1f5f9; color: #475569; }\n  .insp .lista td.on-V { background: #fef2f2; color: #b91c1c; }\n  .insp .lista td.obs { width: 27%; } .insp .lista td.fec { width: 6.5%; text-align: center; } .insp .lista td.resp { width: 13%; }\n  .insp .lista td.grupo { background: #e0e7ff; color: #1e3a8a; font-weight: 700; text-transform: uppercase; font-size: 6.6pt; }\n  .insp .lista td.grupo::before { content: attr(data-n) ". "; }\n</style>\n\n<div class="insp">\n  <table class="enc"><tr>\n    <td class="logo"><img src="{{logo_src}}" alt="LOG&amp;SER"></td>\n    <td class="tit"><div class="t1">{{titulo}}</div><div class="t2">ESTADO DE LAS INSTALACIONES, SISTEMAS DE EMERGENCIA Y ÁREAS DE TRABAJO</div></td>\n    <td class="meta"><div class="cod">{{codigo_formato}}</div><div>Versión: {{version_formato}}</div><div>{{fecha_formato}}</div><div class="rad">Radicado {{radicado}}</div></td>\n  </tr></table>\n\n  <div class="sec">1. Responsable de la inspección</div>\n  <table class="datos"><tr>\n    <td><strong>Nombre:</strong> {{inspector_nombre}}</td>\n    <td><strong>Cargo:</strong> {{inspector_cargo}}</td>\n    <td><strong>Fecha de la inspección:</strong> {{fecha_inspeccion}}</td>\n  </tr><tr>\n    <td colspan="2"><strong>Operación:</strong> {{operacion}}</td>\n    <td><strong>{{etiqueta_ubicacion}}:</strong> {{ubicacion}}</td>\n  </tr></table>\n\n  <div class="sec">2. Criterios de inspección</div>\n  <table class="crit"><tr>\n    <td style="width:24%"><b>Estado:</b> Bueno (B) · Regular (R) · Malo (M) · No aplica (NA)</td>\n    <td><b>Valoración A:</b> potencialidad de causar incapacidad permanente o pérdida de alguna parte del cuerpo, incluso la muerte; también daños de considerable valor.<br>\n      <b>Valoración B:</b> potencialidad de ocasionar lesión o enfermedad grave, con incapacidad temporal, o daño a la propiedad medio.<br>\n      <b>Valoración C:</b> potencialidad de lesiones menores, enfermedad leve o daños menores.</td>\n  </tr></table>\n\n  <div class="sec">3. Lista de inspección</div>\n  <table class="lista">\n    <thead>\n      <tr><th rowspan="2" style="text-align:left">Descripción</th><th colspan="4" class="grp">Estado</th><th colspan="3" class="grp">Valoración</th>\n        <th rowspan="2" style="text-align:left">Anomalías detectadas</th><th colspan="2" class="grp">Fecha de revisión</th><th rowspan="2" style="text-align:left">Responsable del cierre</th></tr>\n      <tr><th>B</th><th>R</th><th>M</th><th>NA</th><th>A</th><th>B</th><th>C</th><th>Proyectada</th><th>Cierre</th></tr>\n    </thead>\n    <tbody>{{filas_items}}</tbody>\n  </table>\n  <table class="resumen"><tr>\n    <td>Bueno: {{total_c}}</td><td>Regular o malo: {{total_nc}}</td><td>No aplica: {{total_na}}</td>\n    <td style="color:#0A315D">Cumplimiento: {{cumplimiento}}%</td>\n  </tr></table>\n\n  <div class="sec">4. {{etiqueta_observaciones}}</div>\n  <div class="caja">{{observaciones}}</div>\n\n  {{seccion_fotos}}\n\n  <table class="firmas"><tr>\n    <td class="{{clase_firma_2}}"><div class="rol">Responsable de la inspección</div><div class="nom">{{nombre_firma_2}}</div><div class="img">{{firma_2_html}}</div></td>\n    <td class="{{clase_firma_1}}"><div class="rol">Coordinador o líder de operación</div><div class="nom">{{nombre_firma_1}}</div><div class="img">{{firma_1_html}}</div></td>\n  </tr></table>\n  <div class="pie">Apoyo Logístico y Operativo S.A.S. · Radicado {{radicado}} · Documento electrónico — Ley 527 de 1999</div>\n</div>\n'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Plantillas WHERE nombre_proceso = 'INSP_INSTALACIONES');

-- ── Quién ve la subpestaña (Maestro_Menu sst / Inspeccion Instalaciones): los mismos roles del Ambiental ──
INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'sst', 'Inspeccion Instalaciones', 'AdmSst, LiderSst, Sistema, Gerencia', 1, 'Inspección de Instalaciones Físicas', '/sst?tab=inspeccionessst&subtab=instalaciones', 15, '🏢',
       'Inspección de Instalaciones Físicas (SST-F-010): estado de instalaciones, sistema de emergencia y áreas de trabajo de cada operación (Bueno, Regular, Malo), con valoración del riesgo, anomalías y responsable del cierre.'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Instalaciones' AND Acceso = 1);

INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'sst', 'Inspeccion Instalaciones', 'AuxSst, AuxiliarRSst', 2, 'Inspección de Instalaciones Físicas', '/sst?tab=inspeccionessst&subtab=instalaciones', 15, '🏢',
       'Inspección de Instalaciones Físicas (SST-F-010): estado de instalaciones, sistema de emergencia y áreas de trabajo de cada operación (Bueno, Regular, Malo), con valoración del riesgo, anomalías y responsable del cierre.'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Instalaciones' AND Acceso = 2);

INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'sst', 'Inspeccion Instalaciones', 'AnaSst', 3, 'Inspección de Instalaciones Físicas', '/sst?tab=inspeccionessst&subtab=instalaciones', 15, '🏢',
       'Inspección de Instalaciones Físicas (SST-F-010): estado de instalaciones, sistema de emergencia y áreas de trabajo de cada operación (Bueno, Regular, Malo), con valoración del riesgo, anomalías y responsable del cierre.'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Instalaciones' AND Acceso = 3);

-- Después del despliegue (lo ejecuta la IA cuando el código esté en producción):
--   UPDATE Maestro_Inspecciones_Formato SET activo = 1 WHERE clave = 'instalaciones';

-- Verificación
SELECT clave, codigo, version, tipo_lista, escala, plantilla, activo FROM Maestro_Inspecciones_Formato;
SELECT grupo, COUNT(*) AS puntos FROM Maestro_Inspecciones_Item WHERE formato = 'instalaciones' GROUP BY grupo;
SELECT nombre_proceso, codigo_formato, LENGTH(contenido_html) AS largo FROM Maestro_Plantillas WHERE nombre_proceso = 'INSP_INSTALACIONES';
SELECT ID, Seccion, Acceso, Rol FROM Maestro_Menu WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Instalaciones';
