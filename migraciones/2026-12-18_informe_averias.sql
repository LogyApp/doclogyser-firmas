-- Contabilidad › Informe de averías (fase 1): tablas, menú, documento en Cloud Docs, plantilla del PDF y parámetros.
-- Código: src/services/informeAverias.js, src/routes/informeAverias.js, public/js/contabilidad-averias.js,
-- src/views/informeaverias/form.html. Plantilla también en migraciones/plantillas/informe_averias.html.
-- Se puede ejecutar más de una vez. Sin variables ni PREPARE.

-- ── 1. Tablas ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS Dynamic_Averias (
  id_averia          CHAR(36)      NOT NULL,
  consecutivo        INT           NOT NULL AUTO_INCREMENT COMMENT 'Número del radicado (AV-000001)',
  estado             VARCHAR(20)   NOT NULL DEFAULT 'Borrador' COMMENT 'Borrador / Registrado / Anulado',
  operacion          VARCHAR(100)  NULL,
  regional           VARCHAR(50)   NULL,
  coordinador        VARCHAR(200)  NULL,
  fecha_hora_evento  DATETIME      NULL,
  lugar_evento       VARCHAR(255)  NULL,
  costo_total        DECIMAL(16,2) NOT NULL DEFAULT 0 COMMENT 'Suma de Dynamic_Averias_Productos.total',
  valor_recuperado   DECIMAL(16,2) NOT NULL DEFAULT 0 COMMENT 'Suma de los descuentos a trabajadores',
  descripcion        TEXT          NULL COMMENT 'Qué pasó',
  analisis_causas    TEXT          NULL COMMENT 'Por qué pasó',
  plan_accion        TEXT          NULL COMMENT 'Qué se hará para que no vuelva a pasar (acción inmediata del disciplinario)',
  comentarios_fotos  TEXT          NULL,
  usuario            VARCHAR(100)  NOT NULL COMMENT 'Maestro_Usuarios.ID de quien registra',
  nombre_registra    VARCHAR(150)  NULL,
  cargo_registra     VARCHAR(150)  NULL,
  url_firma          VARCHAR(500)  NULL,
  fecha_firma        DATETIME      NULL,
  fecha_registro     DATETIME      NULL COMMENT 'Fecha y hora de Bogotá al guardar y enviar',
  url_doc            VARCHAR(500)  NULL,
  motivo_anulacion   VARCHAR(500)  NULL,
  anulado_por        VARCHAR(100)  NULL,
  fecha_anulacion    DATETIME      NULL,
  fecha_creacion     DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id_averia),
  UNIQUE KEY uq_averias_consecutivo (consecutivo),
  KEY ix_averias_estado_fecha (estado, fecha_registro),
  KEY ix_averias_operacion (operacion)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Contabilidad › Informe de averías';

