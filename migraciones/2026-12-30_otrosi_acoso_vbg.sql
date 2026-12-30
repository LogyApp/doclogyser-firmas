-- ============================================================================
-- Otrosí General al Contrato de Trabajo — Política de Acoso Sexual, Laboral
-- y Violencia Basada en Género (Ley 2365 de 2024 / Decreto 1040 de 2026)
-- 1. Nuevo tipo de documento en Config_Doc_Trabajador (Id 106, 8. Juridica)
--    para NO aparecer en Selección de nuevos ingresos.
-- 2. Plantilla HTML oficial en Maestro_Plantillas (nombre_proceso = OTROSI_AS).
-- 3. Parámetros en Config_Parametros (CloudDocs / RenovacionDocs) para fecha
--    límite de ingreso (2026-12-29) y fecha de corte de cobertura.
-- Idempotente: puede ejecutarse más de una vez sin duplicar registros.
-- ============================================================================

INSERT INTO Config_Doc_Trabajador (Id, Prefijo, Documento, Clasificacion, Permisos, fecha_creacion, usuario, tipo_doc, duplicados)
SELECT
  106,
  'OTROSI_AS',
  'Otrosí Política Acoso Sexual, Laboral y VBG',
  '8. Juridica',
  NULL,
  NOW(),
  'Sistema',
  'Trabajador',
  'NO'
FROM DUAL
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Doc_Trabajador WHERE Id = 106 OR Prefijo = 'OTROSI_AS'
);

