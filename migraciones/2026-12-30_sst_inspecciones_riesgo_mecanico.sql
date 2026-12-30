-- SST › Inspecciones: tercer formato, SST-F-017 Inspección de Seguridad (Riesgo Mecánico), versión 02 del 14/08/2026.
-- Lista de chequeo Cumple / No cumple / No aplica con 10 secciones (condiciones del área, muelles y rampas, vehículo,
-- descarpe, manipulación de la carga, estibas, estibador manual, operación, vinipelado y EPP): 48 aspectos.
-- El Word trae 61, pero 13 estaban copiados igual (29-34, 38, 49-53 y 57); por decisión de William se quitaron.
-- Datos generales propios del formato, que el motor común aprende como opciones de cada formato:
--   · Maestro_Inspecciones_Formato.pide_responsable_area: 1 pide el nombre del responsable del área (texto libre).
--   · Maestro_Inspecciones_Formato.etiqueta_ubicacion / etiqueta_plan / etiqueta_observaciones: cómo se llaman en
--     ese formato la ubicación, el plan de acción y las observaciones (vacías: Ubicación, Plan de acción y
--     Observaciones generales). Aquí: Área inspeccionada, Acciones requeridas y Condiciones inseguras detectadas.
--   · Dynamic_Inspecciones_SST.responsable_area.
-- PDF: Maestro_Plantillas INSP_RIESGO_MECANICO (documento 82, Inspecciones SST), en hoja oficio al estilo del ATS.
-- Respaldo: src/templates/inspeccion_sst_secciones.html.
-- Quién lo ve: Maestro_Menu sst / Inspeccion Riesgo Mecanico, con los mismos roles del Ambiental (sin coordinadores).
-- Registrar y eliminar: los mismos parámetros de Config_Parametros sst / Inspecciones (no se agregan filas).
-- Solo agrega columnas y filas. Se puede ejecutar más de una vez.

