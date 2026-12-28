/**
 * recordatorioInventario.js
 * Correo general de recordatorio de la confirmación de inventario del mes. Se envía el día de inicio
 * de la ventana ("Día de inicio de confirmación de inventario", 7:50 AM hora de Bogotá; ver
 * iniciarProgramadorRecordatorioInventario), desde Historial de Confirmaciones o con el script manual.
 *
 * Config_Parametros (Modulo 'inventario', Seccion 'Inventario'):
 *   - Habilitar recordatorio de confirmación de inventario
 *   - Recordatorio de confirmación de inventario - Para:   (roles o correos)
 *   - Recordatorio de confirmación de inventario - Copia:  (roles o correos)
 *   - Categorías del recordatorio de confirmación
 */
const pool = require('./db');
const { transporter, EMAIL_FROM, FOOTER, encabezadoLogo, LOGO_HEADER_ATTACHMENT, COLOR_ENCABEZADO_AZUL } = require('./email');
const { obtenerConfigRecordatorioConfirmacion, hoyBogota, nombreMes } = require('./configInventario');
const { reclamarTareaDiaria, terminarTareaDiaria } = require('./tareaProgramadaUnica');

const TAREA = 'recordatorio_confirmacion_inventario';
const URL_INVENTARIO = 'https://digital.logyser.com/inventario';
const DIAS_ES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const EMAIL_VALIDO = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