INSERT INTO Maestro_Plantillas (
  nombre_proceso, id_config_doc, observaciones, codigo_formato, version_formato, fecha_version,
  clasificacion, proceso, tabla_datos, id_campo_fk, bucket_carpeta,
  requiere_firma_trabajador, activo, version, contenido_html, ultima_actualizacion
)
SELECT
  'OTROSI_AS',
  106,
  'Otrosí general al contrato de trabajo — Política de Prevención del Acoso Sexual, Laboral y VBG (Ley 2365 de 2024)',
  NULL,
  '1',
  '2026-12-30',
  '8. Juridica',
  'Jurídica',
  'Dynamic_hv_aspirante',
  'id_aspirante',
  'hojas_vida_logyser',
  1,
  1,
  1,
  '<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<style>
  @page { size: letter; margin: 18mm 18mm 18mm 18mm; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 10.5pt; line-height: 1.48; color: #111827; margin: 0; padding: 0; }
  .titulo { text-align: center; font-size: 12pt; font-weight: 700; text-transform: uppercase; letter-spacing: .02em; margin: 0 0 14px; color: #111827; }
  table.datos { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
  table.datos th, table.datos td { border: 1px solid #374151; padding: 7px 10px; vertical-align: middle; font-size: 10pt; text-align: left; }
  table.datos th { background: #e5e7eb; font-weight: 700; color: #111827; }
  table.datos td.lbl { width: 34%; font-weight: 700; background: #f9fafb; }
  p { margin: 0 0 10px; text-align: justify; }
  ol.letras { list-style-type: lower-alpha; margin: 0 0 12px; padding-left: 24px; }
  ol.letras li { margin-bottom: 6px; text-align: justify; }
  ol.num { margin: 6px 0 12px; padding-left: 22px; }
  ol.num li { margin-bottom: 8px; text-align: justify; }
  .clausula { margin-top: 10px; }
  .cierre { margin-top: 14px; margin-bottom: 18px; text-align: justify; }
  table.firmas { width: 100%; border-collapse: collapse; page-break-inside: avoid; margin-top: 10px; }
  table.firmas th, table.firmas td { border: 1px solid #374151; padding: 10px 12px; width: 50%; vertical-align: top; font-size: 9.8pt; }
  table.firmas th { background: #e5e7eb; text-align: left; font-weight: 700; }
  .firma-box { min-height: 76px; display: flex; align-items: flex-end; margin-bottom: 8px; }
  .firma-box img { max-height: 70px; max-width: 210px; object-fit: contain; display: block; }
  .firma-linea { border-top: 1px solid #111827; padding-top: 5px; margin-top: 4px; }
  .firma-meta { margin: 2px 0; font-size: 9.5pt; }
</style>
</head>
<body>
  <div class="titulo">OTROSÍ GENERAL AL CONTRATO DE TRABAJO</div>

  <table class="datos">
    <thead>
      <tr>
        <th style="width:34%;">Dato</th>
        <th>Información</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td class="lbl">Empleador</td>
        <td>APOYO LOGÍSTICO Y OPERATIVO S.A.S. – LOG&amp;SER S.A.S., NIT 900318733-1</td>
      </tr>
      <tr>
        <td class="lbl">Representante legal</td>
        <td>GLADIS GUICELA BOHORQUEZ BERMÚDEZ</td>
      </tr>
      <tr>
        <td class="lbl">Trabajador</td>
        <td>{{nombre_completo}}</td>
      </tr>
      <tr>
        <td class="lbl">Documento de identidad</td>
        <td>{{identificacion}}</td>
      </tr>
      <tr>
        <td class="lbl">Cargo</td>
        <td>{{cargo}}</td>
      </tr>
    </tbody>
  </table>

  <p>Entre los suscritos, <strong>APOYO LOGÍSTICO Y OPERATIVO S.A.S.</strong>, en adelante <strong>EL EMPLEADOR</strong>, y la persona arriba identificada, en adelante <strong>EL TRABAJADOR</strong>, se celebra el presente otrosí, previas las siguientes consideraciones:</p>

  <ol class="letras">
    <li>Que entre las partes existe un contrato de trabajo vigente.</li>
    <li>Que el numeral 1 del artículo 11 de la Ley 2365 de 2024 y el artículo 2.2.1.8.2.2 del Decreto 1072 de 2015 ordenan reflejar en los contratos laborales la política de prevención del acoso sexual, e informar la existencia y obligatoriedad de la política y del protocolo y en cumplimiento del numeral 1 del artículo 11 de la Ley 2365 de 2024, de la Ley 1010 de 2006, de la Ley 2466 de 2025 y del artículo 2.2.1.8.2.2 del Decreto 1072 de 2015, adicionado por el Decreto 1040 de 2026.</li>
  </ol>

  <p>En consecuencia, las partes acuerdan:</p>

  <p class="clausula"><strong>PRIMERA. ADICIÓN.</strong> Adicionar al contrato de trabajo la siguiente cláusula de prevención del acoso sexual, el acoso laboral, la violencia basada en género y la discriminación:</p>

  <ol class="num">
    <li><strong>Prohibición y cero tolerancias.</strong> EL TRABAJADOR se obliga a abstenerse de cualquier conducta de acoso sexual, acoso laboral, violencia basada en género o discriminación en el contexto laboral, por cualquier medio, incluidos los digitales, y respecto de cualquier persona con quien interactúe con ocasión del trabajo. Se entiende por acoso sexual todo acto de persecución, hostigamiento o asedio, de carácter o connotación sexual, lasciva o libidinosa, que se manifieste por relaciones de poder de orden vertical u horizontal, mediadas por la edad, el sexo, el género, la orientación e identidad sexual, la posición laboral, social o económica, que se dé una o varias veces en contra de otra persona (artículo 2 de la Ley 2365 de 2024).</li>
    <li><strong>Política y protocolo.</strong> EL TRABAJADOR declara que fue informado de la existencia y obligatoriedad de la Política y el Protocolo de Prevención, Atención y Sanción del Acoso Sexual, la Violencia Basada en Género, la Discriminación y el Acoso Laboral, contenidos en el Anexo 1 del Reglamento Interno de Trabajo, que se obliga a cumplir.</li>
    <li><strong>Canales de queja.</strong> Las quejas podrán presentarse de forma verbal, física o electrónica, a nombre propio, de un tercero o de manera anónima, ante la Dirección de Talento Humano (directorrh@logyser.com), la Coordinación de Seguridad y Salud en el Trabajo (sst.nacional@logyser.com) o la Gerencia (gerencia@logyser.com). La víctima podrá acudir en cualquier momento a la Fiscalía General de la Nación y demás autoridades.</li>
    <li><strong>Garantías.</strong> EL EMPLEADOR garantiza confidencialidad, no confrontación, medidas de protección inmediatas y la prohibición de represalias contra víctimas, denunciantes y testigos, así como el debido proceso y la presunción de inocencia de la persona investigada.</li>
    <li><strong>Consecuencias.</strong> El incumplimiento de esta cláusula constituye violación grave de las obligaciones y prohibiciones de EL TRABAJADOR y, previo agotamiento del procedimiento previsto en el Reglamento, podrá dar lugar a la terminación del contrato con justa causa, de conformidad con el literal a) del artículo 62 del Código Sustantivo del Trabajo, sin perjuicio de las acciones penales y administrativas.</li>
    <li><strong>Colaboración.</strong> EL TRABAJADOR se obliga a participar en las capacitaciones sobre la materia, colaborar con las investigaciones, respetar las medidas de protección y guardar reserva.</li>
  </ol>

  <p class="clausula"><strong>SEGUNDA. INFORMACIÓN Y ENTREGA.</strong> EL TRABAJADOR manifiesta que se le informó y puso a su disposición, por medio físico o digital, el Reglamento Interno de Trabajo vigente y sus Anexos 1 (acoso, violencia y discriminación), 2 (desconexión laboral), 3 (equidad salarial e igualdad de oportunidades) y 4 (formatos).</p>

  <p class="clausula"><strong>TERCERA. VIGENCIA DE LAS DEMÁS CONDICIONES.</strong> Las demás cláusulas del contrato permanecen sin modificación. Este otrosí no implica novación, ni cambio en el salario, el cargo, la jornada o la antigüedad de EL TRABAJADOR.</p>

  <p class="cierre">Se firma en dos ejemplares del mismo tenor, en la ciudad de <strong>{{municipio_firma}}</strong>, el <strong>{{dia_firma}}</strong> de <strong>{{mes_firma}}</strong> de <strong>{{anio_firma}}</strong>.</p>

  <table class="firmas">
    <thead>
      <tr>
        <th>EL EMPLEADOR</th>
        <th>EL TRABAJADOR</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>
          <div class="firma-box">
            <img src="https://storage.googleapis.com/logyser-recursos-corporativos/firmas-corporativas/Firma%20Representante.png" alt="Firma Representante Legal">
          </div>
          <div class="firma-linea">
            <div class="firma-meta"><strong>Gladis Guicela Bohorquez Bermúdez</strong></div>
            <div class="firma-meta">Representante legal</div>
          </div>
        </td>
        <td>
          <div class="firma-box">
            {{firma_colaborador}}
          </div>
          <div class="firma-linea">
            <div class="firma-meta"><strong>Nombre:</strong> {{nombre_completo}}</div>
            <div class="firma-meta"><strong>C.C.:</strong> {{identificacion}}</div>
            <div class="firma-meta"><strong>Cargo:</strong> {{cargo}}</div>
          </div>
        </td>
      </tr>
    </tbody>
  </table>
</body>
</html>',
  NOW()
FROM DUAL
WHERE NOT EXISTS (
  SELECT 1 FROM Maestro_Plantillas WHERE nombre_proceso = 'OTROSI_AS' AND activo = 1
);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT
  'CloudDocs',
  'RenovacionDocs',
  'Fecha límite de ingreso para exigir Otrosí Acoso Sexual y VBG',
  'General',
  '2026-12-29',
  'Fecha máxima de ingreso (AAAA-MM-DD, inclusive) de los trabajadores activos a quienes se les exige firmar el Otrosí Política Acoso Sexual, Laboral y VBG (Id 106). Ingresos posteriores ya incluyen las políticas en su contrato. Vacío: aplica a todos los activos.'
FROM DUAL
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
  WHERE Modulo = 'CloudDocs'
    AND Seccion = 'RenovacionDocs'
    AND Concepto = 'Fecha límite de ingreso para exigir Otrosí Acoso Sexual y VBG'
);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT
  'CloudDocs',
  'RenovacionDocs',
  'Fecha inicio del diseño vigente - OTROSI_AS',
  'General',
  '2026-12-30',
  'Otrosí Política Acoso Sexual, Laboral y VBG: lo firmado antes de esta fecha (AAAA-MM-DD) cuenta como diseño anterior en la cobertura. Una versión nueva publicada en Formatos mueve el corte sola.'
FROM DUAL
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
  WHERE Modulo = 'CloudDocs'
    AND Seccion = 'RenovacionDocs'
    AND Concepto = 'Fecha inicio del diseño vigente - OTROSI_AS'
);