SET @c = (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_Inspecciones_Formato' AND COLUMN_NAME = 'pide_responsable_area');
SET @s = IF(@c = 0, 'ALTER TABLE Maestro_Inspecciones_Formato ADD COLUMN pide_responsable_area tinyint(1) NOT NULL DEFAULT 0 COMMENT ''1: pide el nombre del responsable del área'' AFTER pide_ubicacion', 'SELECT 1');
PREPARE e FROM @s; EXECUTE e; DEALLOCATE PREPARE e;

SET @c = (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_Inspecciones_Formato' AND COLUMN_NAME = 'etiqueta_ubicacion');
SET @s = IF(@c = 0, 'ALTER TABLE Maestro_Inspecciones_Formato ADD COLUMN etiqueta_ubicacion varchar(80) DEFAULT NULL COMMENT ''Nombre del campo ubicación en este formato (vacío: Ubicación)'' AFTER pide_responsable_area', 'SELECT 1');
PREPARE e FROM @s; EXECUTE e; DEALLOCATE PREPARE e;

SET @c = (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_Inspecciones_Formato' AND COLUMN_NAME = 'etiqueta_plan');
SET @s = IF(@c = 0, 'ALTER TABLE Maestro_Inspecciones_Formato ADD COLUMN etiqueta_plan varchar(80) DEFAULT NULL COMMENT ''Nombre del plan de acción en este formato (vacío: Plan de acción)'' AFTER etiqueta_ubicacion', 'SELECT 1');
PREPARE e FROM @s; EXECUTE e; DEALLOCATE PREPARE e;

SET @c = (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_Inspecciones_Formato' AND COLUMN_NAME = 'etiqueta_observaciones');
SET @s = IF(@c = 0, 'ALTER TABLE Maestro_Inspecciones_Formato ADD COLUMN etiqueta_observaciones varchar(80) DEFAULT NULL COMMENT ''Nombre de las observaciones en este formato (vacío: Observaciones generales)'' AFTER etiqueta_plan', 'SELECT 1');
PREPARE e FROM @s; EXECUTE e; DEALLOCATE PREPARE e;

SET @c = (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Dynamic_Inspecciones_SST' AND COLUMN_NAME = 'responsable_area');
SET @s = IF(@c = 0, 'ALTER TABLE Dynamic_Inspecciones_SST ADD COLUMN responsable_area varchar(160) DEFAULT NULL COMMENT ''Responsable del área inspeccionada (texto libre)'' AFTER ubicacion', 'SELECT 1');
PREPARE e FROM @s; EXECUTE e; DEALLOCATE PREPARE e;

-- ── SST-F-017 Inspección de Seguridad (Riesgo Mecánico) ─────────────────────
INSERT INTO Maestro_Inspecciones_Formato
  (clave, codigo, nombre, titulo_pdf, version, fecha_version, seccion_menu, instruccion, tipo_lista, pide_tipo, pide_ubicacion,
   pide_responsable_area, etiqueta_ubicacion, etiqueta_plan, etiqueta_observaciones, firma_1, firma_2, plantilla, orden, activo)
SELECT 'riesgo_mecanico', 'SST-F-017', 'Inspección de Riesgo Mecánico', 'INSPECCIÓN DE SEGURIDAD (RIESGO MECÁNICO)', '02', '2026-08-14', 'Inspeccion Riesgo Mecanico',
       'Verifique cada aspecto y marque Cumple, No cumple o No aplica. Todo lo que no cumple lleva su observación y una acción requerida.',
       'chequeo', 0, 1, 1, 'Área inspeccionada', 'Acciones requeridas', 'Condiciones inseguras detectadas',
       'Coordinador', 'Inspector', 'INSP_RIESGO_MECANICO', 3, 1
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Inspecciones_Formato WHERE clave = 'riesgo_mecanico');

INSERT IGNORE INTO Maestro_Inspecciones_Item (formato, orden, grupo, texto) VALUES
  ('riesgo_mecanico', 1,  'Condiciones del área', 'El área de cargue y descargue se encuentra libre de obstáculos.'),
  ('riesgo_mecanico', 2,  'Condiciones del área', 'Las rutas de circulación peatonal permanecen despejadas.'),
  ('riesgo_mecanico', 3,  'Condiciones del área', 'Las áreas de circulación de montacargas se encuentran identificadas.'),
  ('riesgo_mecanico', 4,  'Condiciones del área', 'Existe separación segura entre peatones y equipos móviles.'),
  ('riesgo_mecanico', 5,  'Condiciones del área', 'Las zonas de almacenamiento temporal están definidas.'),
  ('riesgo_mecanico', 6,  'Condiciones del área', 'Existe señalización de seguridad en el área.'),
  ('riesgo_mecanico', 7,  'Condiciones del área', 'Los pisos se encuentran en buenas condiciones, sin huecos o desniveles que afecten la operación.'),
  ('riesgo_mecanico', 8,  'Muelles, rampas y diferencias de nivel', 'Las rampas utilizadas se encuentran en buen estado estructural.'),
  ('riesgo_mecanico', 9,  'Muelles, rampas y diferencias de nivel', 'Las rampas no presentan fisuras, corrosión o deformaciones.'),
  ('riesgo_mecanico', 10, 'Muelles, rampas y diferencias de nivel', 'Las rampas cuentan con un sistema de anclaje o fijación seguro.'),
  ('riesgo_mecanico', 11, 'Muelles, rampas y diferencias de nivel', 'No se utilizan elementos improvisados para nivelar diferencias de altura.'),
  ('riesgo_mecanico', 12, 'Muelles, rampas y diferencias de nivel', 'El espacio entre vehículo y muelle no representa riesgo de caída.'),
  ('riesgo_mecanico', 13, 'Muelles, rampas y diferencias de nivel', 'Las operaciones sin muelle cuentan con controles para prevenir accidentes.'),
  ('riesgo_mecanico', 14, 'Vehículo', 'El vehículo permanece inmovilizado durante la operación.'),
  ('riesgo_mecanico', 15, 'Vehículo', 'Las compuertas se encuentran aseguradas.'),
  ('riesgo_mecanico', 16, 'Vehículo', 'La carga se observa estable antes del descarpe.'),
  ('riesgo_mecanico', 17, 'Vehículo', 'No existen productos apoyados contra las puertas del vehículo.'),
  ('riesgo_mecanico', 18, 'Descarpe', 'El descarpe se realiza desde una posición segura.'),
  ('riesgo_mecanico', 19, 'Descarpe', 'Se dispone de medios seguros para acceder a la parte superior del vehículo cuando es necesario.'),
  ('riesgo_mecanico', 20, 'Descarpe', 'No se utilizan las compuertas ni bordes del vehículo como medio de acceso.'),
  ('riesgo_mecanico', 21, 'Descarpe', 'Las correas son retiradas de manera controlada.'),
  ('riesgo_mecanico', 22, 'Descarpe', 'Los trabajadores permanecen fuera de la línea de caída de la carga.'),
  ('riesgo_mecanico', 23, 'Manipulación de la carga', 'Los arrumes presentan estabilidad.'),
  ('riesgo_mecanico', 24, 'Manipulación de la carga', 'La altura del arrume permite una movilización segura.'),
  ('riesgo_mecanico', 25, 'Manipulación de la carga', 'La carga no limita la visibilidad del operador.'),
  ('riesgo_mecanico', 26, 'Manipulación de la carga', 'La mercancía se encuentra completamente apoyada sobre la estiba.'),
  ('riesgo_mecanico', 27, 'Manipulación de la carga', 'Se utilizan elementos de estabilización cuando la carga lo requiere.'),
  ('riesgo_mecanico', 28, 'Manipulación de la carga', 'No existen productos sueltos con riesgo de caída.'),
  ('riesgo_mecanico', 29, 'Estibas', 'Las estibas utilizadas están en buen estado.'),
  ('riesgo_mecanico', 30, 'Estibas', 'No presentan tablas fracturadas o deformadas.'),
  ('riesgo_mecanico', 31, 'Estibas', 'Soportan adecuadamente la carga transportada.'),
  ('riesgo_mecanico', 32, 'Estibador manual', 'Las ruedas se encuentran en buen estado.'),
  ('riesgo_mecanico', 33, 'Estibador manual', 'Las horquillas no presentan deformaciones.'),
  ('riesgo_mecanico', 34, 'Estibador manual', 'El sistema hidráulico funciona correctamente.'),
  ('riesgo_mecanico', 35, 'Estibador manual', 'No existen fugas hidráulicas.'),
  ('riesgo_mecanico', 36, 'Estibador manual', 'La capacidad del equipo es adecuada para la carga movilizada.'),
  ('riesgo_mecanico', 37, 'Operación', 'El operador mantiene control permanente del estibador.'),
  ('riesgo_mecanico', 38, 'Operación', 'La velocidad de desplazamiento es segura.'),
  ('riesgo_mecanico', 39, 'Operación', 'No se transportan personas sobre los equipos.'),
  ('riesgo_mecanico', 40, 'Operación', 'No existen peatones dentro de la trayectoria del equipo.'),
  ('riesgo_mecanico', 41, 'Operación', 'Se mantiene comunicación con el operador del montacargas cuando existe interacción.'),
  ('riesgo_mecanico', 42, 'Vinipelado y desvinipelado', 'La carga permanece estable durante el retiro del vinipel.'),
  ('riesgo_mecanico', 43, 'Vinipelado y desvinipelado', 'El papel separador se retira de forma controlada.'),
  ('riesgo_mecanico', 44, 'Vinipelado y desvinipelado', 'Los residuos de vinipel no permanecen sobre las áreas de circulación.'),
  ('riesgo_mecanico', 45, 'Elementos de protección personal', 'El personal utiliza botas de seguridad.'),
  ('riesgo_mecanico', 46, 'Elementos de protección personal', 'Utiliza guantes adecuados.'),
  ('riesgo_mecanico', 47, 'Elementos de protección personal', 'Usa chaleco reflectivo cuando aplica.'),
  ('riesgo_mecanico', 48, 'Elementos de protección personal', 'Los EPP se encuentran en buen estado.');

-- ── Diseño del PDF (Maestro_Plantillas) ─────────────────────────────────────
INSERT INTO Maestro_Plantillas
  (nombre_proceso, id_config_doc, observaciones, codigo_formato, version_formato, fecha_version,
   tabla_datos, id_campo_fk, bucket_carpeta, requiere_firma_trabajador, activo, version, contenido_html)
SELECT 'INSP_RIESGO_MECANICO', 82, 'Inspección de Seguridad (Riesgo Mecánico) (SST › Inspecciones). Hoja oficio con secciones numeradas, al estilo del ATS.', 'SST-F-017', '02', '2026-08-14',
       'Dynamic_Inspecciones_SST', 'id', 'talenthub_central', 0, 1, 1, '<style>\n  /* Plantilla de inspecciones SST con varias secciones, al estilo del ATS (Maestro_Plantillas INSP_RIESGO_MECANICO).\n     Hoja oficio, letra compacta y bloques numerados. Las filas (con el nombre de cada sección en td.grupo[data-n]),\n     firmas, fotos y datos los llena src/services/inspeccionesSst.js. Código, versión y fecha del formato:\n     columnas codigo_formato, version_formato y fecha_version de la fila en Maestro_Plantillas. */\n  @page { size: legal portrait; margin: 6mm 8mm 6mm 8mm; }\n  .insp { font-family: Arial, Helvetica, sans-serif; color: #1e293b; font-size: 7.3pt; line-height: 1.25; }\n  .insp * { box-sizing: border-box; }\n  .insp table { width: 100%; border-collapse: collapse; }\n  .insp td, .insp th { border: 1px solid #cbd5e1; padding: 3px 5px; vertical-align: middle; }\n  .insp .sec { background: #0A315D; color: #fff; font-size: 7.6pt; font-weight: 700; padding: 2.5px 6px; letter-spacing: .3px; margin-top: 3px; text-transform: uppercase; }\n  .insp .enc td { text-align: center; }\n  .insp .enc .logo { width: 25%; background: #fff; padding: 4px; } .insp .enc .logo img { height: 40px; max-width: 150px; object-fit: contain; }\n  .insp .enc .tit { width: 55%; background: #0A315D; color: #fff; padding: 4px 8px; }\n  .insp .enc .tit .t1 { font-size: 9pt; font-weight: 700; letter-spacing: .3px; text-transform: uppercase; }\n  .insp .enc .tit .t2 { font-size: 6.8pt; color: #dbeafe; margin-top: 1px; }\n  .insp .enc .meta { width: 20%; font-size: 6.8pt; background: #f8fafc; padding: 3px 6px; }\n  .insp .enc .meta .cod { font-weight: 700; color: #0A315D; } .insp .enc .meta .rad { margin-top: 2px; font-size: 6.2pt; color: #0A315D; font-weight: 700; }\n  .insp .datos td { font-size: 7.2pt; width: 50%; padding: 2px 5px; }\n  .insp .datos .crit { background: #fffbeb; color: #92400e; font-size: 6.6pt; font-style: italic; }\n  .insp .lista { font-size: 6.8pt; }\n  .insp .lista td { padding: 1px 5px; }\n  .insp .lista thead th { background: #e2e8f0; color: #0f172a; font-weight: 700; }\n  .insp .lista .grupo { background: #1e3a8a; color: #fff; font-weight: 700; font-size: 6.9pt; text-transform: uppercase; padding: 1.5px 6px; }\n  .insp .lista .grupo::before { content: "2." attr(data-n) "  "; }\n  .insp .lista .num { width: 5%; text-align: center; font-weight: 700; color: #475569; }\n  .insp .lista .res { width: 11%; text-align: center; font-weight: 700; }\n  .insp .res-C { background: #f0fdf4; color: #15803d; } .insp .res-NC { background: #fef2f2; color: #b91c1c; } .insp .res-NA { background: #f1f5f9; color: #475569; }\n  .insp .lista .obs { width: 27%; font-size: 6.4pt; color: #475569; }\n  .insp .resumen td { text-align: center; font-weight: 700; font-size: 7.2pt; }\n  .insp .caja { border: 1px solid #cbd5e1; min-height: 22px; padding: 4px 6px; white-space: pre-wrap; font-size: 7.2pt; }\n  .insp .titulo { background: #0A315D; color: #fff; font-size: 7.6pt; font-weight: 700; padding: 3.5px 6px; margin-top: 4px; text-transform: uppercase; }\n  .insp .fotos td { text-align: center; } .insp .fotos img { max-width: 150px; max-height: 110px; object-fit: contain; }\n  .insp .firmas { margin-top: 4px; page-break-inside: avoid; } .insp .firmas td { width: 50%; vertical-align: top; padding: 3px 5px; height: 70px; }\n  .insp .firmas .rol { font-size: 7pt; font-weight: 700; color: #0A315D; text-transform: uppercase; }\n  .insp .firmas .nom { font-size: 7.2pt; font-weight: 700; margin-top: 2px; }\n  .insp .firmas .img { text-align: center; margin-top: 4px; }\n  .insp .firmas img { max-height: 42px; max-width: 200px; }\n  .insp .firmas .sin { color: #94a3b8; font-size: 7pt; display: block; margin-top: 10px; }\n  .insp .firmas td.oculta { display: none; } .insp .firmas td.unica { width: 100%; }\n  .insp .pie { margin-top: 3px; text-align: center; font-size: 6.3pt; color: #64748b; }\n</style>\n\n<div class="insp">\n  <!-- ENCABEZADO OFICIAL -->\n  <table class="enc"><tr>\n    <td class="logo"><img src="{{logo_src}}" alt="LOG&amp;SER"></td>\n    <td class="tit"><div class="t1">{{titulo}}</div><div class="t2">CARGUE, DESCARGUE Y MANIPULACIÓN DE MERCANCÍAS</div></td>\n    <td class="meta"><div class="cod">{{codigo_formato}}</div><div>Versión: {{version_formato}}</div><div>{{fecha_formato}}</div><div class="rad">Radicado {{radicado}}</div></td>\n  </tr></table>\n\n  <!-- 1. DATOS GENERALES -->\n  <div class="sec">1. Datos generales</div>\n  <table class="datos">\n    <tr><td><strong>Centro de trabajo:</strong> {{operacion}}</td><td><strong>Fecha:</strong> {{fecha_inspeccion}}</td></tr>\n    <tr><td><strong>Inspector:</strong> {{inspector_nombre}}</td><td><strong>{{etiqueta_ubicacion}}:</strong> {{ubicacion}}</td></tr>\n    <tr><td><strong>Responsable del área:</strong> {{responsable_area}}</td><td><strong>Cargo del inspector:</strong> {{inspector_cargo}}</td></tr>\n    <tr><td colspan="2" class="crit"><strong>Criterios de evaluación:</strong> Cumple · No cumple · No aplica. Todo punto que no cumple lleva su observación y una acción requerida.</td></tr>\n  </table>\n\n  <!-- 2. LISTA DE VERIFICACIÓN POR SECCIONES -->\n  <div class="sec">2. Lista de verificación</div>\n  <table class="lista">\n    <thead><tr><th>Ítem</th><th style="text-align:left">Aspecto a verificar</th><th>Estado</th><th style="text-align:left">Observaciones</th></tr></thead>\n    <tbody>{{filas_items}}</tbody>\n  </table>\n  <table class="resumen"><tr>\n    <td>Cumple: {{total_c}}</td><td>No cumple: {{total_nc}}</td><td>No aplica: {{total_na}}</td>\n    <td style="color:#0A315D">Cumplimiento: {{cumplimiento}}%</td>\n  </tr></table>\n\n  <!-- 3 y 4. CONDICIONES INSEGURAS Y ACCIONES -->\n  <div class="sec">3. {{etiqueta_observaciones}}</div>\n  <div class="caja">{{observaciones}}</div>\n  <div class="sec">4. {{etiqueta_plan}}</div>\n  <div class="caja">{{plan_accion}}</div>\n\n  <!-- REGISTRO FOTOGRÁFICO (si hay) -->\n  {{seccion_fotos}}\n\n  <!-- FIRMAS -->\n  <table class="firmas"><tr>\n    <td class="{{clase_firma_2}}"><div class="rol">Persona que realiza la inspección</div><div class="nom">{{nombre_firma_2}}</div><div class="img">{{firma_2_html}}</div></td>\n    <td class="{{clase_firma_1}}"><div class="rol">Coordinador o líder de operación</div><div class="nom">{{nombre_firma_1}}</div><div class="img">{{firma_1_html}}</div></td>\n  </tr></table>\n  <div class="pie">Apoyo Logístico y Operativo S.A.S. · Radicado {{radicado}} · Documento electrónico — Ley 527 de 1999</div>\n</div>\n'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Plantillas WHERE nombre_proceso = 'INSP_RIESGO_MECANICO');

-- ── Quién ve la subpestaña (Maestro_Menu sst / Inspeccion Riesgo Mecanico): los mismos roles del Ambiental ──
INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'sst', 'Inspeccion Riesgo Mecanico', 'AdmSst, LiderSst, Sistema, Gerencia', 1, 'Inspección de Riesgo Mecánico', '/sst?tab=inspeccionessst&subtab=riesgo_mecanico', 13, '⚙',
       'Inspección de Seguridad - Riesgo Mecánico (SST-F-017): cargue, descargue y manipulación de mercancías por operación, con firma del inspector y del coordinador.'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Riesgo Mecanico' AND Acceso = 1);

INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'sst', 'Inspeccion Riesgo Mecanico', 'AuxSst, AuxiliarRSst', 2, 'Inspección de Riesgo Mecánico', '/sst?tab=inspeccionessst&subtab=riesgo_mecanico', 13, '⚙',
       'Inspección de Seguridad - Riesgo Mecánico (SST-F-017): cargue, descargue y manipulación de mercancías por operación, con firma del inspector y del coordinador.'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Riesgo Mecanico' AND Acceso = 2);

INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'sst', 'Inspeccion Riesgo Mecanico', 'AnaSst', 3, 'Inspección de Riesgo Mecánico', '/sst?tab=inspeccionessst&subtab=riesgo_mecanico', 13, '⚙',
       'Inspección de Seguridad - Riesgo Mecánico (SST-F-017): cargue, descargue y manipulación de mercancías por operación, con firma del inspector y del coordinador.'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Riesgo Mecanico' AND Acceso = 3);

-- Verificación
SELECT clave, codigo, version, tipo_lista, pide_tipo, pide_ubicacion, pide_responsable_area, etiqueta_ubicacion, etiqueta_plan, etiqueta_observaciones, plantilla FROM Maestro_Inspecciones_Formato;
SELECT formato, grupo, COUNT(*) AS aspectos FROM Maestro_Inspecciones_Item WHERE formato = 'riesgo_mecanico' GROUP BY formato, grupo ORDER BY MIN(orden);
SELECT nombre_proceso, codigo_formato, version_formato, LENGTH(contenido_html) AS largo FROM Maestro_Plantillas WHERE nombre_proceso = 'INSP_RIESGO_MECANICO';
SELECT ID, Seccion, Acceso, Rol FROM Maestro_Menu WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Riesgo Mecanico';
