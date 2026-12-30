-- SST › Inspecciones: SST-F-011 Inspección de Orden y Aseo, versión 1 del 28/05/2026.
-- Lista de chequeo con 51 puntos en 7 secciones (áreas generales, servicios sanitarios, pasillos, áreas de
-- almacenamiento, maquinaria y equipos, EPP y herramientas). El Excel marca SI / NO / N/A; por decisión de William
-- queda Cumple / No cumple / No aplica, como las demás. Se corrigieron tildes y errores de escritura del Excel.
-- "Recomendaciones y compromisos" del Excel es el plan de acción (etiqueta_plan).
-- PDF: Maestro_Plantillas INSP_ORDEN_ASEO (documento 82, Inspecciones SST), hoja oficio al estilo del ATS; las
-- secciones, que en el Excel van en letra vertical, salen como filas de título horizontales.
-- Respaldo: src/templates/inspeccion_sst_orden_aseo.html.
-- Quién lo ve: Maestro_Menu sst / Inspeccion Orden Aseo, con los mismos roles del Ambiental (sin coordinadores),
-- Orden 18 en el menú OTROS (después de Instalaciones Físicas).
-- El formato se crea APAGADO (activo = 0) y se enciende cuando el código nuevo ya esté en producción:
--   UPDATE Maestro_Inspecciones_Formato SET activo = 1 WHERE clave = 'orden_aseo';
-- Solo agrega filas. Se puede ejecutar más de una vez.

INSERT INTO Maestro_Inspecciones_Formato
  (clave, codigo, nombre, titulo_pdf, version, fecha_version, seccion_menu, instruccion, tipo_lista, pide_tipo, pide_ubicacion,
   pide_responsable_area, etiqueta_ubicacion, etiqueta_plan, etiqueta_observaciones, firma_1, firma_2, plantilla, orden, activo)
SELECT 'orden_aseo', 'SST-F-011', 'Inspección de Orden y Aseo', 'INSPECCIÓN DE ORDEN Y ASEO', '1', '2026-05-28', 'Inspeccion Orden Aseo',
       'Verifique cada punto y marque Cumple, No cumple o No aplica. Todo lo que no cumple lleva su observación, y la inspección sus recomendaciones y compromisos.',
       'chequeo', 0, 1, 0, 'Ubicación', 'Recomendaciones y compromisos', 'Observaciones generales',
       'Coordinador', 'Inspector', 'INSP_ORDEN_ASEO', 6, 0
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Inspecciones_Formato WHERE clave = 'orden_aseo');

