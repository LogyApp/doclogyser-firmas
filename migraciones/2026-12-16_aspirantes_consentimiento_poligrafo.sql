-- Nuevo documento de firma del aspirante: Consentimiento toma prueba de polígrafo (POLI).
-- Origen: "1. Autorizacion para prueba de poligrafo - Revisado LJOV (1).docx" (Versión 1, sin código de formato).
-- 1. Config_Doc_Trabajador: tipo de documento nuevo con la misma configuración que Tratamiento de datos (TD):
--    Clasificacion "3. Documentos para Firmas" (así aparece en el bloque de firmas de Aspirantes),
--    Permisos Cargue, Trabajador, área 5. Al contratar pasa a Maestro_docTrabajador como los demás.
-- 2. Config_Rol: lo ven los mismos roles que ven TD; los roles con 'Todo' ya lo ven.
-- 3. Maestro_Plantillas: plantilla POLI (nombre_proceso = Prefijo), diseño moderno como TD y SEOP.
--    HTML también en migraciones/plantillas/POLI.html.
-- Aplica a todas las operaciones (sin fila 'Documento de firma solo para operaciones - Id ...').
-- Se puede ejecutar más de una vez.

INSERT INTO Config_Doc_Trabajador (Prefijo, Documento, Clasificacion, Permisos, usuario, tipo_doc, area, duplicados)
SELECT 'POLI', 'Consentimiento prueba de polígrafo', c.Clasificacion, c.Permisos, 'sistema', c.tipo_doc, c.area, c.duplicados
  FROM Config_Doc_Trabajador c
 WHERE c.Prefijo = 'TD'
   AND NOT EXISTS (SELECT 1 FROM Config_Doc_Trabajador WHERE Prefijo = 'POLI')
 LIMIT 1;

SET @nuevo := (SELECT Id FROM Config_Doc_Trabajador WHERE Prefijo = 'POLI' LIMIT 1);
SET @td := (SELECT Id FROM Config_Doc_Trabajador WHERE Prefijo = 'TD' LIMIT 1);

UPDATE Config_Rol
   SET doc_activo = CONCAT(doc_activo, ', ', @nuevo)
 WHERE @nuevo IS NOT NULL
   AND LOWER(TRIM(doc_activo)) <> 'todo'
   AND FIND_IN_SET(@td, REPLACE(doc_activo, ' ', '')) > 0
   AND FIND_IN_SET(@nuevo, REPLACE(doc_activo, ' ', '')) = 0;

UPDATE Config_Rol
   SET doc_retirado = CONCAT(doc_retirado, ', ', @nuevo)
 WHERE @nuevo IS NOT NULL
   AND LOWER(TRIM(doc_retirado)) <> 'todo'
   AND FIND_IN_SET(@td, REPLACE(doc_retirado, ' ', '')) > 0
   AND FIND_IN_SET(@nuevo, REPLACE(doc_retirado, ' ', '')) = 0;

INSERT INTO Maestro_Plantillas
  (nombre_proceso, id_config_doc, observaciones, codigo_formato, version_formato, fecha_version, tabla_datos, id_campo_fk,
   bucket_carpeta, requiere_firma_trabajador, activo, version, contenido_html, ultima_actualizacion)
SELECT 'POLI', NULL, NULL, NULL, '1', NULL, 'Dynamic_hv_aspirante', 'id_aspirante',
       'hojas_vida_logyser', 1, 1, 1, '<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<title>Consentimiento toma prueba de polígrafo — LOG&amp;SER</title>