const esc = (v) => String(v == null ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Lista de Config_Parametros → correos: los valores con "@" son correos directos; los demás son
// roles y se envía a TODOS los usuarios de Maestro_Usuarios con ese Rol (correo general, sin
// filtrar por operación). Sin repetir y omitiendo vacíos o inválidos.
async function resolverCorreos(valores) {
  const correos = valores.filter((v) => v.includes('@'));
  const roles = valores.filter((v) => !v.includes('@'));
  if (roles.length) {
    const [rows] = await pool.execute(
      `SELECT Email FROM Maestro_Usuarios
       WHERE Rol IN (${roles.map(() => '?').join(',')}) AND Email IS NOT NULL AND Email <> ''`,
      roles
    );
    correos.push(...rows.map((r) => r.Email));
  }
  const vistos = new Set();
  return correos.map((c) => String(c || '').trim()).filter((c) => {
    const k = c.toLowerCase();
    if (!EMAIL_VALIDO.test(c) || vistos.has(k)) return false;
    vistos.add(k);
    return true;
  });
}

// Destinatarios del recordatorio: { habilitado, para, copia } (la copia no repite a los del Para).
async function obtenerDestinatariosRecordatorio() {
  const cfg = await obtenerConfigRecordatorioConfirmacion();
  const para = await resolverCorreos(cfg.para);
  const enPara = new Set(para.map((c) => c.toLowerCase()));
  const copia = (await resolverCorreos(cfg.copia)).filter((c) => !enPara.has(c.toLowerCase()));
  return { ...cfg, para, copia };
}

// "domingo 30 de noviembre de 2026" (último día del mes de `fecha`, hora de Bogotá)
function textoUltimoDia(fecha) {
  const h = hoyBogota(fecha);
  const diaSemana = DIAS_ES[new Date(Date.UTC(h.anio, h.mes - 1, h.ultimoDia)).getUTCDay()];
  return `${diaSemana} ${h.ultimoDia} de ${nombreMes(h.mesClave)}`;
}

function construirHtml({ mesTexto, categorias, plazo }) {
  const listaCategorias = categorias.map((c) => `<li style="margin:2px 0"><strong>${esc(c)}</strong></li>`).join('');
  return `
    <div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;border:1px solid #e0e0e0;border-radius:8px;overflow:hidden">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="padding:24px;color:#222;line-height:1.55">
        <h2 style="color:#1B2A5E;margin-top:0;font-size:1.15rem">Confirmación de inventario de ${esc(mesTexto)}</h2>
        <p>Cordial saludo.</p>
        <p>Ya está habilitada la <strong>confirmación del inventario de ${esc(mesTexto)}</strong> en la plataforma.</p>
        <p>Cada operación debe confirmar su inventario de las siguientes categorías:</p>
        <ul style="margin:6px 0 14px 18px;padding:0">${listaCategorias}</ul>
        <div style="background:#FEF3C7;border:1px solid #F59E0B;border-radius:8px;padding:12px 14px;margin:16px 0">
          <strong>Plazo máximo:</strong> ${esc(plazo)}, último día del mes.
          Después de esa fecha no se podrá confirmar el inventario de ${esc(mesTexto)}.
        </div>
        <p>Para confirmar, ingrese a Inventario, revise el stock de su operación y use el botón <strong>Confirmar Inventario</strong>.</p>
        <p style="text-align:center;margin:24px 0">
          <a href="${URL_INVENTARIO}" style="background:#1B2A5E;color:#fff;text-decoration:none;padding:12px 26px;border-radius:6px;font-weight:bold;display:inline-block">Ir a Inventario</a>
        </p>
        <p style="font-size:0.8rem;color:#777">Si su operación ya confirmó todas las categorías de este mes, puede ignorar este mensaje.</p>
      </div>
      ${FOOTER}
    </div>`;
}

/**
 * Envía el recordatorio general de confirmación del inventario del mes de `fecha`.
 * @returns {Promise<{ enviados: number, para: string[], copia: string[], motivo?: string, codigo?: string }>}
 *          enviados = cantidad de correos distintos (Para + Copia) a los que se envió.
 */
async function enviarRecordatorioInventario({ fecha = new Date(), copiaUsuario } = {}) {
  const d = await obtenerDestinatariosRecordatorio();
  if (!d.habilitado) return { enviados: 0, para: [], copia: [], codigo: 'DESHABILITADO', motivo: 'Recordatorio deshabilitado en Config_Parametros' };
  if (!d.para.length) return { enviados: 0, para: [], copia: d.copia, codigo: 'SIN_DESTINATARIOS', motivo: 'Sin destinatarios en el Para' };
  const copia = [...d.copia];
  const correoUsuario = String(copiaUsuario || '').trim();
  if (EMAIL_VALIDO.test(correoUsuario) && ![...d.para, ...copia].some((c) => c.toLowerCase() === correoUsuario.toLowerCase())) {
    copia.push(correoUsuario);
  }

  const h = hoyBogota(fecha);
  const mesTexto = nombreMes(h.mesClave);
  const plazo = textoUltimoDia(fecha);
  const categorias = d.categorias.length ? d.categorias : ['ACTIVO FIJO', 'DOTACIÓN', 'HERRAMIENTA', 'EPP', 'TECNOLOGÍA'];

  await transporter.sendMail({
    from: EMAIL_FROM,
    to: d.para.join(','),
    cc: copia.length ? copia.join(',') : undefined,
    subject: `Recordatorio: confirmación de inventario de ${mesTexto}`,
    html: construirHtml({ mesTexto, categorias, plazo }),
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
  console.log(`[recordatorioInventario] Recordatorio de ${mesTexto} enviado a ${d.para.length} (Para) + ${copia.length} (Copia).`);
  return { enviados: d.para.length + copia.length, para: d.para, copia };
}

// Revisa cada 10 minutos; el día de inicio de la ventana, desde las 7:50 AM hora de Bogotá, envía
// una sola vez (Sistema_Tareas_Programadas evita que se repita entre instancias y entre los dos
// servicios de Cloud Run, digital-logyser y nomina-logyser).
function iniciarProgramadorRecordatorioInventario() {
  let ultimoDia = null;
  const revisar = async () => {
    try {
      const ahora = new Date();
      const h = hoyBogota(ahora);
      const hoy = `${h.mesClave}-${String(h.dia).padStart(2, '0')}`;
      if (ultimoDia === hoy) return;
      const [hh, mm] = ahora.toLocaleTimeString('en-GB', { timeZone: 'America/Bogota', hour12: false }).split(':').map(Number);
      if (hh * 60 + mm < 7 * 60 + 50) return;

      const cfg = await obtenerConfigRecordatorioConfirmacion();
      if (!cfg.habilitado || !cfg.diaInicio) return;
      if (h.dia !== Math.min(cfg.diaInicio, h.ultimoDia)) return;

      ultimoDia = hoy;
      if (!(await reclamarTareaDiaria(TAREA, hoy))) return;
      const r = await enviarRecordatorioInventario({ fecha: ahora });
      await terminarTareaDiaria(TAREA, hoy, r.motivo || `enviado a ${r.enviados} correo(s)`);
    } catch (err) {
      console.error('[recordatorioInventario] Error en el recordatorio programado:', err.message);
    }
  };
  revisar();
  setInterval(revisar, 10 * 60 * 1000);
}

module.exports = { enviarRecordatorioInventario, obtenerDestinatariosRecordatorio, iniciarProgramadorRecordatorioInventario };
