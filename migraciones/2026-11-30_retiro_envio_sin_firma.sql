-- ════════════════════════════════════════════════════════════════════════════
-- Retiros: documentación enviada al trabajador sin pedirle firma, con constancia de
-- comunicación por correo electrónico (Config_Doc_Trabajador 100, prefijo SCCE).
-- Fecha: 2026-11-30
-- Solo crea columnas, una tabla y filas nuevas (no borra ni modifica datos existentes).
-- Se puede ejecutar más de una vez.
-- ════════════════════════════════════════════════════════════════════════════

DROP PROCEDURE IF EXISTS tmp_agregar_columna;
DELIMITER //
CREATE PROCEDURE tmp_agregar_columna(IN tabla VARCHAR(64), IN columna VARCHAR(64), IN definicion TEXT)
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tabla AND COLUMN_NAME = columna) THEN
    SET @sql = CONCAT('ALTER TABLE `', tabla, '` ADD COLUMN `', columna, '` ', definicion);
    PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
  END IF;
END //
DELIMITER ;

-- 1. Vinculación cuya documentación de retiro se envió sin firma (desde aquí la constancia 100
--    es requisito de la legalización)
CALL tmp_agregar_columna('Maestro_Vinculación', 'comunicacion_retiro_en',
  "DATETIME NULL COMMENT 'Fecha en que la documentación de retiro se envió al correo del trabajador sin pedirle firma (constancia SCCE)'");

-- 2. Paz y salvo enviado sin firma del trabajador
CALL tmp_agregar_columna('Maestro_pazysalvo', 'comunicado_trabajador_en',
  "DATETIME NULL COMMENT 'Fecha en que el paz y salvo se comunicó al trabajador por correo (va en su recuadro de firma)'");
CALL tmp_agregar_columna('Maestro_pazysalvo', 'url_pdf_comunicado',
  "VARCHAR(500) NULL COMMENT 'PDF de la versión inicial del paz y salvo enviada al trabajador'");

DROP PROCEDURE IF EXISTS tmp_agregar_columna;

-- 3. Cada correo de documentación de retiro: respuesta del servidor y huella de cada adjunto
CREATE TABLE IF NOT EXISTS Historial_Comunicaciones_Retiro (
  id INT AUTO_INCREMENT PRIMARY KEY,
  id_vinculacion VARCHAR(64) NOT NULL,
  identificacion VARCHAR(30) NULL,
  tipo VARCHAR(20) NOT NULL,
  fecha DATETIME NOT NULL,
  destinatario VARCHAR(255) NULL,
  copia VARCHAR(2000) NULL,
  estado VARCHAR(20) NOT NULL,
  message_id VARCHAR(255) NULL,
  respuesta_servidor VARCHAR(500) NULL,
  aceptados VARCHAR(1000) NULL,
  rechazados VARCHAR(1000) NULL,
  documentos TEXT NULL,
  enlaces TEXT NULL,
  error VARCHAR(500) NULL,
  usuario VARCHAR(50) NULL,
  url_constancia VARCHAR(500) NULL,
  INDEX idx_com_retiro_vin (id_vinculacion, fecha)
) DEFAULT CHARSET = utf8mb4;

-- 4. Parámetros (nomina / Retiros)
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'nomina', 'Retiros', 'Motivos con envío de documentos sin firma del trabajador', '', 'Renuncia',
       'Motivos de retiro (separados por coma) cuya documentación (certificado, aceptación de renuncia, examen de egreso, cesantías y paz y salvo) se envía al correo del trabajador sin pedirle firma, con constancia de comunicación (SCCE). Vacío o sin fila: todos siguen con enlaces de firma.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'nomina' AND Seccion = 'Retiros' AND Concepto = 'Motivos con envío de documentos sin firma del trabajador');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'nomina', 'Retiros', 'Documentación de retiro al trabajador - Copia:', '',
       'retiros@logyser.com, admin@logyser.com, gestor.nomina@logyser.com, nomina@logyser.com, Auxiliar, AuxiliarR, Coordinador, CoordinadorR',
       'Copias del correo de documentación de retiro al trabajador: correos o roles (Auxiliar, AuxiliarR, Coordinador y CoordinadorR se resuelven por la operación del trabajador). Quien envía siempre va en copia. Sin fila: retiros@, admin@, gestor.nomina@ y nomina@.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'nomina' AND Seccion = 'Retiros' AND Concepto = 'Documentación de retiro al trabajador - Copia:');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'nomina', 'Retiros', 'Aviso de retiro sin correo del trabajador - Para:', '', 'nomina@logyser.com',
       'A quién se avisa (correos o roles) cuando un retiro con envío sin firma no se puede enviar porque el trabajador no tiene un correo válido; ese retiro sigue con enlaces de firma. Sin fila: nomina@logyser.com.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'nomina' AND Seccion = 'Retiros' AND Concepto = 'Aviso de retiro sin correo del trabajador - Para:');