INSERT IGNORE INTO Maestro_Inspecciones_Item (formato, orden, grupo, texto) VALUES
  ('orden_aseo', 1,  'Áreas generales', 'Las escaleras y plataformas están limpias, en buen estado y libres de obstáculos.'),
  ('orden_aseo', 2,  'Áreas generales', 'Las paredes están limpias y en buen estado.'),
  ('orden_aseo', 3,  'Áreas generales', 'Las ventanas y cristales se encuentran limpios y en buen estado.'),
  ('orden_aseo', 4,  'Áreas generales', 'Patio y alrededores limpios.'),
  ('orden_aseo', 5,  'Áreas generales', 'Fachadas limpias y despejadas.'),
  ('orden_aseo', 6,  'Áreas generales', 'Pisos de entrada y alrededores libres de obstáculos.'),
  ('orden_aseo', 7,  'Áreas generales', 'El sistema de iluminación funciona correctamente y está en buenas condiciones de limpieza.'),
  ('orden_aseo', 8,  'Áreas generales', 'Las señales de seguridad son visibles y claramente identificables.'),
  ('orden_aseo', 9,  'Áreas generales', 'Los sistemas contra incendios están claramente identificados, libres de obstáculos y señalizados.'),
  ('orden_aseo', 10, 'Áreas generales', 'Los baños se encuentran limpios y desinfectados.'),
  ('orden_aseo', 11, 'Áreas generales', 'Existen recipientes de acuerdo con el código de colores en los puestos de trabajo.'),
  ('orden_aseo', 12, 'Áreas generales', 'Se suministra agua potable, fresca y pura en el lugar de trabajo.'),
  ('orden_aseo', 13, 'Áreas generales', 'Las oficinas interiores se encuentran ordenadas.'),
  ('orden_aseo', 14, 'Áreas generales', 'Archivo ordenado y organizado.'),
  ('orden_aseo', 15, 'Áreas generales', 'Escritorios de trabajo ordenados.'),
  ('orden_aseo', 16, 'Áreas generales', 'Teléfonos limpios y en buen estado.'),
  ('orden_aseo', 17, 'Áreas generales', 'Sillas limpias y en buen estado.'),
  ('orden_aseo', 18, 'Áreas generales', 'Las oficinas tienen sus canecas de basura.'),
  ('orden_aseo', 19, 'Áreas generales', 'Se cuenta con suficientes canecas.'),
  ('orden_aseo', 20, 'Áreas generales', 'Las canecas se encuentran etiquetadas.'),
  ('orden_aseo', 21, 'Áreas generales', 'Los desechos son depositados correctamente según su naturaleza.'),
  ('orden_aseo', 22, 'Áreas generales', 'Las canecas están dotadas de bolsas con el respectivo código de colores para la disposición.'),
  ('orden_aseo', 23, 'Áreas generales', 'Puertas interiores y exteriores limpias.'),
  ('orden_aseo', 24, 'Áreas generales', 'Cocina limpia.'),
  ('orden_aseo', 25, 'Áreas generales', 'El cableado se encuentra canalizado.'),
  ('orden_aseo', 26, 'Áreas generales', 'Jardín limpio y en buen estado.'),
  ('orden_aseo', 27, 'Servicios sanitarios', 'Inodoro aseado.'),
  ('orden_aseo', 28, 'Servicios sanitarios', 'Pisos limpios y desinfectados.'),
  ('orden_aseo', 29, 'Servicios sanitarios', 'Puertas limpias.'),
  ('orden_aseo', 30, 'Servicios sanitarios', 'Canecas aseadas.'),
  ('orden_aseo', 31, 'Servicios sanitarios', 'Jabón suficiente y en el lugar adecuado.'),
  ('orden_aseo', 32, 'Servicios sanitarios', 'Toallas limpias y colgadas.'),
  ('orden_aseo', 33, 'Servicios sanitarios', 'Papel higiénico suficiente y en el lugar adecuado.'),
  ('orden_aseo', 34, 'Pasillos', 'Se encuentran limpios, secos, sin desperdicios ni materiales innecesarios.'),
  ('orden_aseo', 35, 'Pasillos', 'Permiten el fácil acceso hacia otros lugares de trabajo, equipos de seguridad y salidas de emergencia.'),
  ('orden_aseo', 36, 'Pasillos', 'Las rutas de evacuación están señalizadas y libres de obstáculos.'),
  ('orden_aseo', 37, 'Áreas de almacenamiento', 'Las áreas se encuentran debidamente señalizadas.'),
  ('orden_aseo', 38, 'Áreas de almacenamiento', 'Los productos, residuos y sustancias almacenadas se encuentran correctamente identificados.'),
  ('orden_aseo', 39, 'Áreas de almacenamiento', 'Los residuos se almacenan en sitios específicos sin invadir el normal desplazamiento por estos lugares.'),
  ('orden_aseo', 40, 'Áreas de almacenamiento', 'Los sitios destinados cumplen con las normas de seguridad establecidas para cada uno.'),
  ('orden_aseo', 41, 'Maquinaria y equipos', 'Se encuentran libres de fugas.'),
  ('orden_aseo', 42, 'Maquinaria y equipos', 'Poseen las medidas de protección necesarias.'),
  ('orden_aseo', 43, 'Maquinaria y equipos', 'Se encuentran limpios y libres de objetos innecesarios.'),
  ('orden_aseo', 44, 'Maquinaria y equipos', 'Se encuentran debidamente señalizados.'),
  ('orden_aseo', 45, 'Elementos de protección personal (EPP)', 'Se encuentran limpios y en buen estado.'),
  ('orden_aseo', 46, 'Elementos de protección personal (EPP)', 'Se almacenan en lugares específicos de uso personal (lockers).'),
  ('orden_aseo', 47, 'Elementos de protección personal (EPP)', 'Son utilizados de forma adecuada.'),
  ('orden_aseo', 48, 'Herramientas', 'Existe un lugar adecuado para su almacenamiento una vez son utilizadas.'),
  ('orden_aseo', 49, 'Herramientas', 'Se encuentran en buenas condiciones para su uso.'),
  ('orden_aseo', 50, 'Herramientas', 'Se almacenan limpias una vez son utilizadas.'),
  ('orden_aseo', 51, 'Herramientas', 'Están debidamente identificadas.');