<style>
  @page { size: A4; margin: 10mm; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, "Helvetica Neue", Arial, sans-serif;
    color: #0f172a; background: #ffffff; font-size: 9pt; line-height: 1.42;
    -webkit-font-smoothing: antialiased;
  }
  .doc-header-table { width: 100%; border-collapse: collapse; margin-bottom: 12px; border: 1px solid #cbd5e1; }
  .doc-header-table td { border: 1px solid #cbd5e1; vertical-align: middle; }
  .header-logo-cell { width: 24%; text-align: center; padding: 8px 10px; background: #ffffff; }
  .logo-img { height: 46px; max-width: 170px; object-fit: contain; display: block; margin: 0 auto; }
  .header-title-cell { width: 56%; background: #e6edf7; color: #000b59; text-align: center; padding: 10px 14px; }
  .doc-title { font-size: 11pt; font-weight: 800; color: #000b59; letter-spacing: 0.4px; text-transform: uppercase; line-height: 1.25; }
  .doc-subtitle { font-size: 8pt; font-weight: 700; color: #c2410c; margin-top: 3px; text-transform: uppercase; letter-spacing: 0.3px; }
  .doc-subdetail { font-size: 7pt; color: #475569; font-weight: 600; margin-top: 2px; text-transform: uppercase; letter-spacing: 0.2px; }
  .header-meta-cell { width: 20%; padding: 6px 10px; font-size: 8pt; text-align: center; background: #f8fafc; color: #1e293b; line-height: 1.35; }
  .meta-code { font-weight: 800; color: #000b59; font-size: 8.5pt; }
  .meta-ver { color: #334155; }
  .meta-date { color: #64748b; font-size: 7.5pt; }

  .metrics-card { display: flex; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden; margin-bottom: 14px; }
  .metric-item { flex: 1; padding: 9px 12px; border-right: 1px solid #e2e8f0; min-width: 0; }
  .metric-item:last-child { border-right: none; }
  .metric-label { font-size: 7.5pt; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 2px; }
  .metric-value { font-size: 9pt; font-weight: 700; color: #000b59; word-break: break-word; }

  .section-block { margin-bottom: 12px; }
  .section-title { font-size: 8.5pt; font-weight: 700; color: #000b59; text-transform: uppercase; letter-spacing: 0.6px; display: flex; align-items: center; gap: 6px; padding-bottom: 4px; border-bottom: 1px solid #e2e8f0; margin-bottom: 8px; page-break-after: avoid; }
  .section-title .barra { display: inline-block; width: 4px; height: 12px; background: #f55400; border-radius: 2px; }

  .statement-box { background: #f8fafc; border: 1px solid #cbd5e1; border-left: 3.5px solid #000b59; border-radius: 6px; padding: 10px 13px; margin-bottom: 12px; }
  .statement-header { font-size: 8pt; font-weight: 700; color: #000b59; text-transform: uppercase; margin-bottom: 5px; letter-spacing: 0.3px; }
  .statement-text { font-size: 8.5pt; color: #334155; text-align: justify; line-height: 1.5; margin-bottom: 6px; }
  .statement-text:last-child { margin-bottom: 0; }
  .autoriza { background: #fff7ed; border: 1px solid #fed7aa; border-left: 3.5px solid #f55400; }
  .autoriza .statement-header { color: #c2410c; }
  .autoriza .statement-text { color: #1e293b; }

  .rule-list { list-style: none; counter-reset: regla; }
  .rule-list li { counter-increment: regla; position: relative; padding: 6px 10px 6px 34px; border: 1px solid #e2e8f0; border-radius: 6px; margin-bottom: 5px; font-size: 8.5pt; color: #334155; text-align: justify; background: #ffffff; page-break-inside: avoid; }
  .rule-list li::before { content: counter(regla); position: absolute; left: 8px; top: 6px; width: 18px; height: 18px; border-radius: 50%; background: #000b59; color: #ffffff; font-size: 7.5pt; font-weight: 800; text-align: center; line-height: 18px; }

  .lugar-fecha { font-size: 8.5pt; color: #334155; margin: 6px 0 4px; }
  .lugar-fecha strong { color: #000b59; }

  .bloque-firma { page-break-inside: avoid; }
  .signature-container { margin-top: 18px; page-break-inside: avoid; }
  .signature-card { width: 46%; margin: 0 auto; text-align: center; }
  .sig-img-wrap { height: 86px; display: flex; align-items: flex-end; justify-content: center; margin-bottom: 4px; }
  .sig-img-wrap img { max-height: 70px; max-width: 240px; object-fit: contain; }
  .sig-line { border-top: 1.5px solid #000b59; margin-bottom: 5px; }
  .sig-role { font-size: 7.5pt; font-weight: 700; color: #c2410c; text-transform: uppercase; letter-spacing: 0.3px; }
  .sig-name { font-size: 9pt; font-weight: 700; color: #000b59; text-transform: uppercase; }
  .sig-details { font-size: 7.5pt; color: #64748b; line-height: 1.35; }

  .doc-footer { margin-top: 16px; border-top: 1px solid #e2e8f0; padding-top: 5px; display: flex; justify-content: space-between; gap: 10px; font-size: 7pt; color: #94a3b8; page-break-inside: avoid; }
</style>
</head>
<body>

  <table class="doc-header-table">
    <tr>
      <td class="header-logo-cell"><img src="{{logo_src}}" alt="LOG&amp;SER" class="logo-img"></td>
      <td class="header-title-cell">
        <div class="doc-title">Consentimiento toma prueba de polígrafo</div>
        <div class="doc-subtitle">Autorización para examen de verificación preventiva</div>
        <div class="doc-subdetail">Participación libre y voluntaria</div>
      </td>
      <td class="header-meta-cell">
        <div class="meta-code">{{codigo_formato}}</div>
        <div class="meta-ver">Versión: {{version_formato}}</div>
        <div class="meta-date">{{fecha_formato}}</div>
      </td>
    </tr>
  </table>

  <div class="metrics-card">
    <div class="metric-item"><div class="metric-label">Colaborador</div><div class="metric-value">{{nombre_completo}}</div></div>
    <div class="metric-item"><div class="metric-label">Identificación</div><div class="metric-value">C.C. {{identificacion}}</div></div>
    <div class="metric-item"><div class="metric-label">Cargo</div><div class="metric-value">{{cargo}}</div></div>
    <div class="metric-item"><div class="metric-label">Operación</div><div class="metric-value">{{operacion}}</div></div>
  </div>

  <section class="statement-box autoriza">
    <div class="statement-header">Manifestación de voluntad y autorización</div>
    <p class="statement-text">Yo, <strong>{{nombre_completo}}</strong>, identificado(a) con cédula de ciudadanía No. <strong>{{identificacion}}</strong> de <strong>{{ciudad_expedicion}}</strong>, manifiesto voluntariamente y sin coerción o intimidación mi aceptación para la realización de un examen de verificación preventiva en el que se utilizarán instrumentos técnicos como el polígrafo. Estoy de acuerdo y autorizo a la empresa <strong>APOYO LOGÍSTICO Y OPERATIVO S.A.S.</strong> para que, cuando lo considere conveniente, aplique pruebas de polígrafo.</p>
    <p class="statement-text">Estoy consciente de que mi firma en este formato autoriza la práctica y la entrega de los resultados de poligrafía a la empresa <strong>APOYO LOGÍSTICO Y OPERATIVO S.A.S.</strong></p>
  </section>

  <section class="section-block">
    <div class="section-title"><span class="barra"></span>Tengo conocimiento de que</div>
    <ol class="rule-list">
      <li>La ley me garantiza el derecho a no tomar esta prueba como condición para obtener un empleo o para mantenerlo.</li>
      <li>No fui obligado(a) de ninguna manera a tomar esta prueba ni a firmar este acuerdo de aceptación.</li>
      <li>Este acto es totalmente voluntario de mi parte.</li>
      <li>Tengo una copia de este documento para mis registros.</li>
    </ol>
  </section>

  <section class="statement-box">
    <div class="statement-header">Declaración</div>
    <p class="statement-text">Declaro haber leído cuidadosamente el contenido de esta autorización y haberla comprendido, razón por la cual entiendo sus alcances.</p>
  </section>

  <div class="bloque-firma">
  <p class="lugar-fecha">Lo anterior se firma en el municipio de <strong>{{municipio_firma}}</strong>, a los <strong>{{dia_firma}}</strong> días del mes de <strong>{{mes_firma}}</strong> del año <strong>{{anio_firma}}</strong>.</p>

  <div class="signature-container">
    <div class="signature-card">
      <div class="sig-img-wrap">{{firma_colaborador}}</div>
      <div class="sig-line"></div>
      <div class="sig-role">El trabajador</div>
      <div class="sig-name">{{nombre_completo}}</div>
      <div class="sig-details">C.C. {{identificacion}} de {{ciudad_expedicion}}<br>{{cargo}}</div>
    </div>
  </div>
  </div>

  <footer class="doc-footer">
    <span>Apoyo Logístico y Operativo S.A.S. &bull; Consentimiento toma prueba de polígrafo</span>
    <span>Certificación electrónica bajo Ley 527 de 1999</span>
    <span>Generado el {{fecha_generacion}}</span>
  </footer>

</body>
</html>
', NOW()
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM Maestro_Plantillas WHERE nombre_proceso = 'POLI');
