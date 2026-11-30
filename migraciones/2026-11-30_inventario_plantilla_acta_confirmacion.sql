-- ════════════════════════════════════════════════════════════════════════════
-- Inventario: plantilla del acta de confirmación de inventario (documento 86, prefijo ACTINV)
-- con el diseño de los documentos recientes. Fuente: migraciones/plantillas/acta_confirmacion_inventario.html
-- Fecha: 2026-11-30
-- Solo inserta una fila nueva en Maestro_Plantillas (no borra ni modifica datos existentes).
-- Se puede ejecutar más de una vez. Sin esta fila el acta se genera con el diseño anterior.
-- ════════════════════════════════════════════════════════════════════════════

INSERT INTO Maestro_Plantillas
  (nombre_proceso, id_config_doc, observaciones, codigo_formato, version_formato, fecha_version,
   tabla_datos, id_campo_fk, bucket_carpeta, requiere_firma_trabajador, activo, version, contenido_html)
SELECT 'acta_confirmacion_inventario', 86, 'Acta de confirmación de inventario mensual por operación y categoría (firma el responsable de sede)', NULL, '1', '2026-11-30',
       'Maestro_Confirmacion', 'id', 'talenthub_central', 0, 1, 1, '<meta charset="utf-8">
<style>
  /* Estilos encerrados en .acinv (mismo diseño de los documentos recientes). */
  .acinv { font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, "Helvetica Neue", Arial, sans-serif; color: #0f172a; font-size: 9pt; line-height: 1.4; -webkit-font-smoothing: antialiased; }
  .acinv * { box-sizing: border-box; }
  .acinv p { margin: 0 0 8px 0; text-align: justify; }

  .acinv .doc-header-table { width: 100%; border-collapse: collapse; margin-bottom: 10px; border: 1px solid #cbd5e1; }
  .acinv .doc-header-table td { border: 1px solid #cbd5e1; vertical-align: middle; }
  .acinv .header-logo-cell { width: 24%; text-align: center; padding: 8px 10px; background: #ffffff; }
  .acinv .logo-img { height: 46px; max-width: 170px; object-fit: contain; display: block; margin: 0 auto; }
  .acinv .header-title-cell { width: 56%; background: #e6edf7; text-align: center; padding: 10px 14px; }
  .acinv .doc-title { font-size: 11pt; font-weight: 800; color: #000b59; letter-spacing: 0.4px; text-transform: uppercase; line-height: 1.25; }
  .acinv .doc-subtitle { font-size: 8pt; font-weight: 700; color: #c2410c; margin-top: 3px; text-transform: uppercase; letter-spacing: 0.3px; }
  .acinv .doc-subdetail { font-size: 7pt; color: #475569; font-weight: 600; margin-top: 2px; text-transform: uppercase; letter-spacing: 0.2px; }
  .acinv .header-meta-cell { width: 20%; padding: 6px 10px; font-size: 8pt; text-align: center; background: #f8fafc; color: #1e293b; line-height: 1.35; }
  .acinv .meta-code { font-weight: 800; color: #000b59; font-size: 8.5pt; }
  .acinv .meta-ver { color: #334155; }
  .acinv .meta-date { color: #64748b; font-size: 7.5pt; }

  .acinv .status-banner { width: 100%; border: 1px solid #fed7aa; background: #fff7ed; border-left: 4px solid #f55400; border-radius: 6px; padding: 6px 12px; margin-bottom: 10px; }
  .acinv .status-banner .label { font-size: 7.5pt; font-weight: 700; color: #9a3412; text-transform: uppercase; letter-spacing: 0.5px; }
  .acinv .status-banner .value { font-size: 10pt; font-weight: 800; color: #7c2d12; margin-top: 1px; }

  .acinv .section-block { margin-bottom: 9px; }
  .acinv .section-title { font-size: 8.5pt; font-weight: 700; color: #000b59; text-transform: uppercase; letter-spacing: 0.6px; padding-bottom: 3px; border-bottom: 1px solid #e2e8f0; margin-bottom: 5px; }
  .acinv .section-title::before { content: ''''; display: inline-block; width: 4px; height: 12px; background: #f55400; border-radius: 2px; margin-right: 6px; vertical-align: -1px; }

  .acinv .data-grid { width: 100%; border-collapse: separate; border-spacing: 0; border: 1px solid #e2e8f0; border-radius: 6px; overflow: hidden; font-size: 8.4pt; line-height: 1.3; page-break-inside: avoid; }
  .acinv .data-grid td { padding: 3.5px 10px; border-bottom: 1px solid #f1f5f9; vertical-align: middle; }
  .acinv .data-grid tr:last-child td { border-bottom: none; }
  .acinv .data-grid tr:nth-child(even) td { background: #fafafa; }
  .acinv .data-label { width: 22%; font-weight: 700; color: #64748b; border-right: 1px solid #f1f5f9; }
  .acinv .data-val { font-weight: 600; color: #0f172a; word-break: break-word; }

  .acinv .items-table { width: 100%; border-collapse: separate; border-spacing: 0; border: 1px solid #e2e8f0; border-radius: 6px; overflow: hidden; font-size: 8.2pt; line-height: 1.3; }
  .acinv .items-table thead { display: table-header-group; }
  .acinv .items-table th { background: #000b59; color: #ffffff; font-size: 7.4pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.4px; padding: 6px 8px; text-align: left; }
  .acinv .items-table td { padding: 4px 8px; border-bottom: 1px solid #f1f5f9; vertical-align: middle; }
  .acinv .items-table tr { page-break-inside: avoid; }
  .acinv .items-table tbody tr:nth-child(even) td { background: #fafafa; }
  .acinv .items-table .c { text-align: center; }
  .acinv .items-table .n { text-align: right; font-weight: 700; color: #000b59; }
  .acinv .items-table .art-img { width: 30px; height: 30px; object-fit: cover; border-radius: 4px; border: 1px solid #e2e8f0; display: block; margin: 0 auto; }
  .acinv .items-table .art-sin-img { color: #cbd5e1; font-size: 7pt; }
  .acinv .items-table .art-talla { color: #64748b; font-size: 7.4pt; font-weight: 600; }
  .acinv .items-table .vacio { text-align: center; color: #64748b; padding: 12px 8px; }
  .acinv .items-table tbody tr.fila-total td { background: #e6edf7; font-weight: 800; color: #000b59; border-bottom: none; }

  .acinv .note-box { background: #f8fafc; border: 1px solid #e2e8f0; border-left: 3.5px solid #000b59; border-radius: 6px; padding: 6px 12px; margin: 2px 0 8px 0; page-break-inside: avoid; }
  .acinv .note-box p { margin: 0 0 3px 0; font-size: 8.2pt; color: #334155; }
  .acinv .note-box p:last-child { margin-bottom: 0; }
  .acinv .note-box strong { color: #000b59; }

  .acinv .sig-table { width: 100%; border-collapse: collapse; margin-top: 14px; page-break-inside: avoid; }
  .acinv .sig-table td { width: 50%; vertical-align: bottom; text-align: center; padding: 0 14px; }
  .acinv .sig-role { font-size: 7.5pt; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.5px; text-align: left; margin-bottom: 4px; }
  .acinv .sig-img-wrap { height: 78px; display: flex; align-items: flex-end; justify-content: center; margin-bottom: 4px; }
  .acinv .sig-img-wrap img { max-height: 70px; max-width: 230px; }
  .acinv .sig-line { border-top: 1.5px solid #000b59; margin-bottom: 5px; }
  .acinv .sig-name { font-size: 9pt; font-weight: 700; color: #000b59; text-transform: uppercase; }
  .acinv .sig-details { font-size: 7.5pt; color: #64748b; line-height: 1.35; }

  .acinv .doc-footer { margin-top: 12px; text-align: center; page-break-inside: avoid; }
  .acinv .doc-footer .line { height: 2px; background: #f55400; border-radius: 1px; margin-bottom: 7px; }
  .acinv .doc-footer .addr { color: #000b59; font-size: 7.5pt; line-height: 1.4; letter-spacing: 0.3px; }
  .acinv .doc-footer .legal { color: #94a3b8; font-size: 6.8pt; margin-top: 2px; }
</style>

<div class="acinv">

  <table class="doc-header-table">
    <tr>
      <td class="header-logo-cell"><img src="{{logo_src}}" alt="LOG&amp;SER" class="logo-img"></td>
      <td class="header-title-cell">
        <div class="doc-title">Acta de confirmación de inventario</div>
        <div class="doc-subtitle">{{categoria}}</div>
        <div class="doc-subdetail">Sede: {{operacion}} · {{mes_texto}}</div>
      </td>
      <td class="header-meta-cell">
        <div class="meta-code">{{codigo_formato}}</div>
        <div class="meta-ver">Versión {{version_formato}}</div>
        <div class="meta-date">{{fecha_formato}}</div>
      </td>
    </tr>
  </table>

  <div class="status-banner">
    <div class="label">Confirmación mensual</div>
    <div class="value">Inventario de {{categoria}} de la sede {{operacion}} — {{mes_texto}}</div>
  </div>

  <div class="section-block">
    <div class="section-title">Datos de la confirmación</div>
    <table class="data-grid">
      <tr><td class="data-label">Sede (operación)</td><td class="data-val">{{operacion}}</td></tr>
      <tr><td class="data-label">Regional</td><td class="data-val">{{regional}}</td></tr>
      <tr><td class="data-label">Categoría</td><td class="data-val">{{categoria}}</td></tr>
      <tr><td class="data-label">Período</td><td class="data-val">{{mes_texto}} ({{mes}})</td></tr>
      <tr><td class="data-label">Fecha de registro</td><td class="data-val">{{fecha_registro}}</td></tr>
      <tr><td class="data-label">Responsable</td><td class="data-val">{{nombre_responsable}} — C.C. {{identificacion}}</td></tr>
      <tr><td class="data-label">Área</td><td class="data-val">Inventario</td></tr>
    </table>
  </div>

  <div class="section-block">
    <div class="section-title">Artículos en stock ({{total_articulos}})</div>
    <table class="items-table">
      <thead>
        <tr>
          <th class="c" style="width:7%">Ítem</th>
          <th class="c" style="width:10%">Imagen</th>
          <th style="width:48%">Descripción del artículo</th>
          <th style="width:21%">Serial / Identificador</th>
          <th class="c" style="width:14%">Cantidad</th>
        </tr>
      </thead>
      <tbody>
        {{filas_articulos}}
        <tr class="fila-total"><td colspan="4" style="text-align:right">Total unidades</td><td class="n">{{total_unidades}}</td></tr>
      </tbody>
    </table>
  </div>

  {{bloque_observaciones}}

  <div class="note-box">
    <p>Con la firma de esta acta, el responsable de la sede confirma que el inventario de <strong>{{categoria}}</strong> relacionado corresponde a lo que existe físicamente en la operación <strong>{{operacion}}</strong> para el período <strong>{{mes_texto}}</strong>.</p>
  </div>

  <table class="sig-table">
    <tr>
      <td>
        <div class="sig-role">Responsable de la sede</div>
        <div class="sig-img-wrap">{{firma_responsable}}</div>
        <div class="sig-line"></div>
        <div class="sig-name">{{nombre_responsable}}</div>
        <div class="sig-details">C.C. {{identificacion}}<br>{{cargo_responsable}}</div>
      </td>
      <td></td>
    </tr>
  </table>

  <div class="doc-footer">
    <div class="line"></div>
    <div class="addr">DIAGONAL 74B No. 33° 51-55 — ANTIGUA TRANSVERSAL 39° No 70° 51-55 — LAURELES - MEDELLÍN</div>
    <div class="legal">Apoyo Logístico y Operativo S.A.S. &bull; Documento electrónico — Ley 527 de 1999</div>
  </div>

</div>
'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Plantillas WHERE nombre_proceso = 'acta_confirmacion_inventario');