CREATE TABLE IF NOT EXISTS Dynamic_Averias_Productos (
  id              INT           NOT NULL AUTO_INCREMENT,
  id_averia       CHAR(36)      NOT NULL,
  producto        VARCHAR(255)  NOT NULL,
  cantidad        DECIMAL(12,2) NOT NULL,
  valor_unitario  DECIMAL(16,2) NOT NULL,
  total           DECIMAL(18,2) AS (ROUND(cantidad * valor_unitario, 2)) STORED,
  PRIMARY KEY (id),
  KEY ix_averias_prod (id_averia)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Productos de cada informe de averías';

CREATE TABLE IF NOT EXISTS Dynamic_Averias_Evidencias (
  id          INT          NOT NULL AUTO_INCREMENT,
  id_averia   CHAR(36)     NOT NULL,
  url         VARCHAR(500) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_averias_ev (id_averia)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Fotos de evidencia de cada informe de averías';

CREATE TABLE IF NOT EXISTS Dynamic_Averias_Trabajadores (
  id                        INT           NOT NULL AUTO_INCREMENT,
  id_averia                 CHAR(36)      NOT NULL,
  identificacion            VARCHAR(50)   NOT NULL,
  nombre                    VARCHAR(255)  NULL,
  cargo                     VARCHAR(150)  NULL,
  valor_descuento           DECIMAL(16,2) NULL,
  cuotas                    TINYINT       NULL,
  tenia_anticipada          TINYINT(1)    NOT NULL DEFAULT 0,
  id_descuento              CHAR(36)      NULL COMMENT 'Dynamic_descuentonomina.id_descuento (Específica generada)',
  aplica_disciplinario      TINYINT(1)    NOT NULL DEFAULT 0,
  id_informe_disciplinario  CHAR(36)      NULL COMMENT 'Dynamic_Informe_Disciplinario.id_informe generado',
  PRIMARY KEY (id),
  UNIQUE KEY uq_averias_trab (id_averia, identificacion),
  KEY ix_averias_trab_ident (identificacion)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Trabajadores implicados en cada informe de averías (fase 2)';

-- ── 2. Documento general en Cloud Docs (Config_Doc_Trabajador) ──────────────
INSERT INTO Config_Doc_Trabajador (Prefijo, Documento, Clasificacion, Permisos, usuario, tipo_doc, area)
SELECT 'AVERIA', 'Informe de averías', '4. Contabilidad', 'Todos', 'Sistema', 'General', 4
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT Id FROM Config_Doc_Trabajador WHERE Prefijo = 'AVERIA') ya);

-- ── 3. Plantilla del PDF (Maestro_Plantillas) ───────────────────────────────
INSERT INTO Maestro_Plantillas (nombre_proceso, id_config_doc, observaciones, codigo_formato, version_formato, fecha_version,
                                tabla_datos, id_campo_fk, bucket_carpeta, requiere_firma_trabajador, activo, version, contenido_html)
SELECT 'informe_averias', (SELECT Id FROM Config_Doc_Trabajador WHERE Prefijo = 'AVERIA' ORDER BY Id LIMIT 1),
       'Formato informe de averías', 'OP-R-006', '01', '2026-12-19',
       'Dynamic_Averias', 'id_averia', 'talenthub_central', 0, 1, 1,
       '<style>
  /* Estilos encerrados en .iave. Productos, evidencias, trabajadores y firma los arma src/services/informeAverias.js. */
  .iave { font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, "Helvetica Neue", Arial, sans-serif; color: #0f172a; font-size: 9.6pt; line-height: 1.5; -webkit-font-smoothing: antialiased }
  .iave * { box-sizing: border-box }
  .iave p { margin: 0 0 8px 0; text-align: justify }

  .iave .doc-header-table { width: 100%; border-collapse: collapse; margin-bottom: 14px; border: 1px solid #cbd5e1 }
  .iave .doc-header-table td { border: 1px solid #cbd5e1; vertical-align: middle }
  .iave .header-logo-cell { width: 24%; text-align: center; padding: 8px 10px; background: #ffffff }
  .iave .logo-img { height: 46px; max-width: 170px; object-fit: contain; display: block; margin: 0 auto }
  .iave .header-title-cell { width: 56%; background: #e6edf7; text-align: center; padding: 10px 14px }
  .iave .doc-title { font-size: 11pt; font-weight: 800; color: #000b59; letter-spacing: 0.4px; text-transform: uppercase; line-height: 1.25 }
  .iave .doc-subtitle { font-size: 8pt; font-weight: 700; color: #c2410c; margin-top: 3px; text-transform: uppercase; letter-spacing: 0.3px }
  .iave .doc-subdetail { font-size: 7pt; color: #475569; font-weight: 600; margin-top: 2px; text-transform: uppercase; letter-spacing: 0.2px }
  .iave .header-meta-cell { width: 20%; padding: 6px 10px; font-size: 8pt; text-align: center; background: #f8fafc; color: #1e293b; line-height: 1.35 }
  .iave .meta-code { font-weight: 800; color: #000b59; font-size: 8.5pt }
  .iave .meta-ver { color: #334155 }
  .iave .meta-date { color: #64748b; font-size: 7.5pt }

  .iave .metrics-card { display: table; width: 100%; table-layout: fixed; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden; margin: 4px 0 14px 0 }
  .iave .metric-item { display: table-cell; padding: 10px 14px; border-right: 1px solid #e2e8f0; vertical-align: top }
  .iave .metric-item:last-child { border-right: none }
  .iave .metric-label { font-size: 7.5pt; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 2px }
  .iave .metric-value { font-size: 10pt; font-weight: 700; color: #000b59 }
  .iave .metric-value-primary { font-size: 10pt; font-weight: 800; color: #f55400 }

  .iave .section-block { margin-bottom: 14px }
  .iave .section-title { font-size: 8.5pt; font-weight: 700; color: #000b59; text-transform: uppercase; letter-spacing: 0.6px; padding-bottom: 4px; border-bottom: 1px solid #e2e8f0; margin-bottom: 8px }
  .iave .section-title::before { content: ""; display: inline-block; width: 4px; height: 12px; background: #f55400; border-radius: 2px; margin-right: 6px; vertical-align: -1px }

  .iave .data-grid { width: 100%; border-collapse: separate; border-spacing: 0; border: 1px solid #e2e8f0; border-radius: 6px; overflow: hidden; font-size: 9pt }
  .iave .data-grid td { padding: 7px 12px; border-bottom: 1px solid #f1f5f9; vertical-align: middle }
  .iave .data-grid tr:last-child td { border-bottom: none }
  .iave .data-grid tr:nth-child(even) td { background: #fafafa }
  .iave .data-label { width: 28%; font-weight: 700; color: #64748b; border-right: 1px solid #f1f5f9 }
  .iave .data-val { font-weight: 600; color: #0f172a }

  .iave .tabla { width: 100%; border-collapse: collapse; font-size: 8.8pt; border: 1px solid #e2e8f0 }
  .iave .tabla th { background: #e6edf7; color: #000b59; font-size: 7.6pt; text-transform: uppercase; letter-spacing: 0.4px; text-align: left; padding: 6px 10px; border-bottom: 1px solid #cbd5e1 }
  .iave .tabla td { padding: 6px 10px; border-bottom: 1px solid #f1f5f9; vertical-align: top }
  .iave .tabla .num { text-align: right; white-space: nowrap }
  .iave .tabla tfoot td { font-weight: 800; color: #000b59; background: #f8fafc; border-top: 1px solid #cbd5e1 }

  .iave .obs-box { background: #f8fafc; border: 1px solid #e2e8f0; border-left: 3.5px solid #000b59; border-radius: 6px; padding: 8px 12px; font-size: 8.8pt; color: #1e293b; white-space: pre-line; line-height: 1.5; text-align: justify }

  .iave .evidencias-grid { width: 100%; border-collapse: separate; border-spacing: 8px; margin: -8px; width: calc(100% + 16px) }
  .iave .evidencias-grid td { width: 33.33%; vertical-align: top; text-align: center }
  .iave .evidencia { border: 1px solid #e2e8f0; border-radius: 6px; padding: 4px; background: #ffffff; page-break-inside: avoid }
  .iave .evidencia img { max-width: 100%; max-height: 170px; object-fit: contain; display: block; margin: 0 auto }

  .iave .sig-table { width: 100%; border-collapse: collapse; margin-top: 4px; page-break-inside: avoid }
  .iave .sig-table td { width: 50%; vertical-align: top; text-align: center; padding: 0 14px }
  .iave .sig-table td:first-child { padding-left: 0 }
  .iave .sig-role { font-size: 7.5pt; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.5px; text-align: left; margin-bottom: 4px }
  .iave .sig-img-wrap { height: 92px; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; margin-bottom: 4px }
  .iave .sig-img { max-height: 70px; max-width: 220px; display: block; margin: 0 auto }
  .iave .sig-line { border-top: 1.5px solid #000b59; margin-bottom: 5px }
  .iave .sig-name { font-size: 9pt; font-weight: 700; color: #000b59; text-transform: uppercase }
  .iave .sig-details { font-size: 7.5pt; color: #64748b; line-height: 1.35 }
  .iave .firma-nota { font-size: 7.5pt; color: #94a3b8 }
  .iave .nota-legal { font-size: 7.5pt; color: #64748b; font-style: italic; margin-top: 10px; text-align: justify }

  .iave .doc-footer { margin-top: 22px; text-align: center }
  .iave .doc-footer .line { height: 2px; background: #f55400; border-radius: 1px; margin-bottom: 7px }
  .iave .doc-footer .addr { color: #000b59; font-size: 7.5pt; line-height: 1.4; letter-spacing: 0.3px }
  .iave .doc-footer .legal { color: #94a3b8; font-size: 6.8pt; margin-top: 2px }
</style>

<div class="iave">

  <table class="doc-header-table">
    <tr>
      <td class="header-logo-cell"><img src="{{logo_src}}" alt="LOG&amp;SER" class="logo-img"></td>
      <td class="header-title-cell">
        <div class="doc-title">Formato informe de averías</div>
        <div class="doc-subtitle">Gestión de Operaciones</div>
        <div class="doc-subdetail">Radicado {{radicado}} &bull; Registrado el {{fecha_registro}}</div>
      </td>
      <td class="header-meta-cell">
        <div class="meta-code">{{codigo_formato}}</div>
        <div class="meta-ver">Versión {{version_formato}}</div>
        <div class="meta-date">{{fecha_formato}}</div>
      </td>
    </tr>
  </table>

  <div class="metrics-card">
    <div class="metric-item">
      <div class="metric-label">Operación</div>
      <div class="metric-value">{{operacion}}</div>
    </div>
    <div class="metric-item">
      <div class="metric-label">Fecha y hora del evento</div>
      <div class="metric-value">{{fecha_evento}}</div>
    </div>
    <div class="metric-item">
      <div class="metric-label">Costo total</div>
      <div class="metric-value-primary">{{costo_total}}</div>
    </div>
  </div>

  <section class="section-block">
    <div class="section-title">Datos del evento</div>
    <table class="data-grid">
      <tr><td class="data-label">Operación</td><td class="data-val">{{operacion}}</td></tr>
      <tr><td class="data-label">Coordinador de la operación</td><td class="data-val">{{coordinador}}</td></tr>
      <tr><td class="data-label">Fecha y hora del evento</td><td class="data-val">{{fecha_evento}}</td></tr>
      <tr><td class="data-label">Lugar del evento</td><td class="data-val">{{lugar_evento}}</td></tr>
    </table>
  </section>

  <section class="section-block">
    <div class="section-title">Productos averiados</div>
    {{tabla_productos}}
  </section>

  <section class="section-block">
    <div class="section-title">Descripción del evento (qué pasó)</div>
    <div class="obs-box">{{descripcion}}</div>
  </section>

  <section class="section-block">
    <div class="section-title">Análisis de causas (por qué pasó)</div>
    <div class="obs-box">{{analisis_causas}}</div>
  </section>

  {{seccion_evidencias}}

  <section class="section-block">
    <div class="section-title">Plan de acción para evitar que se vuelva a presentar</div>
    <div class="obs-box">{{plan_accion}}</div>
  </section>

  {{seccion_trabajadores}}

  <section class="section-block" style="page-break-inside: avoid; break-inside: avoid">
    <div class="section-title">Registrado por</div>
    <table class="sig-table">
      <tr>
        <td>
          <div class="sig-role">Quien registra el informe</div>
          <div class="sig-img-wrap">{{firma_registra_html}}</div>
          <div class="sig-line"></div>
          <div class="sig-name">{{nombre_registra}}</div>
          <div class="sig-details">{{cargo_registra}}</div>
        </td>
        <td></td>
      </tr>
    </table>
    <p class="nota-legal">Quien firma declara que la información consignada en este informe es veraz y corresponde a hechos de los que tuvo conocimiento. Relacionar a un trabajador en este informe no implica por sí solo responsabilidad ni descuento: cualquier descuento requiere la autorización firmada del trabajador.</p>
    <div class="doc-footer" style="margin-top:14px">
      <div class="line"></div>
      <div class="addr">DIAGONAL 74B No. 33° 51-55 — ANTIGUA TRANSVERSAL 39° No 70° 51-55 — LAURELES - MEDELLÍN</div>
      <div class="legal">Apoyo Logístico y Operativo S.A.S. &bull; Documento electrónico — Ley 527 de 1999</div>
    </div>
  </section>

</div>
'
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT id_plantilla FROM Maestro_Plantillas WHERE nombre_proceso = 'informe_averias') ya);

-- ── 4. Pestaña en Contabilidad (Maestro_Menu): mismos roles y accesos de Reportes de Nómina ──
INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'contabilidad', 'Informe_Averias', m.Rol, m.Acceso, 'Informe de averías', '/contabilidad?tab=averias', 5, '🧯',
       CONCAT('Informe de averías: registro de averías, productos, costo, evidencias y trabajadores implicados. ',
              CASE m.Acceso WHEN 1 THEN 'Acceso 1: todas las operaciones.' WHEN 2 THEN 'Acceso 2: operaciones de su regional.' ELSE 'Acceso 3: su operación.' END)
  FROM Maestro_Menu m
 WHERE m.Modulo = 'nomina' AND m.Seccion = 'Reportes'
   AND NOT EXISTS (SELECT 1 FROM (SELECT ID FROM Maestro_Menu WHERE Modulo = 'contabilidad' AND Seccion = 'Informe_Averias') ya);

-- ── 5. Parámetros (Config_Parametros contabilidad / Informe de Averías) ─────
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'contabilidad', 'Informe de Averías', 'Habilitar notificaciones de correo en Informe de Averías', 'Booleano', '1', '1 = al guardar y enviar un informe de averías se envía el aviso por correo. 0 = no se envía.'
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT id FROM Config_Parametros WHERE Modulo = 'contabilidad' AND Seccion = 'Informe de Averías' AND Concepto = 'Habilitar notificaciones de correo en Informe de Averías') ya);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'contabilidad', 'Informe de Averías', 'Notificación informe de averías - Para:', 'Rol', 'Calidad', 'Roles (o correos) que reciben el aviso de un informe de averías registrado, separados por coma. Vacío: el aviso va solo a los de Copia.'
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT id FROM Config_Parametros WHERE Modulo = 'contabilidad' AND Seccion = 'Informe de Averías' AND Concepto = 'Notificación informe de averías - Para:') ya);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'contabilidad', 'Informe de Averías', 'Notificación informe de averías - Copia:', 'Rol', 'Auxiliar, AuxiliarR, Coordinador, CoordinadorR, admin@logyser.com', 'Copia del aviso. Auxiliar y Coordinador se buscan por la operación del informe; AuxiliarR y CoordinadorR por su regional; también se aceptan correos. Quien registra siempre va en copia.'
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT id FROM Config_Parametros WHERE Modulo = 'contabilidad' AND Seccion = 'Informe de Averías' AND Concepto = 'Notificación informe de averías - Copia:') ya);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'contabilidad', 'Informe de Averías', 'Máximo de fotos por informe de averías', 'Número', '12', 'Cantidad máxima de fotos de evidencia por informe. Vacío o 0: 12.'
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT id FROM Config_Parametros WHERE Modulo = 'contabilidad' AND Seccion = 'Informe de Averías' AND Concepto = 'Máximo de fotos por informe de averías') ya);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'contabilidad', 'Informe de Averías', 'Máximo de cuotas por descuento de avería', 'Número', '3', 'Número máximo de cuotas para el descuento de un trabajador implicado en una avería (fase 2).'
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT id FROM Config_Parametros WHERE Modulo = 'contabilidad' AND Seccion = 'Informe de Averías' AND Concepto = 'Máximo de cuotas por descuento de avería') ya);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'contabilidad', 'Informe de Averías', 'Notificación descuento por avería - Copia:', 'Rol', 'Auxiliar, AuxiliarR, Coordinador, CoordinadorR', 'Copia del correo de firma del descuento que recibe el trabajador implicado (fase 2). Se resuelven según la operación del trabajador.'
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT id FROM Config_Parametros WHERE Modulo = 'contabilidad' AND Seccion = 'Informe de Averías' AND Concepto = 'Notificación descuento por avería - Copia:') ya);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'contabilidad', 'Informe de Averías', 'Roles que pueden anular informes de averías', 'Rol', 'Calidad', 'Roles que pueden anular un informe de averías registrado: queda marcado como Anulado y se anulan sus descuentos y disciplinarios (fase 4). Vacío: nadie.'
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT id FROM Config_Parametros WHERE Modulo = 'contabilidad' AND Seccion = 'Informe de Averías' AND Concepto = 'Roles que pueden anular informes de averías') ya);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'contabilidad', 'Informe de Averías', 'Roles que pueden eliminar informes de averías', 'Rol', 'Sistema', 'Roles que pueden eliminar un informe de averías con todo lo relacionado: productos, fotos, descuentos, disciplinarios y archivos (fase 4). Vacío: nadie.'
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT id FROM Config_Parametros WHERE Modulo = 'contabilidad' AND Seccion = 'Informe de Averías' AND Concepto = 'Roles que pueden eliminar informes de averías') ya);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'contabilidad', 'Informe de Averías', 'Tipo de falta del disciplinario por avería', 'Texto', 'AVERÍAS GENERADAS', 'Tipo de falta con que se crea el informe disciplinario de un trabajador implicado en una avería (fase 3).'
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT id FROM Config_Parametros WHERE Modulo = 'contabilidad' AND Seccion = 'Informe de Averías' AND Concepto = 'Tipo de falta del disciplinario por avería') ya);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'contabilidad', 'Informe de Averías', 'Forma de conocimiento del disciplinario por avería', 'Texto', 'Mediante informe de averías - Correo de notificación del sistema', 'Texto de "Forma de conocimiento de los hechos" del informe disciplinario creado desde una avería (fase 3).'
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT id FROM Config_Parametros WHERE Modulo = 'contabilidad' AND Seccion = 'Informe de Averías' AND Concepto = 'Forma de conocimiento del disciplinario por avería') ya);

-- ── 6. Verificación ─────────────────────────────────────────────────────────
SELECT Id, Prefijo, Documento, tipo_doc, Clasificacion, Permisos, area FROM Config_Doc_Trabajador WHERE Prefijo = 'AVERIA';
SELECT id_plantilla, nombre_proceso, id_config_doc, codigo_formato, version_formato, fecha_version FROM Maestro_Plantillas WHERE nombre_proceso = 'informe_averias';
SELECT Seccion, Rol, Acceso, Orden FROM Maestro_Menu WHERE Modulo = 'contabilidad' AND Seccion = 'Informe_Averias';
SELECT Concepto, Parametro FROM Config_Parametros WHERE Modulo = 'contabilidad' AND Seccion = 'Informe de Averías' ORDER BY id;
