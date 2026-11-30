const crypto = require('crypto');
const pool = require('./db');
const { storage } = require('./storage');
const { obtenerPlantilla, reemplazarVariables } = require('./plantilla');
const { generarPDF } = require('./renderer');
const { LOGO_BASE64 } = require('./assets');
const {
  transporter, EMAIL_FROM, encabezadoLogo, LOGO_HEADER_ATTACHMENT, COLOR_ENCABEZADO_AZUL,
} = require('./email');
const {
  obtenerCondicionRetiro, copiaDocumentacionTrabajador, destinatariosAvisoSinCorreo, ID_DOC_CONSTANCIA_CORREO,
} = require('./configRetiro');
const { construirDatosPazYSalvo, esPlantillaPazYSalvoNueva, normalizarAreasRequeridas } = require('./pazYSalvoService');
const { textoComunicado, fechaCorta } = require('./selloComunicado');
const { generarTokenEVR, generarTokenAutCesantias, generarTokenPZ, reconstruirToken } = require('./token');

// ── Documentación de retiro enviada al trabajador sin pedirle firma ──
// Motivos de "Motivos con envío de documentos sin firma del trabajador" (Config_Parametros
// nomina / Retiros). Flujo:
//   1. Al generar los documentos (Gestión de retiro) se crean el certificado laboral, la aceptación
//      de renuncia, la autorización del examen de egreso y la carta de cesantías con el sello
//      "Comunicado por correo electrónico el dd/mm/aaaa" en lugar de la firma del trabajador.
//   2. Se envían adjuntos al correo del trabajador, con copia a "Documentación de retiro al
//      trabajador - Copia:". La evaluación de retiro va como enlace y las cesantías con botón y
//      enlace para copiar.
//   3. El paz y salvo SÍ lo firma el trabajador: si se gestionó "Sí, ahora" el correo lleva el botón
//      "Firmar paz y salvo"; si se escogió "después", al guardar los artículos se le envía el enlace por
//      correo (enviarSolicitudFirmaPazYSalvo) o por WhatsApp desde Gestión de retiro.
//   4. Cada envío queda en Historial_Comunicaciones_Retiro (respuesta del servidor de correo y huella
//      SHA-256 de cada adjunto) y genera su constancia de comunicación por correo (doc. 100, SCCE).
//   5. Cuando el paz y salvo se completa se le envía la versión final con otra constancia.
// Si el trabajador no tiene un correo válido se sigue con los enlaces de firma y se avisa a Nómina.

const PLANTILLA_CONSTANCIA = 'constancia_comunicacion_retiro';
const MAX_ADJUNTOS_BYTES = 15 * 1024 * 1024;
const TIPOS = {
  INICIAL: 'Documentación de retiro',
  REENVIO: 'Reenvío de la documentación de retiro',
  ACTUALIZACION: 'Documentación de retiro actualizada',
  PZ: 'Paz y salvo (versión inicial)',
  PZ_FINAL: 'Paz y salvo (versión final)',
  PZ_FIRMA: 'Solicitud de firma del paz y salvo',
};

const corto = (t, max) => (t == null ? null : String(t).slice(0, max));
const baseUrlApp = req => process.env.BASE_URL || (req ? `${req.protocol}://${req.get('host')}` : 'https://digital.logyser.com');

function esc(t) {
  return String(t == null ? '' : t)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function limpiarNombre(n) {
  if (!n) return '';
  const p = String(n).split(' ** ');
  return (p.length > 1 ? p[1] : n).trim();
}

function fechaHora(valor) {
  if (!valor) return '—';
  const d = valor instanceof Date ? valor : new Date(valor);
  if (isNaN(d)) return String(valor);
  const p = {};
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Bogota', day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(d).forEach(x => { p[x.type] = x.value; });
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
}

function fechaLarga(valor) {
  if (!valor) return '—';
  const str = valor instanceof Date
    ? `${valor.getFullYear()}-${String(valor.getMonth() + 1).padStart(2, '0')}-${String(valor.getDate()).padStart(2, '0')}`
    : String(valor).slice(0, 10);
  const d = new Date(str + 'T12:00:00');
  return isNaN(d) ? str : d.toLocaleDateString('es-CO', { timeZone: 'America/Bogota', year: 'numeric', month: 'long', day: 'numeric' });
}

function marcaTiempo() {
  const p = {};
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(new Date()).forEach(x => { p[x.type] = x.value; });
  return `${p.year}${p.month}${p.day}${p.hour}${p.minute}${p.second}`;
}

function toDateStr(val) {
  if (!val) return null;
  if (val instanceof Date) return `${val.getFullYear()}-${String(val.getMonth() + 1).padStart(2, '0')}-${String(val.getDate()).padStart(2, '0')}`;
  return String(val).slice(0, 10);
}

function correoValido(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(email || '').trim());
}

const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');