-- ── Diseño del PDF (Maestro_Plantillas) ─────────────────────────────────────
INSERT INTO Maestro_Plantillas
  (nombre_proceso, id_config_doc, observaciones, codigo_formato, version_formato, fecha_version,
   tabla_datos, id_campo_fk, bucket_carpeta, requiere_firma_trabajador, activo, version, contenido_html)
SELECT 'INSP_ORDEN_ASEO', 82, 'Inspección de Orden y Aseo (SST › Inspecciones). Hoja oficio con secciones numeradas, al estilo del ATS.', 'SST-F-011', '1', '2026-05-28',
       'Dynamic_Inspecciones_SST', 'id', 'talenthub_central', 0, 1, 1, '<style>\n  /* SST-F-011 Inspección de Orden y Aseo (Maestro_Plantillas INSP_ORDEN_ASEO), al estilo del ATS. Las secciones del\n     Excel (que allá van en letra vertical) salen aquí como filas de título horizontales numeradas 2.1, 2.2…\n     Hoja oficio, letra compacta y bloques numerados. Las filas (con el nombre de cada sección en td.grupo[data-n]),\n     firmas, fotos y datos los llena src/services/inspeccionesSst.js. Código, versión y fecha del formato:\n     columnas codigo_formato, version_formato y fecha_version de la fila en Maestro_Plantillas. */\n  @page { size: legal portrait; margin: 6mm 8mm 6mm 8mm; }\n  .insp { font-family: Arial, Helvetica, sans-serif; color: #1e293b; font-size: 7.3pt; line-height: 1.25; }\n  .insp * { box-sizing: border-box; }\n  .insp table { width: 100%; border-collapse: collapse; }\n  .insp td, .insp th { border: 1px solid #cbd5e1; padding: 3px 5px; vertical-align: middle; }\n  .insp .sec { background: #0A315D; color: #fff; font-size: 7.6pt; font-weight: 700; padding: 2.5px 6px; letter-spacing: .3px; margin-top: 3px; text-transform: uppercase; }\n  .insp .enc td { text-align: center; }\n  .insp .enc .logo { width: 25%; background: #fff; padding: 4px; } .insp .enc .logo img { height: 40px; max-width: 150px; object-fit: contain; }\n  .insp .enc .tit { width: 55%; background: #0A315D; color: #fff; padding: 4px 8px; }\n  .insp .enc .tit .t1 { font-size: 9pt; font-weight: 700; letter-spacing: .3px; text-transform: uppercase; }\n  .insp .enc .tit .t2 { font-size: 6.8pt; color: #dbeafe; margin-top: 1px; }\n  .insp .enc .meta { width: 20%; font-size: 6.8pt; background: #f8fafc; padding: 3px 6px; }\n  .insp .enc .meta .cod { font-weight: 700; color: #0A315D; } .insp .enc .meta .rad { margin-top: 2px; font-size: 6.2pt; color: #0A315D; font-weight: 700; }\n  .insp .datos td { font-size: 7.2pt; width: 50%; padding: 2px 5px; }\n  .insp .datos .crit { background: #fffbeb; color: #92400e; font-size: 6.6pt; font-style: italic; }\n  .insp .lista { font-size: 6.8pt; }\n  .insp .lista td { padding: 1px 5px; }\n  .insp .lista thead th { background: #e2e8f0; color: #0f172a; font-weight: 700; }\n  .insp .lista .grupo { background: #1e3a8a; color: #fff; font-weight: 700; font-size: 6.9pt; text-transform: uppercase; padding: 1.5px 6px; }\n  .insp .lista .grupo::before { content: "2." attr(data-n) "  "; }\n  .insp .lista .num { width: 5%; text-align: center; font-weight: 700; color: #475569; }\n  .insp .lista .res { width: 11%; text-align: center; font-weight: 700; }\n  .insp .res-C { background: #f0fdf4; color: #15803d; } .insp .res-NC { background: #fef2f2; color: #b91c1c; } .insp .res-NA { background: #f1f5f9; color: #475569; }\n  .insp .lista .obs { width: 27%; font-size: 6.4pt; color: #475569; }\n  .insp .resumen td { text-align: center; font-weight: 700; font-size: 7.2pt; }\n  .insp .caja { border: 1px solid #cbd5e1; min-height: 22px; padding: 4px 6px; white-space: pre-wrap; font-size: 7.2pt; }\n  .insp .titulo { background: #0A315D; color: #fff; font-size: 7.6pt; font-weight: 700; padding: 3.5px 6px; margin-top: 4px; text-transform: uppercase; }\n  .insp .fotos td { text-align: center; } .insp .fotos img { max-width: 150px; max-height: 110px; object-fit: contain; }\n  .insp .firmas { margin-top: 4px; page-break-inside: avoid; } .insp .firmas td { width: 50%; vertical-align: top; padding: 3px 5px; height: 70px; }\n  .insp .firmas .rol { font-size: 7pt; font-weight: 700; color: #0A315D; text-transform: uppercase; }\n  .insp .firmas .nom { font-size: 7.2pt; font-weight: 700; margin-top: 2px; }\n  .insp .firmas .img { text-align: center; margin-top: 4px; }\n  .insp .firmas img { max-height: 42px; max-width: 200px; }\n  .insp .firmas .sin { color: #94a3b8; font-size: 7pt; display: block; margin-top: 10px; }\n  .insp .firmas td.oculta { display: none; } .insp .firmas td.unica { width: 100%; }\n  .insp .pie { margin-top: 3px; text-align: center; font-size: 6.3pt; color: #64748b; }\n</style>\n\n<div class="insp">\n  <!-- ENCABEZADO OFICIAL -->\n  <table class="enc"><tr>\n    <td class="logo"><img src="{{logo_src}}" alt="LOG&amp;SER"></td>\n    <td class="tit"><div class="t1">{{titulo}}</div><div class="t2">ÁREAS, SERVICIOS, ALMACENAMIENTO, EQUIPOS, EPP Y HERRAMIENTAS</div></td>\n    <td class="meta"><div class="cod">{{codigo_formato}}</div><div>Versión: {{version_formato}}</div><div>{{fecha_formato}}</div><div class="rad">Radicado {{radicado}}</div></td>\n  </tr></table>\n\n  <!-- 1. DATOS GENERALES -->\n  <div class="sec">1. Datos generales</div>\n  <table class="datos">\n    <tr><td><strong>Centro de trabajo:</strong> {{operacion}}</td><td><strong>Fecha:</strong> {{fecha_inspeccion}}</td></tr>\n    <tr><td><strong>Inspector:</strong> {{inspector_nombre}}</td><td><strong>{{etiqueta_ubicacion}}:</strong> {{ubicacion}}</td></tr>\n    <tr><td><strong>Cargo del inspector:</strong> {{inspector_cargo}}</td><td><strong>Tipo de inspección:</strong> Orden y aseo</td></tr>\n    <tr><td colspan="2" class="crit"><strong>Criterios de evaluación:</strong> Cumple · No cumple · No aplica. Todo punto que no cumple lleva su observación, y la inspección sus recomendaciones y compromisos.</td></tr>\n  </table>\n\n  <!-- 2. LISTA DE VERIFICACIÓN POR SECCIONES -->\n  <div class="sec">2. Lista de verificación</div>\n  <table class="lista">\n    <thead><tr><th>Ítem</th><th style="text-align:left">Aspecto a verificar</th><th>Estado</th><th style="text-align:left">Observaciones</th></tr></thead>\n    <tbody>{{filas_items}}</tbody>\n  </table>\n  <table class="resumen"><tr>\n    <td>Cumple: {{total_c}}</td><td>No cumple: {{total_nc}}</td><td>No aplica: {{total_na}}</td>\n    <td style="color:#0A315D">Cumplimiento: {{cumplimiento}}%</td>\n  </tr></table>\n\n  <!-- 3 y 4. CONDICIONES INSEGURAS Y ACCIONES -->\n  <div class="sec">3. {{etiqueta_plan}}</div>\n  <div class="caja">{{plan_accion}}</div>\n  <div class="sec">4. {{etiqueta_observaciones}}</div>\n  <div class="caja">{{observaciones}}</div>\n\n  <!-- REGISTRO FOTOGRÁFICO (si hay) -->\n  {{seccion_fotos}}\n\n  <!-- FIRMAS -->\n  <table class="firmas"><tr>\n    <td class="{{clase_firma_2}}"><div class="rol">Inspeccionó</div><div class="nom">{{nombre_firma_2}}</div><div class="img">{{firma_2_html}}</div></td>\n    <td class="{{clase_firma_1}}"><div class="rol">Coordinador o líder de operación</div><div class="nom">{{nombre_firma_1}}</div><div class="img">{{firma_1_html}}</div></td>\n  </tr></table>\n  <div class="pie">Apoyo Logístico y Operativo S.A.S. · Radicado {{radicado}} · Documento electrónico — Ley 527 de 1999</div>\n</div>\n'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Plantillas WHERE nombre_proceso = 'INSP_ORDEN_ASEO');

