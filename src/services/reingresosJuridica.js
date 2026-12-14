/**
 * TalentHub › Reingresos: aval de Jurídica antes de pasar a la Sociodemográfica a un aspirante que ya
 * trabajó en Logyser (tiene una vinculación anterior en Maestro_Vinculación).
 *
 * Flujo:
 *  1. En Admin del aspirante, "Enviar a Jurídica para aprobación" (POST /seleccion/finalizar-contratacion)
 *     guarda la solicitud en Dynamic_Reingresos_Juridica con los datos de vinculación (regional,
 *     operación, fecha de ingreso, salario) y avisa a Jurídica. El Admin queda bloqueado en ámbar.
 *  2. En la pestaña Reingresos (Maestro_Menu talenthub / Reingresos) Jurídica la marca:
 *     - Apto: se contrata con los datos guardados (misma rutina de la Sociodemográfica).
 *     - No apto: el aspirante queda en estado 'No apto' (Admin bloqueado en vinotinto).
 *     El adjunto opcional queda en la carpeta del aspirante como OTROS.
 *  3. Quien envió puede anular la solicitud pendiente; los roles configurados pueden reabrir un No apto.
 *
 * Reglas en Config_Parametros (talenthub / Reingresos); si una fila no existe se usa el valor por defecto.
 */
const pool = require('./db');

const MODULO = 'talenthub';
const SECCION = 'Reingresos';
const SECCION_MENU = 'Reingresos';
const ESTADO_NO_APTO = 'No apto';
const ID_DOC_OTROS_DEFAULT = 41; // Config_Doc_Trabajador OTROS

const P = {
  HABILITAR:       'Habilitar notificaciones de correo en Reingresos',
  ROLES_APRUEBAN:  'Roles que aprueban reingresos',
  PARA:            'Aviso de reingreso - Para:',
  COPIA:           'Aviso de reingreso - Copia:',
  ROLES_ANULAN:    'Roles que pueden anular solicitudes de reingreso',
  ROLES_REABREN:   'Roles que pueden reabrir un No apto',
  DIAS_RECORDATORIO: 'Días para recordar reingresos pendientes',
  CAMBIO_CARGO:    'Pedir aval de Jurídica en cambio de cargo de un activo',
};

const DEFAULTS = {
  [P.HABILITAR]:       '1',
  [P.ROLES_APRUEBAN]:  'Juridica, Sistema',
  [P.PARA]:            'Juridica',
  [P.COPIA]:           'admin@logyser.com',
  [P.ROLES_ANULAN]:    'CoorSelección, Sistema',
  [P.ROLES_REABREN]:   'Sistema',
  [P.DIAS_RECORDATORIO]: '2',
  [P.CAMBIO_CARGO]:    '0',
};

const normalizar = (v) => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
const lista = (txt) => String(txt || '').split(',').map(x => x.trim()).filter(Boolean);
const esSi = (v) => ['1', 'si', 'true', 'yes'].includes(normalizar(v));
const limpiarNombre = (t) => { const p = String(t || '').split(' ** '); return (p.length > 1 ? p[1] : t || '').trim(); };
const escaparHtml = (t) => String(t == null ? '' : t)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// Fecha (DATE o 'AAAA-MM-DD') → 'AAAA-MM-DD'
function fechaISO(v) {
  if (!v) return null;
  if (v instanceof Date) {
    if (isNaN(v)) return null;
    return v.toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  }
  const m = String(v).match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}
