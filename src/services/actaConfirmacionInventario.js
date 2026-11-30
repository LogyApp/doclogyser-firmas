/**
 * actaConfirmacionInventario.js
 * HTML del acta de confirmación de inventario (documento 86, prefijo ACTINV). Usa la plantilla
 * 'acta_confirmacion_inventario' de Maestro_Plantillas (migraciones/plantillas/acta_confirmacion_inventario.html);
 * si no existe, usa el diseño anterior que estaba en src/routes/inventario.js.
 */
const { obtenerPlantilla, reemplazarVariables, firmaConFecha } = require('./plantilla');
const { LOGO_BASE64 } = require('./assets');

const PLANTILLA = 'acta_confirmacion_inventario';
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

const esc = (v) => String(v == null ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// "1082246660 ** NOMBRE" → "NOMBRE"
const limpiarNombre = (v) => String(v || '').split(' ** ').pop().trim();

function mesTexto(mes) {
  const [a, m] = String(mes || '').split('-').map(Number);
  return m >= 1 && m <= 12 ? `${MESES[m - 1]} de ${a}` : String(mes || '');
}

function fechaHoraBogota(fecha) {
  return fecha.toLocaleString('es-CO', {
    timeZone: 'America/Bogota', day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  });
}

function htmlConPlantilla(plantilla, d) {
  const filas = d.items.length
    ? d.items.map((it, i) => {
      const img = it.Imagen
        ? `<img src="${esc(it.Imagen)}" class="art-img" alt="" onerror="this.outerHTML='<span class=&quot;art-sin-img&quot;>—</span>'">`
        : '<span class="art-sin-img">—</span>';
      return `<tr><td class="c">${i + 1}</td><td class="c">${img}</td><td>${esc(it.Articulo || '—')}</td><td>${esc(it.Referencia || 'S/N')}</td><td class="n">${Number(it.StockDisponible) || 0}</td></tr>`;
    }).join('\n        ')
    : '<tr><td colspan="5" class="vacio">No se encontraron artículos en stock para este inventario.</td></tr>';
  const totalUnidades = d.items.reduce((s, it) => s + (Number(it.StockDisponible) || 0), 0);
  const observaciones = String(d.observaciones || '').trim();
  const firmaImg = d.signatureBase64 ? `<img src="${d.signatureBase64}" alt="Firma">` : '';

  return reemplazarVariables(plantilla.contenido_html, {
    logo_src: LOGO_BASE64,
    categoria: esc(String(d.categoria || '').toUpperCase()),
    operacion: esc(d.operacion),
    regional: esc(d.regional || '—'),
    mes: esc(d.mes),
    mes_texto: esc(mesTexto(d.mes)),
    fecha_registro: esc(fechaHoraBogota(d.fecha)),
    nombre_responsable: esc(limpiarNombre(d.colaborador)),
    identificacion: esc(d.identificacion),
    cargo_responsable: esc(d.cargo || 'Responsable de sede'),
    filas_articulos: filas,
    total_articulos: d.items.length,
    total_unidades: totalUnidades,
    bloque_observaciones: observaciones
      ? `<div class="section-block"><div class="section-title">Observaciones</div><div class="note-box"><p style="white-space:pre-line">${esc(observaciones)}</p></div></div>`
      : '',
    firma_responsable: firmaConFecha(firmaImg, d.fecha),
  });
}

// Diseño anterior (sin plantilla en Maestro_Plantillas)
function htmlAnterior(d) {
  const filas = d.items.length
    ? d.items.map((item, idx) => {
      const imgHtml = item.Imagen
        ? `<img src="${esc(item.Imagen)}" style="width: 36px; height: 36px; object-fit: cover; border-radius: 4px; border: 1px solid #ddd;" alt="">`
        : '<span style="font-size: 1.2rem;">📦</span>';
      return `
          <tr>
            <td style="border: 1px solid #ddd; padding: 8px; text-align: center;">${idx + 1}</td>
            <td style="border: 1px solid #ddd; padding: 8px; text-align: center;">${imgHtml}</td>
            <td style="border: 1px solid #ddd; padding: 8px;">${esc(item.Articulo || '—')}</td>
            <td style="border: 1px solid #ddd; padding: 8px; text-align: center;">${esc(item.Referencia || 'S/N')}</td>
            <td style="border: 1px solid #ddd; padding: 8px; text-align: center;">${item.StockDisponible || 0}</td>
          </tr>`;
    }).join('')
    : `
        <tr>
          <td colspan="5" style="border: 1px solid #ddd; padding: 12px; text-align: center; color: #777;">
            No se encontraron artículos en stock para este inventario.
          </td>
        </tr>`;

  return `<meta charset="utf-8">
      <div style="font-family: Arial, sans-serif; padding: 10px; color: #333;">
        <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px;">
          <tr>
            <td style="width: 130px; vertical-align: middle;">
              <img src="https://storage.googleapis.com/logyser-recibo-public/logo.png" style="height: 52px;" alt="LOG&SER">
            </td>
            <td style="text-align: center; font-size: 14pt; font-weight: bold; line-height: 1.5; color: #1e3c72; vertical-align: middle;">
              ACTA DE CONFIRMACIÓN DE INVENTARIO DE ${esc(String(d.categoria).toUpperCase())}<br>
              SEDE: ${esc(String(d.operacion).toUpperCase())}
            </td>
          </tr>
        </table>
        <div style="margin-bottom: 20px; font-size: 10pt; line-height: 1.6; background-color: #f8fafc; border: 1px solid #e2e8f0; padding: 12px; border-radius: 6px;">
          <strong>Fecha Registro:</strong> ${esc(fechaHoraBogota(d.fecha))}<br>
          <strong>Período (Mes):</strong> ${esc(d.mes)} (Mensual)<br>
          <strong>Responsable:</strong> ${esc(d.colaborador)} (C.C. ${esc(d.identificacion)})<br>
          <strong>Área:</strong> Inventario
          ${d.observaciones ? `<br><strong>Observaciones:</strong> ${esc(d.observaciones)}` : ''}
        </div>
        <table style="width: 100%; border-collapse: collapse; font-size: 9.5pt; margin-bottom: 40px;">
          <thead>
            <tr style="background-color: #e2e8f0;">
              <th style="border: 1px solid #ddd; padding: 8px; width: 8%; text-align: center;">ÍTEM</th>
              <th style="border: 1px solid #ddd; padding: 8px; width: 10%; text-align: center;">IMAGEN</th>
              <th style="border: 1px solid #ddd; padding: 8px; width: 47%; text-align: left;">DESCRIPCIÓN DEL ARTÍCULO</th>
              <th style="border: 1px solid #ddd; padding: 8px; width: 20%; text-align: center;">SERIAL / IDENTIFICADOR</th>
              <th style="border: 1px solid #ddd; padding: 8px; width: 15%; text-align: center;">CANTIDAD</th>
            </tr>
          </thead>
          <tbody>${filas}</tbody>
        </table>
        <div style="page-break-inside: avoid; margin-top: 50px; text-align: center; display: flex; flex-direction: column; align-items: center; justify-content: center;">
          <div style="border-bottom: 1.5px solid #333; width: 300px; padding-bottom: 10px; margin-bottom: 8px;">
            <img src="${d.signatureBase64}" style="max-height: 80px; max-width: 250px; object-fit: contain;" alt="Firma">
          </div>
          <div style="font-size: 10pt; font-weight: bold; color: #1e3c72; text-transform: uppercase;">FIRMA RESPONSABLE DE SEDE</div>
          <div style="font-size: 9pt; color: #555; margin-top: 4px;">
            Nombre: ${esc(d.colaborador)}<br>
            C.C.: ${esc(d.identificacion)}
          </div>
        </div>
      </div>`;
}

/**
 * @param {object} d { categoria, operacion, regional, mes, observaciones, colaborador, identificacion,
 *                     cargo, signatureBase64, items: [{Articulo, Talla, Referencia, Imagen, StockDisponible}], fecha }
 */
async function construirHtmlActaConfirmacion(d) {
  const datos = { ...d, items: d.items || [], fecha: d.fecha || new Date() };
  let plantilla = null;
  try {
    plantilla = await obtenerPlantilla(PLANTILLA);
  } catch (err) {
    console.warn(`[actaConfirmacionInventario] Sin plantilla ${PLANTILLA}, se usa el diseño anterior:`, err.message);
  }
  return plantilla && plantilla.activo ? htmlConPlantilla(plantilla, datos) : htmlAnterior(datos);
}

module.exports = { construirHtmlActaConfirmacion };
