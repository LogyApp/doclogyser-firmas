-- LogySign › No firma: el documento 100 pasa a "Constancia de comunicación por correo electrónico"
-- (prefijo SCCE, antes "Soporte solicitud firma digital", SSFD) y se guarda evidencia de entrega:
-- respuesta del servidor de correo a cada envío, PDF adjunto opcional y aperturas del enlace.
-- Fecha: 2026-11-28
-- Solo crea tablas, agrega filas y actualiza datos con WHERE preciso (no borra nada).
-- Se puede ejecutar más de una vez. Ejecutar cada bloque por separado en HiSQL.

-- Bloque 1: un registro por cada correo de solicitud de firma (inmediato, programado, recordatorio, reenvío)
CREATE TABLE IF NOT EXISTS Historial_Envios_Logysign (
  id INT AUTO_INCREMENT PRIMARY KEY,
  id_logysign VARCHAR(36) NOT NULL,
  tipo VARCHAR(20) NOT NULL,
  fecha DATETIME NOT NULL,
  destinatario VARCHAR(255) NULL,
  copia VARCHAR(2000) NULL,
  estado VARCHAR(20) NOT NULL,
  message_id VARCHAR(255) NULL,
  respuesta_servidor VARCHAR(500) NULL,
  aceptados VARCHAR(1000) NULL,
  rechazados VARCHAR(1000) NULL,
  adjunto_pdf TINYINT NOT NULL DEFAULT 0,
  hash_adjunto CHAR(64) NULL,
  error VARCHAR(500) NULL,
  INDEX idx_env_logysign (id_logysign, fecha)
) DEFAULT CHARSET = utf8mb4;

-- Bloque 2: un registro por cada apertura del enlace personal de firma (fecha, IP y navegador)
CREATE TABLE IF NOT EXISTS Historial_Aperturas_Logysign (
  id INT AUTO_INCREMENT PRIMARY KEY,
  id_logysign VARCHAR(36) NOT NULL,
  fecha DATETIME NOT NULL,
  ip VARCHAR(64) NULL,
  navegador VARCHAR(255) NULL,
  INDEX idx_ape_logysign (id_logysign, fecha)
) DEFAULT CHARSET = utf8mb4;

-- Bloque 3: nuevo nombre y prefijo del documento 100
UPDATE Config_Doc_Trabajador
   SET Documento = 'Constancia de comunicación por correo electrónico', Prefijo = 'SCCE'
 WHERE Id = 100 AND Prefijo = 'SSFD';

-- Bloque 4: el parámetro apunta al nuevo prefijo
UPDATE Config_Parametros
   SET Parametro = 'SCCE',
       Descripcion = 'Prefijo de Config_Doc_Trabajador con el que se guarda en Cloud Docs la constancia de comunicación por correo electrónico que se genera al cerrar un documento como No firma (plantilla soporte_no_firma). Vacío: SCCE.'
 WHERE Modulo = 'CloudDocs' AND Seccion = 'LogySign' AND Concepto = 'Documento de soporte de No firma'
   AND Parametro = 'SSFD';

-- Bloque 5: los 3 soportes ya generados quedan con el nuevo prefijo (luego se regeneran desde Registros)
UPDATE Maestro_docTrabajador
   SET Prefijo = 'SCCE'
 WHERE TipoDocumento = '100' AND Prefijo = 'SSFD' AND id LIKE 'logysign-nf-%';

-- Bloque 6: adjuntar el PDF al correo de solicitud y su tamaño máximo
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'LogySign', 'Adjuntar el documento al correo de solicitud de firma', '', '1',
       'Si es 1, el correo de solicitud de firma de LogySign (envío, recordatorio y reenvío) lleva el PDF adjunto además del enlace, y su huella queda en la constancia de No firma. Si es 0 o la fila no existe, solo se envía el enlace.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'CloudDocs' AND Seccion = 'LogySign' AND Concepto = 'Adjuntar el documento al correo de solicitud de firma');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'LogySign', 'Tamaño máximo del documento adjunto (MB)', '', '10',
       'Tamaño máximo en MB del PDF que se adjunta al correo de solicitud de firma de LogySign (máximo 20). Si el documento es más grande se envía solo el enlace. Vacío o sin fila: 10.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'CloudDocs' AND Seccion = 'LogySign' AND Concepto = 'Tamaño máximo del documento adjunto (MB)');