-- 5. Plantilla de la constancia (doc. 100)
INSERT INTO Maestro_Plantillas
  (nombre_proceso, id_config_doc, observaciones, codigo_formato, version_formato, fecha_version,
   tabla_datos, id_campo_fk, bucket_carpeta, requiere_firma_trabajador, activo, version, contenido_html)
SELECT 'constancia_comunicacion_retiro', 100, 'Constancia de comunicación por correo electrónico (documentación de retiro sin firma)', NULL, '1', '2026-11-30',
       'Historial_Comunicaciones_Retiro', 'id', 'talenthub_central', 0, 1, 1, '<style>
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
        <div class="doc-subdetail">{{tipo_comunicacion}}</div>
      </td>
      <td class="header-meta-cell">
        <div class="meta-code">{{codigo_formato}}</div>
        <div class="meta-ver">Versión {{version_formato}}</div>
        <div class="meta-date">{{fecha_formato}}</div>
      </td>
    </tr>
  </table>

  <div class="status-banner">
    <div class="label">Comunicación</div>
    <div class="value">Documentos de retiro enviados al correo electrónico del trabajador, sin requerir su firma</div>
  </div>

  <div class="letter-body">
    <p><strong>APOYO LOGÍSTICO Y OPERATIVO SAS</strong> deja constancia de que los documentos relacionados a continuación, correspondientes a la finalización del vínculo laboral del trabajador, le fueron comunicados mediante correo electrónico dirigido a la dirección que tiene registrada. Los documentos viajaron adjuntos al correo y, en el lugar de la firma del trabajador, llevan el sello <strong>«Comunicado por correo electrónico»</strong> con su fecha.</p>
    <p>La sección <strong>Evidencia de entrega</strong> recoge la respuesta del servidor de correo al envío. La huella SHA-256 de cada documento permite comprobar que el archivo conservado es el mismo que se envió.</p>
  </div>

  <div class="section-block">
    <div class="section-title">Datos del trabajador</div>
    <table class="data-grid">
      <tr><td class="data-label">Nombre</td><td class="data-val">{{nombre_trabajador}}</td></tr>
      <tr><td class="data-label">Identificación</td><td class="data-val">{{identificacion}}</td></tr>
      <tr><td class="data-label">Cargo</td><td class="data-val">{{cargo}}</td></tr>
      <tr><td class="data-label">Operación / Regional</td><td class="data-val">{{operacion}} / {{regional}}</td></tr>
      <tr><td class="data-label">Motivo del retiro</td><td class="data-val">{{motivo_retiro}}</td></tr>
      <tr><td class="data-label">Fecha de retiro</td><td class="data-val">{{fecha_retiro}}</td></tr>
    </table>
  </div>

  <div class="section-block">
    <div class="section-title">Comunicación enviada</div>
    <table class="data-grid">
      <tr><td class="data-label">Tipo</td><td class="data-val">{{tipo_comunicacion}}</td></tr>
      <tr><td class="data-label">Fecha y hora del envío</td><td class="data-val">{{fecha_envio}}</td></tr>
      <tr><td class="data-label">Correo electrónico de destino</td><td class="data-val">{{email_trabajador}}</td></tr>
      <tr><td class="data-label">Con copia a</td><td class="data-val">{{copias}}</td></tr>
      <tr><td class="data-label">Enviado por</td><td class="data-val">{{enviado_por}}</td></tr>
    </table>
  </div>

  <div class="section-block">
    <div class="section-title">Documentos comunicados</div>
    <table class="data-grid">
      {{filas_documentos}}
    </table>
  </div>

  <div class="section-block">
    <div class="section-title">Enlaces incluidos en el correo</div>
    <table class="data-grid">
      {{filas_enlaces}}
    </table>
  </div>

  <div class="section-block">
    <div class="section-title">Evidencia de entrega</div>
    <table class="data-grid">
      {{filas_evidencia}}
    </table>
  </div>

  <div class="section-block">
    <div class="section-title">Verificación</div>
    <table class="data-grid">
      <tr><td class="data-label">Código del registro</td><td class="data-val mono">{{id_registro}}</td></tr>
    </table>
  </div>

  <div class="note-box">
    <p>Los documentos comunicados se conservan en los documentos del trabajador en Cloud Docs.</p>
    <p>La huella SHA-256 identifica de forma única cada archivo: si el archivo se modifica, la huella cambia. Constancia generada el <strong>{{fecha_generacion}}</strong>.</p>
  </div>

  <div class="doc-footer">
    <div class="line"></div>
    <div class="addr">DIAGONAL 74B No. 33° 51-55 — ANTIGUA TRANSVERSAL 39° No 70° 51-55 — LAURELES - MEDELLÍN</div>
    <div class="legal">Apoyo Logístico y Operativo S.A.S. &bull; Documento electrónico — Ley 527 de 1999</div>
  </div>

</div>
'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Plantillas WHERE nombre_proceso = 'constancia_comunicacion_retiro');