async function descargarPdf(url) {
  if (!url || !/^https:\/\/storage\.googleapis\.com\//i.test(url)) return null;
  const partes = new URL(url).pathname.replace(/^\//, '').split('/');
  const [buf] = await storage.bucket(partes[0]).file(decodeURIComponent(partes.slice(1).join('/'))).download();
  return buf;
}

async function cargarVinculacion(idVinculacion) {
  const [rows] = await pool.execute('SELECT * FROM `Maestro_Vinculación` WHERE `Id Vinculación` = ? LIMIT 1', [idVinculacion]);
  if (!rows.length) throw new Error('Vinculación no encontrada');
  return rows[0];
}

async function contactoTrabajador(identificacion) {
  const [rows] = await pool.execute(
    'SELECT Email, Celular FROM `Maestro_Segmentación` WHERE `Identificación` = ? LIMIT 1',
    [String(identificacion)]
  );
  return rows[0] || {};
}

async function datosUsuario(usuario) {
  if (!usuario) return {};
  const [rows] = await pool.execute('SELECT ID, Nombre, Colaborador, Cargo, Email FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [usuario]);
  return rows[0] || {};
}

// ── Enlaces que siguen siendo interactivos: evaluación de retiro y cesantías ──
async function enlacesTrabajador(vin, baseUrl) {
  const idVin = vin['Id Vinculación'];
  let urlEVR = null;
  try {
    const [evr] = await pool.execute(
      'SELECT id_evaluacion, completada, token_acceso, token_acceso_expira FROM Maestro_evaluacionretiro WHERE id_vinculacion = ? LIMIT 1',
      [idVin]
    );
    if (evr.length && !evr[0].completada) {
      const t = (evr[0].token_acceso && reconstruirToken(evr[0].token_acceso, evr[0].id_evaluacion, evr[0].token_acceso_expira))
        || await generarTokenEVR(evr[0].id_evaluacion);
      urlEVR = `${baseUrl}/evaluacion-retiro/${encodeURIComponent(evr[0].id_evaluacion)}?token=${encodeURIComponent(t)}`;
    }
  } catch (err) {
    console.warn('[comunicacionRetiro] Sin enlace de evaluación de retiro:', err.message);
  }

  let urlCesantias = null;
  const anioIngreso = vin['Fecha de Ingreso'] ? new Date(vin['Fecha de Ingreso']).getFullYear() : null;
  if (anioIngreso && anioIngreso < new Date().getFullYear()) {
    try {
      const t = (vin.token_aut_cesantias && reconstruirToken(vin.token_aut_cesantias, idVin, vin.token_aut_cesantias_expira))
        || await generarTokenAutCesantias(idVin);
      urlCesantias = `${baseUrl}/autorizar-cesantias/${encodeURIComponent(idVin)}?token=${encodeURIComponent(t)}`;
    } catch (err) {
      console.warn('[comunicacionRetiro] Sin enlace de cesantías:', err.message);
    }
  }
  return { urlEVR, urlCesantias, urlPZ: await enlaceFirmaPazYSalvo(idVin, baseUrl) };
}

// Enlace para que el trabajador firme el paz y salvo: solo cuando ya se relacionaron los artículos
// (tiene token de firma), el trabajador no ha firmado, no está completado y no es un paz y salvo de
// los que antes se comunicaban sin firma (comunicado_trabajador_en).
async function enlaceFirmaPazYSalvo(idVinculacion, baseUrl) {
  try {
    const [rows] = await pool.execute(
      `SELECT id, estado, token_trabajador, token_trabajador_expira, firma_trabajador_url, comunicado_trabajador_en
         FROM Maestro_pazysalvo WHERE id_vinculacion = ? ORDER BY fecha_creacion DESC LIMIT 1`,
      [idVinculacion]
    );
    const pz = rows[0];
    if (!pz || !pz.token_trabajador || pz.firma_trabajador_url || pz.comunicado_trabajador_en || pz.estado === 'completado') return null;
    const t = reconstruirToken(pz.token_trabajador, pz.id, pz.token_trabajador_expira)
      || await generarTokenPZ(pz.id, 'token_trabajador', 'token_trabajador_expira');
    return `${baseUrl}/firmar-pazysalvo/${pz.id}?token=${encodeURIComponent(t)}`;
  } catch (err) {
    console.warn('[comunicacionRetiro] Sin enlace de firma del paz y salvo:', err.message);
    return null;
  }
}

// ── Paz y salvo: versión que se envía al trabajador ──
// Mientras las áreas no terminen va la versión inicial ("Pendiente de validación del área"); cuando
// el paz y salvo está completado se toma el PDF final.
async function pazYSalvoParaEnvio(idVinculacion) {
  const [rows] = await pool.execute(
    `SELECT pz.*, v.Trabajador, v.Cargo, v.\`Operación\`, v.\`Fecha de Retiro\`, v.\`Fecha de Ingreso\`, v.Regional, v.Usuario
       FROM Maestro_pazysalvo pz
       JOIN \`Maestro_Vinculación\` v ON v.\`Id Vinculación\` = pz.id_vinculacion
      WHERE pz.id_vinculacion = ? ORDER BY pz.fecha_creacion DESC LIMIT 1`,
    [idVinculacion]
  );
  if (!rows.length) return null;
  const pz = rows[0];
  if (pz.estado === 'completado' && pz.url_pdf_final) {
    const buffer = await descargarPdf(pz.url_pdf_final);
    return buffer ? { prefijo: 'PZ', nombre: 'Paz y salvo', url: pz.url_pdf_final, buffer, final: true } : null;
  }
  const articulos = typeof pz.articulos === 'string' ? (() => { try { return JSON.parse(pz.articulos); } catch { return []; } })() : (pz.articulos || []);
  if (!articulos.length && !String(pz.observaciones || '').trim()) return null; // aún sin artículos

  const plantilla = await obtenerPlantilla(pz.nivel_compromiso === 'alto' ? 'paz_y_salvo_alto' : 'paz_y_salvo_bajo');
  const datos = construirDatosPazYSalvo(pz, normalizarAreasRequeridas(pz.areas_requeridas), {
    nuevoDiseno: esPlantillaPazYSalvoNueva(plantilla.contenido_html),
    preliminar: true,
  });
  const buffer = await generarPDF(reemplazarVariables(plantilla.contenido_html, datos));
  const bucket = storage.bucket(process.env.BUCKET_PDFS || 'talenthub_central');
  const nombre = `${pz.identificacion}/${pz.identificacion}.PZC.${pz.id_vinculacion}.pdf`;
  await bucket.file(nombre).save(Buffer.from(buffer), { contentType: 'application/pdf', metadata: { cacheControl: 'no-cache, max-age=0' } });
  const url = `https://storage.googleapis.com/${bucket.name}/${nombre}`;
  await pool.execute('UPDATE Maestro_pazysalvo SET url_pdf_comunicado = ? WHERE id = ?', [url, pz.id]).catch(() => {});
  return { prefijo: 'PZ', nombre: 'Paz y salvo (version inicial)', url, buffer, final: false };
}

// Documentos que ya existen en Maestro_docTrabajador de esta vinculación (último por prefijo)
async function documentosExistentes(vin, prefijos) {
  const [rows] = await pool.execute(
    `SELECT Prefijo, Doc FROM Maestro_docTrabajador
      WHERE Identificación = ? AND DATE(Fecha_Ingreso) = DATE(?)
        AND Prefijo IN (${prefijos.map(() => '?').join(',')})
        AND COALESCE(\`Validación\`, '') NOT IN ('ERROR', 'DESACTUALIZADO')
      ORDER BY FechaRegistro DESC`,
    [String(vin['Identificación']), toDateStr(vin['Fecha de Ingreso']), ...prefijos]
  );
  const mapa = {};
  rows.forEach(r => { if (!mapa[r.Prefijo]) mapa[r.Prefijo] = r.Doc; });
  return mapa;
}

const NOMBRES = {
  CT: 'Certificado laboral', AR: 'Aceptacion de renuncia', EMOE: 'Autorizacion examen medico de egreso',
  CRS: 'Carta informativa de cesantias', CR: 'Carta de renuncia', ED: 'Evaluacion de desempeno',
};
const NOMBRES_VISIBLES = {
  CT: 'Certificado laboral', AR: 'Aceptación de renuncia', EMOE: 'Autorización para examen médico de egreso',
  CRS: 'Carta informativa de cesantías', CR: 'Carta de renuncia', ED: 'Evaluación de desempeño',
  PZ: 'Paz y salvo',
};

// ── Correo al trabajador ──
function correoTrabajador({ tipo, nombre, motivo, documentos, enlaces, responsable }) {
  const linkDoc = d => `<li style="margin:0 0 4px"><a href="${esc(d.url)}" style="color:#1a5fa8">${esc(d.titulo)}</a>${d.adjunto ? '' : ' <span style="color:#888;font-size:.8rem">(enlace)</span>'}</li>`;
  const esPZ = tipo === 'PZ' || tipo === 'PZ_FINAL' || tipo === 'PZ_FIRMA';
  const asunto = {
    INICIAL: `Documentación de su retiro — ${nombre} — LOG&SER`,
    REENVIO: `Documentación de su retiro — ${nombre} — LOG&SER`,
    ACTUALIZACION: `Documentación de su retiro actualizada — ${nombre} — LOG&SER`,
    PZ: `Paz y salvo de su retiro — ${nombre} — LOG&SER`,
    PZ_FINAL: `Paz y salvo de su retiro (versión final) — ${nombre} — LOG&SER`,
    PZ_FIRMA: `Firma de su paz y salvo — ${nombre} — LOG&SER`,
  }[tipo] || `Documentación de su retiro — ${nombre} — LOG&SER`;

  let intro;
  if (tipo === 'PZ_FIRMA') {
    intro = 'Para terminar su proceso de retiro, le pedimos <strong>firmar su paz y salvo</strong>. Ingrese con el botón de abajo, revise los artículos registrados y firme.';
  } else if (tipo === 'PZ') {
    intro = 'Le enviamos su <strong>paz y salvo</strong> con los artículos registrados. Es una versión inicial: cuando las áreas terminen de validarlo le enviaremos la versión final.';
  } else if (tipo === 'PZ_FINAL') {
    intro = 'Le enviamos la <strong>versión final de su paz y salvo</strong>, ya validada por las áreas.';
  } else if (tipo === 'ACTUALIZACION') {
    intro = 'Le enviamos de nuevo los documentos de la finalización de su vínculo laboral, actualizados con los datos corregidos. Reemplazan a los que recibió antes.';
  } else {
    intro = 'En representación de <strong>LOG&amp;SER - Apoyo Logístico y Operativo S.A.S.</strong> le entregamos los documentos correspondientes a la finalización de su vínculo laboral.';
  }

  const bloqueCesantias = enlaces.urlCesantias ? `
        <div style="background:#f0f9ff;border:1px solid #bae6fd;border-radius:8px;padding:16px;margin:18px 0">
          <p style="color:#0369a1;font-weight:700;margin:0 0 6px;font-size:.95rem">Retiro de cesantías</p>
          <p style="color:#555;margin:0 0 12px;font-size:.9rem;line-height:1.6">
            Si desea que la compañía tramite ante su fondo el retiro de sus cesantías, ingrese al siguiente enlace y confirme su autorización:
          </p>
          <div style="text-align:center;margin:12px 0">
            <a href="${esc(enlaces.urlCesantias)}" style="display:inline-block;background:#0284c7;color:#fff;text-decoration:none;padding:12px 28px;border-radius:7px;font-size:.95rem;font-weight:700">Autorizar retiro de cesantías</a>
          </div>
          <p style="color:#888;font-size:.78rem;margin:6px 0 0">Si el botón no funciona, copie y pegue este enlace en su navegador:</p>
          <p style="color:#0284c7;font-size:.78rem;margin:2px 0 0;word-break:break-all">${esc(enlaces.urlCesantias)}</p>
        </div>` : '';

  const extras = [];
  if (enlaces.urlEVR) extras.push(`<li style="margin:0 0 4px"><a href="${esc(enlaces.urlEVR)}" style="color:#1a5fa8">Evaluación de retiro</a> <span style="color:#888;font-size:.8rem">(opcional, su opinión nos ayuda a mejorar)</span></li>`);
  const bloqueExtras = extras.length ? `
        <p style="color:#555;margin:14px 0 6px;font-size:.9rem">Si lo desea, también puede diligenciar:</p>
        <ul style="color:#333;font-size:.9rem;line-height:1.7;padding-left:18px;margin:0 0 12px">${extras.join('')}</ul>` : '';

  // Paz y salvo: solo el botón para firmarlo (sin mostrar la ruta), como la evaluación de retiro
  const bloquePZ = enlaces.urlPZ ? `
        <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:16px;margin:18px 0">
          <p style="color:#15803d;font-weight:700;margin:0 0 6px;font-size:.95rem">Paz y salvo — requiere su firma</p>
          <p style="color:#555;margin:0 0 12px;font-size:.9rem;line-height:1.6">
            Revise los artículos registrados en su paz y salvo y fírmelo electrónicamente:
          </p>
          <div style="text-align:center;margin:12px 0">
            <a href="${esc(enlaces.urlPZ)}" style="display:inline-block;background:#16a34a;color:#fff;text-decoration:none;padding:12px 28px;border-radius:7px;font-size:.95rem;font-weight:700">Firmar paz y salvo</a>
          </div>
        </div>` : '';
  const vigencia = (enlaces.urlCesantias || enlaces.urlEVR || enlaces.urlPZ)
    ? '<p style="color:#7a6000;background:#fffbea;border-left:4px solid #f0d060;padding:10px 14px;border-radius:0 4px 4px 0;font-size:.82rem;margin:14px 0">Los enlaces tienen una validez de 120 horas. Si no puede acceder, comuníquese con el área de Recursos Humanos.</p>'
    : '';

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="background:#fff;padding:30px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <p style="color:#555;margin:0 0 8px;font-size:.95rem">Cordial saludo, <strong>${esc(nombre)}</strong></p>
        <p style="color:#555;margin:0 0 16px;font-size:.92rem;line-height:1.6">${intro}</p>
        ${motivo && !esPZ ? `<div style="background:#f8f9fb;border-left:4px solid #1B2A5E;padding:10px 14px;font-size:.88rem;color:#444;margin:0 0 16px">Motivo de retiro: <strong>${esc(motivo)}</strong></div>` : ''}
        ${documentos.length ? `<p style="color:#555;margin:0 0 6px;font-size:.9rem">Los documentos van adjuntos a este correo y <strong>no requieren su firma</strong>:</p>
        <ul style="color:#333;font-size:.9rem;line-height:1.7;padding-left:18px;margin:0 0 12px">${documentos.map(linkDoc).join('')}</ul>` : ''}
        ${bloquePZ}
        ${bloqueCesantias}
        ${bloqueExtras}
        ${vigencia}
        <p style="color:#555;font-size:.9rem;line-height:1.6;margin:16px 0 4px">Le agradecemos el tiempo dedicado a nuestra organización. Quedamos atentos a cualquier inquietud.</p>
        <p style="color:#888;font-size:.85rem;margin:14px 0 0">Atentamente,</p>
        <p style="color:#1a1a2e;font-weight:700;font-size:.92rem;margin:4px 0 0">${esc(responsable.nombre || '')}</p>
        ${responsable.cargo ? `<p style="color:#888;font-size:.82rem;margin:2px 0 0">${esc(responsable.cargo)}</p>` : ''}
        <p style="color:#888;font-size:.82rem;margin:2px 0 0">LOG&amp;SER - Apoyo Logístico y Operativo S.A.S.</p>
      </div>
      <p style="text-align:center;color:#bbb;font-size:.75rem;margin-top:16px">Sistema de Gestión Documental — LOG&amp;SER S.A.S. · NIT 900.318.733-1</p>
    </div>`;
  return { asunto, html };
}

// ── Constancia de comunicación por correo electrónico (doc. 100, SCCE) ──
async function generarConstanciaRetiro(idHistorial) {
  const [hRows] = await pool.execute('SELECT * FROM Historial_Comunicaciones_Retiro WHERE id = ? LIMIT 1', [idHistorial]);
  if (!hRows.length) throw new Error('Comunicación no encontrada');
  const h = hRows[0];
  const vin = await cargarVinculacion(h.id_vinculacion);
  const usu = await datosUsuario(h.usuario);
  const [cdt] = await pool.execute('SELECT Id, Prefijo FROM Config_Doc_Trabajador WHERE Id = ? LIMIT 1', [ID_DOC_CONSTANCIA_CORREO]);
  const prefijo = cdt.length ? cdt[0].Prefijo : 'SCCE';
  let documentos = [];
  let enlaces = [];
  try { documentos = JSON.parse(h.documentos || '[]'); } catch (_) { documentos = []; }
  try { enlaces = JSON.parse(h.enlaces || '[]'); } catch (_) { enlaces = []; }

  const fila = (etq, val, extra = '') => `<tr><td class="data-label">${etq}</td><td class="data-val${extra}">${val}</td></tr>`;
  const filasDocs = documentos.length
    ? documentos.map((d, i) => fila(
      `${i + 1}. ${esc(d.titulo)}`,
      `${d.adjunto ? 'Adjunto al correo' : 'Enviado como enlace'}${d.sello ? ' — con el sello «' + esc(d.sello) + '»' : ''}<br><span class="mono-inline">SHA-256: ${esc(d.hash || 'No disponible')}</span>`
    )).join('\n      ')
    : fila('Documentos', 'Ninguno');
  const filasEnlaces = enlaces.length
    ? enlaces.map(e => fila(esc(e.titulo), `<span class="mono-inline">${esc(e.url)}</span>`)).join('\n      ')
    : fila('Enlaces', 'Ninguno');
  const evidencia = h.estado === 'ACEPTADO'
    ? [
      fila('Resultado', `Aceptado por el servidor de correo para ${esc(h.aceptados || h.destinatario)}${h.rechazados ? `; rechazado para ${esc(h.rechazados)}` : ''}`),
      fila('Respuesta del servidor', `<span class="mono-inline">${esc(h.respuesta_servidor || '—')}</span>`),
      fila('Identificador del mensaje', esc(h.message_id || '—'), ' mono'),
    ].join('\n      ')
    : fila('Resultado', `No enviado: ${esc(h.error || 'error del servidor de correo')}`);

  const plantilla = await obtenerPlantilla(PLANTILLA_CONSTANCIA);
  if (!plantilla) throw new Error(`Falta la plantilla ${PLANTILLA_CONSTANCIA} en Maestro_Plantillas`);
  const html = reemplazarVariables(plantilla.contenido_html, {
    logo_src: LOGO_BASE64,
    nombre_trabajador: esc(limpiarNombre(vin.Trabajador)),
    identificacion: esc(vin['Identificación']),
    cargo: esc(vin.Cargo || '—'),
    operacion: esc(vin['Operación'] || '—'),
    regional: esc(vin.Regional || '—'),
    motivo_retiro: esc(vin['Motivo del Retiro'] || '—'),
    fecha_retiro: esc(fechaLarga(vin['Fecha de Retiro'])),
    tipo_comunicacion: esc(TIPOS[h.tipo] || h.tipo),
    fecha_envio: fechaHora(h.fecha),
    email_trabajador: esc(h.destinatario || '—'),
    copias: esc(h.copia || '—'),
    enviado_por: esc(limpiarNombre(usu.Colaborador || usu.Nombre) || h.usuario || '—'),
    filas_documentos: filasDocs,
    filas_enlaces: filasEnlaces,
    filas_evidencia: evidencia,
    id_registro: esc(`${h.id_vinculacion} / ${h.id}`),
    fecha_generacion: fechaHora(new Date()),
  });
  const pdf = await generarPDF(html);

  const bucket = storage.bucket(process.env.BUCKET_PDFS || 'talenthub_central');
  const ident = String(vin['Identificación']);
  const nombre = `${ident}/${ident}.${prefijo}.${marcaTiempo()}.pdf`;
  await bucket.file(nombre).save(Buffer.from(pdf), { contentType: 'application/pdf' });
  const url = `https://storage.googleapis.com/${bucket.name}/${nombre}`;

  await pool.execute(
    `INSERT INTO Maestro_docTrabajador
     (id, Validación, Regional, Operación, Identificación, Estado, Fecha_Ingreso,
      TipoDocumento, Prefijo, Doc, Observaciones, Visualizar, Solicitud, Justificacion_Solicitud, Usuario, FechaRegistro)
     VALUES (?, 'PEND', ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, NOW())
     ON DUPLICATE KEY UPDATE Doc = VALUES(Doc), Observaciones = VALUES(Observaciones), FechaRegistro = VALUES(FechaRegistro)`,
    [
      `retiro-cc-${h.id}`, vin.Regional || null, vin['Operación'] || null, ident, vin.Estado || 'Retirado',
      toDateStr(vin['Fecha de Ingreso']), String(ID_DOC_CONSTANCIA_CORREO), prefijo, url,
      `Constancia de comunicación por correo: ${TIPOS[h.tipo] || h.tipo}`, h.usuario || 'sistema',
    ]
  );
  await pool.execute('UPDATE Historial_Comunicaciones_Retiro SET url_constancia = ? WHERE id = ?', [url, h.id]);
  return url;
}

/**
 * Envía al trabajador los documentos (adjuntos, sin pedir firma), guarda la evidencia y genera la
 * constancia. documentos: [{ prefijo, nombre, url, buffer, sello? }].
 * Devuelve { ok, estado, error, constanciaUrl, idHistorial }. No lanza por errores de correo.
 */
async function enviarComunicacionRetiro({ idVinculacion, tipo, documentos, usuario, req = null, conEnlaces = true }) {
  const vin = await cargarVinculacion(idVinculacion);
  const contacto = await contactoTrabajador(vin['Identificación']);
  const email = String(contacto.Email || '').trim();
  if (!correoValido(email)) return { ok: false, estado: 'SIN_CORREO', error: 'El trabajador no tiene un correo válido' };

  const usu = await datosUsuario(usuario);
  const copia = [...await copiaDocumentacionTrabajador(vin['Operación']), usu.Email]
    .filter(Boolean)
    .filter((c, i, arr) => c.toLowerCase() !== email.toLowerCase() && arr.findIndex(x => x.toLowerCase() === c.toLowerCase()) === i);
  // conEnlaces: true = evaluación, cesantías y firma del paz y salvo; 'pz' = solo la firma del paz y salvo
  const enlaces = conEnlaces === 'pz'
    ? { urlEVR: null, urlCesantias: null, urlPZ: await enlaceFirmaPazYSalvo(idVinculacion, baseUrlApp(req)) }
    : conEnlaces ? await enlacesTrabajador(vin, baseUrlApp(req)) : { urlEVR: null, urlCesantias: null, urlPZ: null };

  // Adjuntos (hasta 15 MB en total; lo que no quepa va como enlace)
  let total = 0;
  const adjuntos = [];
  const docsCorreo = documentos.map(d => {
    const titulo = d.prefijo === 'PZ'
      ? (d.final ? 'Paz y salvo' : 'Paz y salvo (versión inicial)')
      : (NOMBRES_VISIBLES[d.prefijo] || d.nombre || d.prefijo);
    const cabe = d.buffer && total + d.buffer.length <= MAX_ADJUNTOS_BYTES;
    if (cabe) {
      total += d.buffer.length;
      adjuntos.push({ filename: `${(d.nombre || d.prefijo).replace(/[^\w .()-]/g, '')}.pdf`, content: d.buffer, contentType: 'application/pdf' });
    }
    return { prefijo: d.prefijo, titulo, url: d.url, adjunto: !!cabe, hash: d.buffer ? sha256(d.buffer) : null, sello: d.sello || null };
  });

  const responsable = { nombre: limpiarNombre(usu.Colaborador || usu.Nombre), cargo: usu.Cargo || '' };
  const correo = correoTrabajador({
    tipo,
    nombre: limpiarNombre(vin.Trabajador),
    motivo: vin['Motivo del Retiro'] + (vin['Archivo Vinculación'] && ['Verbal', 'Escrita'].includes(vin['Archivo Vinculación']) ? ` (${vin['Archivo Vinculación']})` : ''),
    documentos: docsCorreo,
    enlaces,
    responsable,
  });

  const enlacesLista = [
    enlaces.urlPZ ? { titulo: 'Firma del paz y salvo', url: enlaces.urlPZ } : null,
    enlaces.urlCesantias ? { titulo: 'Autorización de retiro de cesantías', url: enlaces.urlCesantias } : null,
    enlaces.urlEVR ? { titulo: 'Evaluación de retiro (opcional)', url: enlaces.urlEVR } : null,
  ].filter(Boolean);

  let info = null;
  let error = null;
  try {
    info = await transporter.sendMail({
      from: `"LOG&SER Documentos" <${EMAIL_FROM}>`,
      to: email,
      cc: copia.length ? copia.join(', ') : undefined,
      subject: correo.asunto,
      html: correo.html,
      attachments: [LOGO_HEADER_ATTACHMENT, ...adjuntos],
    });
  } catch (err) {
    error = err;
    console.error(`[comunicacionRetiro] No se envió ${tipo} de ${idVinculacion}:`, err.message);
  }

  const [ins] = await pool.execute(
    `INSERT INTO Historial_Comunicaciones_Retiro
     (id_vinculacion, identificacion, tipo, fecha, destinatario, copia, estado, message_id, respuesta_servidor,
      aceptados, rechazados, documentos, enlaces, error, usuario)
     VALUES (?, ?, ?, NOW(), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      idVinculacion, String(vin['Identificación']), tipo, corto(email, 255), corto(copia.join(', '), 2000),
      info ? 'ACEPTADO' : 'ERROR', corto(info && info.messageId, 255), corto(info ? info.response : (error && error.response), 500),
      corto(info && (info.accepted || []).join(', '), 1000), corto(info && (info.rejected || []).join(', '), 1000),
      JSON.stringify(docsCorreo.map(({ prefijo, titulo, url, adjunto, hash, sello }) => ({ prefijo, titulo, url, adjunto, hash, sello }))),
      JSON.stringify(enlacesLista), corto(error && error.message, 500), corto(usuario, 50),
    ]
  );

  let constanciaUrl = null;
  if (info) {
    try {
      constanciaUrl = await generarConstanciaRetiro(ins.insertId);
    } catch (err) {
      console.error(`[comunicacionRetiro] No se generó la constancia de ${idVinculacion}:`, err.message);
    }
  }
  return {
    ok: !!info, estado: info ? 'ACEPTADO' : 'ERROR', error: error ? error.message : null,
    constanciaUrl, idHistorial: ins.insertId,
  };
}

// ── Aviso a Nómina: el trabajador no tiene correo, se sigue con los enlaces de firma ──
async function avisarRetiroSinCorreo({ vin, usuario, emailRegistrado }) {
  const para = await destinatariosAvisoSinCorreo(vin['Operación']);
  if (!para.length) return false;
  const usu = await datosUsuario(usuario);
  const nombre = limpiarNombre(vin.Trabajador);
  const html = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="background:#fff;padding:28px;border-radius:0 0 8px 8px">
        <h2 style="color:#1a1a2e;margin:0 0 10px;font-size:1.15rem">Retiro sin correo del trabajador</h2>
        <p style="color:#555;font-size:.92rem;line-height:1.6;margin:0 0 14px">
          Los documentos de retiro de este trabajador no se pudieron enviar a su correo porque no tiene uno válido registrado.
          Se generaron los enlaces de firma como antes: hay que hacerlos llegar por otro medio (WhatsApp o entrega física).
        </p>
        <table style="width:100%;border-collapse:collapse;font-size:.9rem">
          <tr><td style="padding:6px 0;color:#888;width:150px">Trabajador:</td><td style="padding:6px 0;font-weight:700">${esc(nombre)}</td></tr>
          <tr><td style="padding:6px 0;color:#888">Identificación:</td><td style="padding:6px 0">${esc(vin['Identificación'])}</td></tr>
          <tr><td style="padding:6px 0;color:#888">Cargo:</td><td style="padding:6px 0">${esc(vin.Cargo || '—')}</td></tr>
          <tr><td style="padding:6px 0;color:#888">Operación:</td><td style="padding:6px 0">${esc(vin['Operación'] || '—')}</td></tr>
          <tr><td style="padding:6px 0;color:#888">Motivo:</td><td style="padding:6px 0">${esc(vin['Motivo del Retiro'] || '—')}</td></tr>
          <tr><td style="padding:6px 0;color:#888">Correo registrado:</td><td style="padding:6px 0">${esc(emailRegistrado || 'Ninguno')}</td></tr>
          <tr><td style="padding:6px 0;color:#888">Gestionado por:</td><td style="padding:6px 0">${esc(limpiarNombre(usu.Colaborador || usu.Nombre) || usuario || '—')}</td></tr>
        </table>
      </div>
    </div>`;
  await transporter.sendMail({
    from: `"LOG&SER Documentos" <${EMAIL_FROM}>`,
    to: para.join(', '),
    cc: usu.Email && !para.some(p => p.toLowerCase() === usu.Email.toLowerCase()) ? usu.Email : undefined,
    subject: `Retiro sin correo del trabajador — ${nombre}`,
    html,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
  return true;
}

/**
 * Genera los documentos de retiro sin firma del trabajador y los envía (tipo INICIAL, REENVIO o
 * ACTUALIZACION). Con regenerar=false reutiliza los PDF ya generados.
 * Devuelve el resultado de enviarComunicacionRetiro más { documentos: [prefijos] }.
 */
async function procesarEnvioSinFirma({ idVinculacion, usuario, tipo = 'INICIAL', regenerar = true, req = null }) {
  const vin = await cargarVinculacion(idVinculacion);
  // Marca la vinculación: desde aquí la constancia (doc. 100) es requisito de la legalización
  let fecha = vin.comunicacion_retiro_en;
  if (!fecha) {
    fecha = new Date();
    await pool.execute('UPDATE `Maestro_Vinculación` SET comunicacion_retiro_en = NOW() WHERE `Id Vinculación` = ?', [idVinculacion]);
  }
  const condicion = await obtenerCondicionRetiro(vin['Motivo del Retiro']);
  const sello = textoComunicado(fecha);

  const documentos = [];
  const errores = [];
  const intentar = async (nombre, fn) => {
    try { const d = await fn(); if (d) documentos.push({ ...d, sello }); }
    catch (err) { console.error(`[comunicacionRetiro] ${nombre}:`, err.message); errores.push(nombre); }
  };

  if (regenerar) {
    const { generarCertificadoComunicado } = require('../routes/firmarcertificadoretiro');
    const { generarAceptacionRenunciaComunicada } = require('../routes/firmarenuncia');
    const { generarExamenEgresoComunicado } = require('../routes/firmarexamenegreso');
    const { generarCesantiasComunicado } = require('../routes/firmarcesantias');
    await intentar('Certificado laboral', () => generarCertificadoComunicado(idVinculacion, fecha, usuario));
    if (condicion?.TieneAR) await intentar('Aceptación de renuncia', () => generarAceptacionRenunciaComunicada(idVinculacion, fecha, usuario));
    if (await obtenerPlantilla('examen_egreso').catch(() => null)) {
      await intentar('Examen de egreso', () => generarExamenEgresoComunicado(idVinculacion, fecha, usuario));
    }
    const anioIngreso = vin['Fecha de Ingreso'] ? new Date(vin['Fecha de Ingreso']).getFullYear() : null;
    if (anioIngreso && anioIngreso < new Date().getFullYear() && await obtenerPlantilla('cesantias_retiro').catch(() => null)) {
      await intentar('Cesantías', () => generarCesantiasComunicado(idVinculacion, fecha, usuario));
    }
  } else {
    const existentes = await documentosExistentes(vin, ['CT', 'AR', 'EMOE', 'CRS']);
    for (const pref of ['CT', 'AR', 'EMOE', 'CRS']) {
      if (!existentes[pref]) continue;
      await intentar(NOMBRES[pref], async () => ({ prefijo: pref, nombre: NOMBRES[pref], url: existentes[pref], buffer: await descargarPdf(existentes[pref]) }));
    }
  }

  // Documentos que aporta el trabajador o la operación (carta de renuncia, evaluación de desempeño)
  const otros = await documentosExistentes(vin, ['CR', 'ED']);
  for (const pref of ['CR', 'ED']) {
    if (!otros[pref]) continue;
    try {
      const buffer = await descargarPdf(otros[pref]);
      documentos.push({ prefijo: pref, nombre: NOMBRES[pref], url: otros[pref], buffer });
    } catch (err) {
      console.warn(`[comunicacionRetiro] No se adjuntó ${pref}:`, err.message);
    }
  }

  // Paz y salvo: el trabajador lo firma con el botón del correo (enlacesTrabajador). Solo se adjunta
  // el PDF si ya está completado (versión final) o si es de los que antes se comunicaban sin firma.
  try {
    const [pzRows] = await pool.execute(
      'SELECT estado, comunicado_trabajador_en FROM Maestro_pazysalvo WHERE id_vinculacion = ? ORDER BY fecha_creacion DESC LIMIT 1',
      [idVinculacion]
    );
    const pzFila = pzRows[0];
    if (pzFila && (pzFila.estado === 'completado' || pzFila.comunicado_trabajador_en)) {
      const pz = await pazYSalvoParaEnvio(idVinculacion);
      if (pz) documentos.push({ ...pz, sello: pz.final || !pzFila.comunicado_trabajador_en ? null : sello });
    }
  } catch (err) {
    console.error('[comunicacionRetiro] Paz y salvo:', err.message);
    errores.push('Paz y salvo');
  }

  const resultado = await enviarComunicacionRetiro({ idVinculacion, tipo, documentos, usuario, req });
  return { ...resultado, documentos: documentos.map(d => d.prefijo), erroresDocumentos: errores, fecha };
}

// Paz y salvo: versión inicial (al relacionar o corregir artículos) o final (áreas completas)
async function enviarPazYSalvoComunicado({ idVinculacion, usuario, req = null }) {
  const pz = await pazYSalvoParaEnvio(idVinculacion);
  if (!pz) return { ok: false, estado: 'SIN_PZ', error: 'El paz y salvo aún no tiene artículos' };
  const [pRows] = await pool.execute('SELECT comunicado_trabajador_en FROM Maestro_pazysalvo WHERE id_vinculacion = ? ORDER BY fecha_creacion DESC LIMIT 1', [idVinculacion]);
  const sello = pRows.length && pRows[0].comunicado_trabajador_en ? textoComunicado(pRows[0].comunicado_trabajador_en) : null;
  return enviarComunicacionRetiro({
    idVinculacion, tipo: pz.final ? 'PZ_FINAL' : 'PZ', documentos: [{ ...pz, sello }], usuario, req, conEnlaces: false,
  });
}

// Correo al trabajador solo con el botón para firmar el paz y salvo (cuando se relacionan los artículos
// después de enviar los documentos). Queda en el historial con su constancia.
async function enviarSolicitudFirmaPazYSalvo({ idVinculacion, usuario, req = null }) {
  if (!(await enlaceFirmaPazYSalvo(idVinculacion, baseUrlApp(req)))) {
    return { ok: false, estado: 'SIN_ENLACE', error: 'El paz y salvo no tiene enlace de firma pendiente (aún sin artículos, ya firmado o completado)' };
  }
  return enviarComunicacionRetiro({ idVinculacion, tipo: 'PZ_FIRMA', documentos: [], usuario, req, conEnlaces: 'pz' });
}

// Paz y salvo completado: si la documentación de retiro se envió por correo, se le envía al trabajador
// la versión final con su constancia.
async function enviarPazYSalvoFinalSiComunicado({ idVinculacion, usuario, req = null }) {
  const vin = await cargarVinculacion(idVinculacion);
  if (!vin.comunicacion_retiro_en) return null;
  return enviarPazYSalvoComunicado({ idVinculacion, usuario: usuario || vin.Usuario, req });
}

// Comunicaciones de una vinculación (para la ventana de Gestión de retiro)
async function comunicacionesVinculacion(idVinculacion) {
  try {
    const [rows] = await pool.execute(
      `SELECT id, tipo, fecha, destinatario, estado, error, url_constancia
         FROM Historial_Comunicaciones_Retiro WHERE id_vinculacion = ? ORDER BY fecha, id`,
      [idVinculacion]
    );
    return rows.map(r => ({
      id: r.id, tipo: r.tipo, titulo: TIPOS[r.tipo] || r.tipo, fecha: fechaHora(r.fecha),
      destinatario: r.destinatario, estado: r.estado, error: r.error, urlConstancia: r.url_constancia,
    }));
  } catch (_) {
    return [];
  }
}

module.exports = {
  correoValido,
  procesarEnvioSinFirma,
  enviarPazYSalvoComunicado,
  enviarSolicitudFirmaPazYSalvo,
  enviarPazYSalvoFinalSiComunicado,
  enviarComunicacionRetiro,
  generarConstanciaRetiro,
  avisarRetiroSinCorreo,
  comunicacionesVinculacion,
  fechaCorta,
};