-- ── Quién ve la subpestaña (Maestro_Menu sst / Inspeccion Orden Aseo): los mismos roles del Ambiental ──
INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'sst', 'Inspeccion Orden Aseo', 'AdmSst, LiderSst, Sistema, Gerencia', 1, 'Inspección de Orden y Aseo', '/sst?tab=inspeccionessst&subtab=orden_aseo', 18, '🧹',
       'Inspección de Orden y Aseo (SST-F-011): áreas, servicios sanitarios, almacenamiento, equipos, EPP y herramientas por operación, con firma del inspector y del coordinador.'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Orden Aseo' AND Acceso = 1);

INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'sst', 'Inspeccion Orden Aseo', 'AuxSst, AuxiliarRSst', 2, 'Inspección de Orden y Aseo', '/sst?tab=inspeccionessst&subtab=orden_aseo', 18, '🧹',
       'Inspección de Orden y Aseo (SST-F-011): áreas, servicios sanitarios, almacenamiento, equipos, EPP y herramientas por operación, con firma del inspector y del coordinador.'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Orden Aseo' AND Acceso = 2);

INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'sst', 'Inspeccion Orden Aseo', 'AnaSst', 3, 'Inspección de Orden y Aseo', '/sst?tab=inspeccionessst&subtab=orden_aseo', 18, '🧹',
       'Inspección de Orden y Aseo (SST-F-011): áreas, servicios sanitarios, almacenamiento, equipos, EPP y herramientas por operación, con firma del inspector y del coordinador.'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Orden Aseo' AND Acceso = 3);

-- Verificación
SELECT clave, codigo, version, tipo_lista, pide_ubicacion, etiqueta_plan, plantilla, orden, activo FROM Maestro_Inspecciones_Formato WHERE clave = 'orden_aseo';
SELECT grupo, COUNT(*) AS puntos FROM Maestro_Inspecciones_Item WHERE formato = 'orden_aseo' GROUP BY grupo ORDER BY MIN(orden);
SELECT nombre_proceso, codigo_formato, version_formato, LENGTH(contenido_html) AS largo FROM Maestro_Plantillas WHERE nombre_proceso = 'INSP_ORDEN_ASEO';
SELECT ID, Seccion, Acceso, Rol, Orden FROM Maestro_Menu WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Orden Aseo';