-- Bloque 7: plantilla de la constancia (nuevo título, textos y sección Evidencia de entrega)
UPDATE Maestro_Plantillas
   SET observaciones = 'Constancia de comunicación por correo electrónico (LogySign, No firma)',
       version_formato = '2', fecha_version = '2026-11-28',
       contenido_html = '<style>
  /* Estilos encerrados en .rdoc (mismo diseño de los documentos recientes). */
  .rdoc { font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, "Helvetica Neue", Arial, sans-serif; color: #0f172a; font-size: 9pt; line-height: 1.4; -webkit-font-smoothing: antialiased; }
  .rdoc * { box-sizing: border-box; }
  .rdoc p { margin: 0 0 8px 0; text-align: justify; }

  .rdoc .doc-header-table { width: 100%; border-collapse: collapse; margin-bottom: 10px; border: 1px solid #cbd5e1; }
  .rdoc .doc-header-table td { border: 1px solid #cbd5e1; vertical-align: middle; }
  .rdoc .header-logo-cell { width: 24%; text-align: center; padding: 8px 10px; background: #ffffff; }
  .rdoc .logo-img { height: 46px; max-width: 170px; object-fit: contain; display: block; margin: 0 auto; }
  .rdoc .header-title-cell { width: 56%; background: #e6edf7; text-align: center; padding: 10px 14px; }
  .rdoc .doc-title { font-size: 11pt; font-weight: 800; color: #000b59; letter-spacing: 0.4px; text-transform: uppercase; line-height: 1.25; }
  .rdoc .doc-subtitle { font-size: 8pt; font-weight: 700; color: #c2410c; margin-top: 3px; text-transform: uppercase; letter-spacing: 0.3px; }
  .rdoc .doc-subdetail { font-size: 7pt; color: #475569; font-weight: 600; margin-top: 2px; text-transform: uppercase; letter-spacing: 0.2px; }
  .rdoc .header-meta-cell { width: 20%; padding: 6px 10px; font-size: 8pt; text-align: center; background: #f8fafc; color: #1e293b; line-height: 1.35; }
  .rdoc .meta-code { font-weight: 800; color: #000b59; font-size: 8.5pt; }
  .rdoc .meta-ver { color: #334155; }
  .rdoc .meta-date { color: #64748b; font-size: 7.5pt; }

  .rdoc .status-banner { display: table; width: 100%; border: 1px solid #fed7aa; background: #fff7ed; border-left: 4px solid #f55400; border-radius: 6px; padding: 6px 12px; margin-bottom: 10px; }
  .rdoc .status-banner .label { font-size: 7.5pt; font-weight: 700; color: #9a3412; text-transform: uppercase; letter-spacing: 0.5px; }
  .rdoc .status-banner .value { font-size: 10pt; font-weight: 800; color: #7c2d12; margin-top: 1px; }

  .rdoc .section-block { margin-bottom: 9px; page-break-inside: avoid; }
  .rdoc .section-title { font-size: 8.5pt; font-weight: 700; color: #000b59; text-transform: uppercase; letter-spacing: 0.6px; padding-bottom: 3px; border-bottom: 1px solid #e2e8f0; margin-bottom: 5px; }
  .rdoc .section-title::before { content: ''''; display: inline-block; width: 4px; height: 12px; background: #f55400; border-radius: 2px; margin-right: 6px; vertical-align: -1px; }

  .rdoc .data-grid { width: 100%; border-collapse: separate; border-spacing: 0; border: 1px solid #e2e8f0; border-radius: 6px; overflow: hidden; font-size: 8.4pt; line-height: 1.3; }
  .rdoc .data-grid td { padding: 3.5px 10px; border-bottom: 1px solid #f1f5f9; vertical-align: middle; }
  .rdoc .data-grid tr:last-child td { border-bottom: none; }
  .rdoc .data-grid tr:nth-child(even) td { background: #fafafa; }
  .rdoc .data-label { width: 32%; font-weight: 700; color: #64748b; border-right: 1px solid #f1f5f9; }
  .rdoc .data-val { font-weight: 600; color: #0f172a; word-break: break-word; }
  .rdoc .data-val.mono { font-family: Consolas, "Courier New", monospace; font-size: 7.6pt; font-weight: 500; color: #334155; }
  .rdoc .mono-inline { font-family: Consolas, "Courier New", monospace; font-size: 7pt; font-weight: 500; color: #475569; }

  .rdoc .letter-body p { font-size: 8.8pt; margin-bottom: 8px; }
  .rdoc .letter-body strong { color: #000b59; }

  .rdoc .note-box { background: #f8fafc; border: 1px solid #e2e8f0; border-left: 3.5px solid #000b59; border-radius: 6px; padding: 6px 12px; margin: 2px 0 8px 0; }
  .rdoc .note-box p { margin: 0 0 3px 0; font-size: 8.2pt; color: #334155; }
  .rdoc .note-box p:last-child { margin-bottom: 0; }
  .rdoc .note-box strong { color: #000b59; }
  .rdoc .annotation { white-space: pre-line; font-weight: 700; color: #b91c1c; }

  .rdoc .doc-footer { margin-top: 10px; text-align: center; }
  .rdoc .doc-footer .line { height: 2px; background: #f55400; border-radius: 1px; margin-bottom: 7px; }
  .rdoc .doc-footer .addr { color: #000b59; font-size: 7.5pt; line-height: 1.4; letter-spacing: 0.3px; }
  .rdoc .doc-footer .legal { color: #94a3b8; font-size: 6.8pt; margin-top: 2px; }
</style>

<div class="rdoc">

  <table class="doc-header-table">
    <tr>
      <td class="header-logo-cell"><img src="{{logo_src}}" alt="LOG&amp;SER" class="logo-img"></td>
      <td class="header-title-cell">
        <div class="doc-title">Constancia de comunicación por correo electrónico</div>
        <div class="doc-subtitle">Gestión de Talento Humano</div>
        <div class="doc-subdetail">Documento enviado para firma electrónica — LogySign</div>
      </td>
      <td class="header-meta-cell">
        <div class="meta-code">{{codigo_formato}}</div>
        <div class="meta-ver">Versión {{version_formato}}</div>
        <div class="meta-date">{{fecha_formato}}</div>
      </td>
    </tr>
  </table>

  <div class="status-banner">
    <div class="label">Resultado de la solicitud</div>
    <div class="value">Documento comunicado por correo electrónico — el trabajador no lo firmó</div>
  </div>

  <div class="letter-body">
    <p><strong>APOYO LOGÍSTICO Y OPERATIVO SAS</strong> deja constancia de que el documento descrito a continuación fue comunicado al trabajador mediante correo electrónico dirigido a la dirección que tiene registrada, con un enlace personal de la plataforma <strong>LogySign</strong> para consultarlo y firmarlo electrónicamente, y de que el trabajador no lo firmó dentro del plazo. En consecuencia, el documento se cerró con la anotación que se indica más abajo.</p>
    <p>La sección <strong>Evidencia de entrega</strong> recoge la respuesta del servidor de correo a cada envío y las aperturas del enlace personal registradas por la plataforma.</p>
  </div>

  <div class="section-block">
    <div class="section-title">Datos del trabajador</div>
    <table class="data-grid">
      <tr><td class="data-label">Nombre</td><td class="data-val">{{nombre_trabajador}}</td></tr>
      <tr><td class="data-label">Identificación</td><td class="data-val">{{identificacion}}</td></tr>
      <tr><td class="data-label">Cargo</td><td class="data-val">{{cargo}}</td></tr>
      <tr><td class="data-label">Operación / Regional</td><td class="data-val">{{operacion}} / {{regional}}</td></tr>
    </table>
  </div>

  <div class="section-block">
    <div class="section-title">Comunicación enviada</div>
    <table class="data-grid">
      <tr><td class="data-label">Documento</td><td class="data-val">{{nombre_documento}} ({{prefijo}})</td></tr>
      {{fila_causa}}
      <tr><td class="data-label">Fecha de registro</td><td class="data-val">{{fecha_registro}}</td></tr>
      <tr><td class="data-label">Fecha del primer envío</td><td class="data-val">{{fecha_envio}}</td></tr>
      <tr><td class="data-label">Correo electrónico de destino</td><td class="data-val">{{email_trabajador}}</td></tr>
      <tr><td class="data-label">Celular registrado</td><td class="data-val">{{celular_trabajador}}</td></tr>
      <tr><td class="data-label">Vigencia del enlace personal</td><td class="data-val">{{token_expira}}</td></tr>
      <tr><td class="data-label">Solicitado por</td><td class="data-val">{{creador}}</td></tr>
    </table>
  </div>

  <div class="section-block">
    <div class="section-title">Evidencia de entrega</div>
    <table class="data-grid">
      {{filas_evidencia}}
    </table>
  </div>

  <div class="section-block">
    <div class="section-title">Cierre como No firma</div>
    <table class="data-grid">
      <tr><td class="data-label">Fecha de cierre</td><td class="data-val">{{fecha_no_firma}}</td></tr>
      <tr><td class="data-label">Cerrado por</td><td class="data-val">{{usuario_no_firma}}</td></tr>
      <tr><td class="data-label">Anotación en el documento</td><td class="data-val annotation">{{anotacion}}</td></tr>
    </table>
  </div>

  <div class="section-block">
    <div class="section-title">Verificación</div>
    <table class="data-grid">
      <tr><td class="data-label">Código del registro</td><td class="data-val mono">{{id_registro}}</td></tr>
      <tr><td class="data-label">Huella SHA-256 del documento enviado</td><td class="data-val mono">{{hash_original}}</td></tr>
    </table>
  </div>

  <div class="note-box">
    <p>El documento enviado al trabajador, con la anotación de soporte en el lugar de la firma, se conserva en los documentos del trabajador en Cloud Docs (<strong>{{prefijo}}</strong>).</p>
    <p>La huella SHA-256 identifica de forma única el archivo enviado: si el archivo se modifica, la huella cambia. Cuando el documento viajó adjunto al correo, su huella se compara con esta. Constancia generada el <strong>{{fecha_generacion}}</strong>.</p>
  </div>

  <div class="doc-footer">
    <div class="line"></div>
    <div class="addr">DIAGONAL 74B No. 33° 51-55 — ANTIGUA TRANSVERSAL 39° No 70° 51-55 — LAURELES - MEDELLÍN</div>
    <div class="legal">Apoyo Logístico y Operativo S.A.S. &bull; Documento electrónico — Ley 527 de 1999</div>
  </div>

</div>
'
 WHERE nombre_proceso = 'soporte_no_firma';

-- Bloque 8: verificación
SELECT 'Config_Doc_Trabajador 100' AS dato, CONCAT(Documento, ' / ', Prefijo) AS valor FROM Config_Doc_Trabajador WHERE Id = 100
UNION ALL SELECT 'Parámetro documento de soporte', Parametro FROM Config_Parametros WHERE Modulo = 'CloudDocs' AND Seccion = 'LogySign' AND Concepto = 'Documento de soporte de No firma'
UNION ALL SELECT 'Soportes con SCCE', COUNT(*) FROM Maestro_docTrabajador WHERE TipoDocumento = '100' AND Prefijo = 'SCCE'
UNION ALL SELECT 'Parámetros de adjunto', COUNT(*) FROM Config_Parametros WHERE Modulo = 'CloudDocs' AND Seccion = 'LogySign' AND Concepto IN ('Adjuntar el documento al correo de solicitud de firma', 'Tamaño máximo del documento adjunto (MB)')
UNION ALL SELECT 'Plantilla con Evidencia de entrega', COUNT(*) FROM Maestro_Plantillas WHERE nombre_proceso = 'soporte_no_firma' AND contenido_html LIKE '%filas_evidencia%'
UNION ALL SELECT 'Tablas de historial', COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('Historial_Envios_Logysign', 'Historial_Aperturas_Logysign');