const hoyBogota = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
function fechaLarga(v) {
  const iso = fechaISO(v);
  if (!iso) return '—';
  const d = new Date(`${iso}T12:00:00-05:00`).toLocaleDateString('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'long', year: 'numeric' });
  return d;
}

// ── Parámetros ──────────────────────────────────────────────────────────────
const TTL_MS = 60 * 1000;
let cache = { t: 0, data: null };

async function obtenerConfigReingresos() {
  if (cache.data && Date.now() - cache.t < TTL_MS) return cache.data;
  let mapa = {};
  try {
    const [rows] = await pool.execute(
      'SELECT Concepto, Parametro FROM Config_Parametros WHERE Modulo = ? AND Seccion = ?',
      [MODULO, SECCION]
    );
    rows.forEach(r => { mapa[r.Concepto] = r.Parametro == null ? '' : String(r.Parametro); });
  } catch (err) {
    console.error('[reingresosJuridica] No se pudieron leer los parámetros, se usan los valores por defecto:', err.message);
    mapa = {};
  }
  const valor = (c) => (Object.prototype.hasOwnProperty.call(mapa, c) ? mapa[c] : DEFAULTS[c]);
  const dias = parseFloat(String(valor(P.DIAS_RECORDATORIO) || '').replace(',', '.'));
  const data = {
    notificaciones: esSi(valor(P.HABILITAR)),
    rolesAprueban: lista(valor(P.ROLES_APRUEBAN)).map(normalizar),
    para: lista(valor(P.PARA)),
    copia: lista(valor(P.COPIA)),
    rolesAnulan: lista(valor(P.ROLES_ANULAN)).map(normalizar),
    rolesReabren: lista(valor(P.ROLES_REABREN)).map(normalizar),
    diasRecordatorio: Number.isFinite(dias) && dias > 0 ? Math.min(dias, 60) : 0,
    avalEnCambioCargo: esSi(valor(P.CAMBIO_CARGO)),
  };
  cache = { t: Date.now(), data };
  return data;
}

const rolEn = (roles, rol) => !!normalizar(rol) && roles.includes(normalizar(rol));

async function usuarioPorId(usuarioId) {
  if (!usuarioId) return null;
  const [rows] = await pool.execute('SELECT ID, Nombre, Colaborador, Rol, Email FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [usuarioId]);
  return rows[0] || null;
}
const nombreUsuario = (u) => (u ? limpiarNombre(u.Colaborador) || u.Nombre || u.ID : '');

// ── Detección ───────────────────────────────────────────────────────────────
// Reingreso = la cédula ya tiene una vinculación en Maestro_Vinculación. Si sigue activa es un cambio de
// cargo, que solo pasa por Jurídica si 'Pedir aval de Jurídica en cambio de cargo de un activo' = 1.
async function detectarReingreso(identificacion) {
  const [rows] = await pool.execute(
    `SELECT \`Id Vinculación\` AS id, Cargo AS cargo, \`Operación\` AS operacion, Regional AS regional, Estado AS estado,
            \`Fecha de Ingreso\` AS fecha_ingreso, \`Fecha de Retiro\` AS fecha_retiro,
            \`Motivo del Retiro\` AS motivo_retiro, \`Origen Retiro\` AS origen_retiro
       FROM \`Maestro_Vinculación\`
      WHERE \`Identificación\` = ?
      ORDER BY \`Fecha de Ingreso\` DESC`,
    [String(identificacion || '').trim()]
  );
  if (!rows.length) return { esReingreso: false, requiereAval: false, activo: false, anterior: null, vinculaciones: 0 };
  const cfg = await obtenerConfigReingresos();
  const activo = rows.some(r => normalizar(r.estado) === 'activo');
  const r = rows[0];
  return {
    esReingreso: true,
    activo,
    requiereAval: !activo || cfg.avalEnCambioCargo,
    vinculaciones: rows.length,
    anterior: {
      cargo: r.cargo, operacion: r.operacion, regional: r.regional, estado: r.estado,
      fechaIngreso: fechaISO(r.fecha_ingreso), fechaRetiro: fechaISO(r.fecha_retiro),
      motivoRetiro: r.motivo_retiro, origenRetiro: r.origen_retiro,
    },
  };
}

// Última solicitud del proceso actual del aspirante (sin las anuladas ni reabiertas)
async function solicitudVigente(idAspirante, procesoNumero) {
  const [rows] = await pool.execute(
    `SELECT * FROM Dynamic_Reingresos_Juridica
      WHERE id_aspirante = ? AND proceso_numero = ? AND estado IN ('PENDIENTE', 'PROCESANDO', 'APTO', 'NO APTO')
      ORDER BY id DESC LIMIT 1`,
    [idAspirante, Number(procesoNumero || 1)]
  );
  return rows[0] || null;
}

// Último "No apto" de la cédula en cualquier proceso (aviso si vuelve a postularse)
async function ultimoNoApto(identificacion) {
  const [rows] = await pool.execute(
    `SELECT fecha_decision, decidido_nombre, observaciones FROM Dynamic_Reingresos_Juridica
      WHERE identificacion = ? AND estado IN ('NO APTO', 'REABIERTO') AND apto = 0
      ORDER BY fecha_decision DESC LIMIT 1`,
    [String(identificacion || '').trim()]
  );
  return rows[0] || null;
}

// ── Correos ─────────────────────────────────────────────────────────────────
// Lista de roles y/o correos → correos (los roles se resuelven con Maestro_Usuarios.Email)
async function correosDe(destinos) {
  const correos = new Set();
  const roles = [];
  destinos.forEach(d => (d.includes('@') ? correos.add(d.trim().toLowerCase()) : roles.push(normalizar(d))));
  if (roles.length) {
    const [rows] = await pool.execute("SELECT Rol, Email FROM Maestro_Usuarios WHERE Email IS NOT NULL AND Email <> ''");
    rows.forEach(r => { if (roles.includes(normalizar(r.Rol)) && String(r.Email).includes('@')) correos.add(String(r.Email).trim().toLowerCase()); });
  }
  return [...correos];
}

function baseUrl(req) {
  if (process.env.BASE_URL) return process.env.BASE_URL.replace(/\/$/, '');
  if (req) return `${req.secure ? 'https' : 'http'}://${req.get('host')}`;
  return '';
}

function tablaDatos(filas) {
  return `<table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:0.9rem">${filas
    .filter(f => f)
    .map(([k, v], i) => `<tr${i % 2 ? '' : ' style="background:#f7fafc"'}><td style="padding:8px 10px;font-weight:bold;color:#4a5568;width:38%">${escaparHtml(k)}</td><td style="padding:8px 10px;color:#2d3748">${v}</td></tr>`)
    .join('')}</table>`;
}

function datosSolicitud(s, anterior) {
  const a = anterior || {};
  return tablaDatos([
    ['Aspirante', `${escaparHtml(s.nombre)} (${escaparHtml(s.identificacion)})`],
    ['Cargo', escaparHtml(s.cargo || '—')],
    ['Operación', escaparHtml(`${s.operacion || '—'}${s.regional ? ` · ${s.regional}` : ''}`)],
    ['Fecha de ingreso', escaparHtml(fechaLarga(s.fecha_ingreso))],
    ['Responsable de selección', escaparHtml(s.solicitado_nombre || s.solicitado_por || '—')],
    anterior ? ['Ingreso anterior', escaparHtml(`${a.cargo || '—'} · ${a.operacion || '—'} · ${fechaLarga(a.fechaIngreso)} a ${a.fechaRetiro ? fechaLarga(a.fechaRetiro) : (normalizar(a.estado) === 'activo' ? 'hoy (sigue activo)' : '—')}`)] : null,
    anterior && a.motivoRetiro ? ['Motivo del retiro', escaparHtml(`${a.motivoRetiro}${a.origenRetiro ? ` (${a.origenRetiro})` : ''}`)] : null,
  ]);
}

function plantilla({ titulo, color, intro, cuerpo, enlace, textoEnlace }) {
  const { encabezadoLogo, COLOR_ENCABEZADO_AZUL } = require('./email');
  return `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;border:1px solid #edf2f7;border-radius:8px">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="padding:24px;background:#ffffff">
        <div style="display:inline-block;background:${color}1a;border:1px solid ${color};color:${color};border-radius:6px;padding:5px 14px;font-weight:bold;font-size:0.85rem;margin-bottom:14px">${escaparHtml(titulo)}</div>
        <p style="color:#4a5568;line-height:1.6;margin:0 0 6px">${intro}</p>
        ${cuerpo}
        ${enlace ? `<div style="text-align:center;margin:24px 0 8px"><a href="${escaparHtml(enlace)}" target="_blank" style="background:#1B2A5E;color:#fff;padding:12px 24px;text-decoration:none;font-weight:bold;border-radius:6px;display:inline-block">${escaparHtml(textoEnlace)}</a></div>` : ''}
      </div>
      <div style="padding:14px 24px;background:#f8f9fb;font-size:.78rem;color:#aaa;text-align:center">Correo automático de TalentHub — LOG&amp;SER S.A.S.</div>
    </div>`;
}

async function enviar({ para, copia, asunto, html }) {
  const { transporter, EMAIL_FROM } = require('./email');
  const to = [...new Set(para)].filter(Boolean);
  const cc = [...new Set(copia)].filter(c => c && !to.includes(c));
  if (!to.length && !cc.length) return;
  await transporter.sendMail({
    from: `"LOG&SER TalentHub" <${EMAIL_FROM}>`,
    to: (to.length ? to : cc).join(', '),
    cc: to.length && cc.length ? cc.join(', ') : undefined,
    subject: asunto,
    html,
  });
}

// Destinatarios: Para = 'Aviso de reingreso - Para:' (+ extraPara); Copia = 'Aviso de reingreso - Copia:'
// + quien envió + extraCopia. Corre en segundo plano: un fallo del correo no afecta el proceso.
async function notificar({ tipo, solicitud, anterior = null, req = null, extraPara = [], extraCopia = [], paraSolicitante = false }) {
  try {
    const cfg = await obtenerConfigReingresos();
    if (!cfg.notificaciones) return;
    const s = solicitud;
    const solicitante = await usuarioPorId(s.solicitado_por);
    const correoSolicitante = solicitante && String(solicitante.Email || '').includes('@') ? solicitante.Email.trim().toLowerCase() : null;
    const juridica = await correosDe(cfg.para);
    const copiaCfg = await correosDe(cfg.copia);
    const enlace = `${baseUrl(req)}/talenthub?tab=Reingresos`;
    const nombre = s.nombre || s.identificacion;
    let asunto; let html; let para; let copia;

    if (tipo === 'solicitud' || tipo === 'recordatorio') {
      asunto = tipo === 'solicitud'
        ? `Reingreso pendiente de aval de Jurídica — ${nombre}`
        : `RECORDATORIO: reingreso pendiente de aval de Jurídica — ${nombre}`;
      html = plantilla({
        titulo: tipo === 'solicitud' ? 'Reingreso para aval de Jurídica' : 'Recordatorio: reingreso pendiente',
        color: '#d97706',
        intro: tipo === 'solicitud'
          ? `<b>${escaparHtml(s.solicitado_nombre || 'Selección')}</b> envió a Jurídica el siguiente aspirante, que ya trabajó en Logyser. Jurídica debe indicar si es <b>Apto</b> o <b>No apto</b> antes de que pase a la Sociodemográfica.`
          : `Este reingreso sigue pendiente de aval desde el ${escaparHtml(fechaLarga(s.fecha_solicitud))}. Mientras Jurídica no lo marque, el aspirante no pasa a la Sociodemográfica.`,
        cuerpo: datosSolicitud(s, anterior),
        enlace, textoEnlace: 'Revisar en Reingresos',
      });
      para = juridica.concat(extraPara);
      copia = copiaCfg.concat(correoSolicitante ? [correoSolicitante] : [], extraCopia);
    } else if (tipo === 'decision') {
      const apto = Number(s.apto) === 1;
      asunto = `Reingreso ${apto ? 'APTO' : 'NO APTO'} por Jurídica — ${nombre}`;
      html = plantilla({
        titulo: apto ? 'Apto por Jurídica' : 'No apto por Jurídica',
        color: apto ? '#15803d' : '#7f1d1d',
        intro: apto
          ? `Jurídica avaló el reingreso. El aspirante <b>pasó a la Sociodemográfica como contratado</b> con la fecha de ingreso indicada abajo.`
          : `Jurídica indicó que el aspirante <b>no es apto</b> para el reingreso. El aspirante quedó bloqueado en Admin y no pasa a la Sociodemográfica.`,
        cuerpo: datosSolicitud(s, anterior) + tablaDatos([
          ['Decisión', `<b style="color:${apto ? '#15803d' : '#7f1d1d'}">${apto ? 'Apto' : 'No apto'}</b>`],
          ['Decidido por', escaparHtml(`${s.decidido_nombre || s.decidido_por || '—'} · ${fechaLarga(s.fecha_decision)}`)],
          s.fecha_ingreso_original ? ['Fecha de ingreso', escaparHtml(`Jurídica la cambió: ${fechaLarga(s.fecha_ingreso_original)} → ${fechaLarga(s.fecha_ingreso)}`)] : null,
          s.observaciones ? ['Observaciones', escaparHtml(s.observaciones).replace(/\n/g, '<br>')] : null,
          s.documento_path ? ['Documento adjunto', 'En la carpeta del aspirante (OTROS)'] : null,
        ]),
        enlace, textoEnlace: 'Ver en Reingresos',
      });
      para = correoSolicitante ? [correoSolicitante] : [];
      copia = juridica.concat(copiaCfg, extraCopia);
    } else if (tipo === 'anulacion' || tipo === 'reapertura') {
      const anul = tipo === 'anulacion';
      asunto = `${anul ? 'Solicitud de reingreso anulada' : 'No apto reabierto'} — ${nombre}`;
      html = plantilla({
        titulo: anul ? 'Solicitud anulada' : 'No apto reabierto',
        color: '#475569',
        intro: anul
          ? 'La solicitud de aval de este reingreso se anuló: Jurídica ya no debe revisarla.'
          : 'Se reabrió el aspirante marcado No apto: vuelve a "En proceso" y Selección puede enviarlo de nuevo a Jurídica.',
        cuerpo: datosSolicitud(s, anterior) + tablaDatos([
          ['Por', escaparHtml(s._cerradoNombre || s.cerrado_por || '—')],
          s.motivo_cierre ? ['Motivo', escaparHtml(s.motivo_cierre)] : null,
        ]),
        enlace: null,
      });
      para = juridica.concat(paraSolicitante && correoSolicitante ? [correoSolicitante] : []);
      copia = copiaCfg.concat(!paraSolicitante && correoSolicitante ? [correoSolicitante] : [], extraCopia);
    } else {
      return;
    }
    await enviar({ para, copia, asunto, html });
  } catch (err) {
    console.error(`[reingresosJuridica] No se pudo enviar el correo de ${tipo}:`, err.message);
  }
}

// ── Recordatorios (tarea programada) ────────────────────────────────────────
async function verificarRecordatoriosReingreso() {
  try {
    const cfg = await obtenerConfigReingresos();
    if (!cfg.notificaciones || !cfg.diasRecordatorio) return;
    const horas = Math.round(cfg.diasRecordatorio * 24);
    const [rows] = await pool.execute(
      `SELECT * FROM Dynamic_Reingresos_Juridica
        WHERE estado = 'PENDIENTE'
          AND COALESCE(ultimo_recordatorio, fecha_solicitud) <= CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '-05:00') - INTERVAL ? HOUR`,
      [horas]
    );
    for (const s of rows) {
      // Se reclama antes de enviar (dos servicios de Cloud Run revisan a la vez)
      const [claim] = await pool.execute(
        `UPDATE Dynamic_Reingresos_Juridica
            SET ultimo_recordatorio = CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '-05:00'), recordatorios_enviados = recordatorios_enviados + 1
          WHERE id = ? AND estado = 'PENDIENTE' AND recordatorios_enviados = ?`,
        [s.id, s.recordatorios_enviados]
      );
      if (!claim.affectedRows) continue;
      const det = await detectarReingreso(s.identificacion);
      await notificar({ tipo: 'recordatorio', solicitud: s, anterior: det.anterior });
    }
  } catch (err) {
    if (err.code !== 'ER_NO_SUCH_TABLE') console.error('[reingresosJuridica] Recordatorios:', err.message);
  }
}

module.exports = {
  SECCION_MENU,
  ESTADO_NO_APTO,
  ID_DOC_OTROS_DEFAULT,
  obtenerConfigReingresos,
  rolEn,
  usuarioPorId,
  nombreUsuario,
  detectarReingreso,
  solicitudVigente,
  ultimoNoApto,
  notificar,
  verificarRecordatoriosReingreso,
  fechaISO,
  hoyBogota,
  normalizar,
};
