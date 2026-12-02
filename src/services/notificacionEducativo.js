const pool = require('./db');
const {
  transporter,
  EMAIL_FROM,
  FOOTER,
  encabezadoLogo,
  LOGO_HEADER_ATTACHMENT,
  COLOR_ENCABEZADO_AZUL,
  correoUsuarioPorId,
} = require('./email');
const { normalizarTexto } = require('./configEducativo');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function escaparHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fechaHoyBogotaISO() {
  const ahora = new Date();
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(ahora);
  const y = partes.find((p) => p.type === 'year')?.value;
  const m = partes.find((p) => p.type === 'month')?.value;
  const d = partes.find((p) => p.type === 'day')?.value;
  return `${y}-${m}-${d}`;
}

function formatearFechaISO(valor) {
  if (!valor) return null;
  if (valor instanceof Date && !Number.isNaN(valor.getTime())) {
    const y = valor.getFullYear();
    const m = String(valor.getMonth() + 1).padStart(2, '0');
    const d = String(valor.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const m = String(valor).trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

function parseJsonSeguro(valor, fallback) {
  if (valor === null || valor === undefined) return fallback;
  if (typeof valor === 'object') return valor;
  try { return JSON.parse(valor); } catch { return fallback; }
}

function normalizarFiltroAlcance(filtro) {
  const f = parseJsonSeguro(filtro, {});
  const limpiarArr = (arr) => Array.isArray(arr)
    ? [...new Set(arr.map((x) => String(x || '').trim()).filter(Boolean))]
    : [];
  return {
    cargos: limpiarArr(f.cargos),
    operaciones: limpiarArr(f.operaciones),
    regionales: limpiarArr(f.regionales),
    gruposNomina: limpiarArr(f.gruposNomina),
  };
}

function dividirEnLotes(lista, tamano) {
  const lotes = [];
  const step = Math.max(1, Number(tamano) || 40);
  for (let i = 0; i < lista.length; i += step) {
    lotes.push(lista.slice(i, i + step));
  }
  return lotes;
}

function esperarMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatearDuracion(curso) {
  const mins = Number(curso.duracion_minutos) || Math.round((Number(curso.duracion_horas) || 1) * 60);
  if (mins < 60) return `${mins} minutos`;
  const h = Math.floor(mins / 60);
  const r = mins % 60;
  if (r === 0) return `${h} ${h === 1 ? 'hora' : 'horas'}`;
  return `${h} h ${r} min`;
}

async function obtenerCursoYValidarPermiso(cursoId, cfg) {
  const [[curso]] = await pool.execute(
    `SELECT c.*,
            (SELECT COUNT(*) FROM Edu_Lecciones l INNER JOIN Edu_Modulos m ON l.modulo_id = m.id WHERE m.curso_id = c.id) AS total_lecciones
       FROM Edu_Cursos c
      WHERE c.id = ?
      LIMIT 1`,
    [Number(cursoId)]
  );
  if (!curso) {
    const err = new Error('Curso no encontrado.');
    err.status = 404;
    throw err;
  }
  if (!cfg.esSuperAdmin && normalizarTexto(curso.area_propietaria) !== normalizarTexto(cfg.areaAsignada)) {
    const err = new Error('No tienes permiso para notificar cursos de otra área.');
    err.status = 403;
    throw err;
  }
  return curso;
}

/**
 * Resuelve los trabajadores activos que aplican al curso y sus correos electrónicos
 * desde Maestro_Segmentación.
 */
async function resolverDestinatariosCurso(curso, alcanceEnvio = 'PENDIENTES') {
  const alcance = alcanceEnvio === 'TODOS_OBJETIVO' ? 'TODOS_OBJETIVO' : 'PENDIENTES';
  const tipo = ['TODOS', 'SEGMENTADO', 'MANUAL'].includes(curso.alcance_tipo) ? curso.alcance_tipo : 'SEGMENTADO';

  // Cédulas que ya completaron/certificaron el curso
  const [compRows] = await pool.execute(
    `SELECT DISTINCT identificacion
       FROM Edu_Inscripciones
      WHERE curso_id = ? AND (estado = 'COMPLETADO' OR certificado_url IS NOT NULL)`,
    [curso.id]
  );
  const completadosSet = new Set(compRows.map((r) => String(r.identificacion)));

  let candidatos = [];

  if (tipo === 'MANUAL') {
    const [manRows] = await pool.execute(
      `SELECT DISTINCT identificacion FROM Edu_Inscripciones WHERE curso_id = ? AND asignacion_manual = 1`,
      [curso.id]
    );
    const ceds = manRows.map((r) => String(r.identificacion)).filter(Boolean);
    if (ceds.length) {
      const [rows] = await pool.query(
        `SELECT v.\`Identificación\` AS identificacion,
                MAX(s.Email) AS email
           FROM \`Maestro_Vinculación\` v
           LEFT JOIN \`Maestro_Segmentación\` s
             ON v.\`Identificación\` = s.\`Identificación\`
          WHERE v.\`Identificación\` IN (${ceds.map(() => '?').join(',')})
            AND v.Estado = 'Activo'
          GROUP BY v.\`Identificación\``,
        ceds
      );
      candidatos = rows;
    }
  } else {
    const [rows] = await pool.query(
      `SELECT v.\`Identificación\` AS identificacion,
              v.Cargo,
              v.\`Operación\` AS operacion,
              v.Regional AS regional,
              COALESCE(c.\`Grupo Nomina\`, '') AS grupoNomina,
              s.Email AS email
         FROM \`Maestro_Vinculación\` v
         LEFT JOIN Config_Cargo_Laboral c
           ON LOWER(TRIM(v.Cargo)) COLLATE utf8mb4_unicode_ci = LOWER(TRIM(c.Cargo)) COLLATE utf8mb4_unicode_ci
         LEFT JOIN \`Maestro_Segmentación\` s
           ON v.\`Identificación\` = s.\`Identificación\`
        WHERE v.Estado = 'Activo'
        ORDER BY v.\`Fecha de Ingreso\` DESC`
    );

    const filtro = normalizarFiltroAlcance(curso.alcance_filtro);
    const enLista = (arr, val) => arr.some((x) => normalizarTexto(x) === normalizarTexto(val));
    const unicos = new Map();

    for (const r of rows) {
      const id = String(r.identificacion);
      if (unicos.has(id)) continue;
      if (tipo === 'SEGMENTADO') {
        if (filtro.cargos.length && !enLista(filtro.cargos, r.Cargo)) continue;
        if (filtro.operaciones.length && !enLista(filtro.operaciones, r.operacion)) continue;
        if (filtro.regionales.length && !enLista(filtro.regionales, r.regional)) continue;
        if (filtro.gruposNomina.length && !enLista(filtro.gruposNomina, r.grupoNomina)) continue;
      }
      unicos.set(id, { identificacion: id, email: r.email });
    }
    candidatos = [...unicos.values()];
  }

  let yaCompletaron = 0;
  const correosSet = new Set();
  let sinCorreo = 0;
  let totalObjetivo = 0;

  for (const c of candidatos) {
    const id = String(c.identificacion);
    const yaComp = completadosSet.has(id);
    if (yaComp) yaCompletaron++;
    if (alcance === 'PENDIENTES' && yaComp) continue;

    totalObjetivo++;
    const mail = String(c.email || '').trim().toLowerCase();
    if (mail && EMAIL_REGEX.test(mail)) {
      correosSet.add(mail);
    } else {
      sinCorreo++;
    }
  }

  return {
    alcanceEnvio: alcance,
    totalAudienciaCompleta: candidatos.length,
    yaCompletaron,
    totalObjetivo,
    correosUnicos: [...correosSet],
    totalConCorreo: correosSet.size,
    totalSinCorreo: sinCorreo,
  };
}

async function obtenerEstadoCupoYEnfriamiento(cursoId, cfg) {
  const hoyISO = fechaHoyBogotaISO();
  const [[usoHoy]] = await pool.query(
    `SELECT COALESCE(SUM(CASE WHEN estado = 'ENVIANDO' THEN total_con_correo ELSE destinatarios_enviados END), 0) AS usados
       FROM Edu_Notificaciones_Log
      WHERE DATE(CONVERT_TZ(fecha_inicio, '+00:00', '-05:00')) = ?
         OR (CONVERT_TZ(fecha_inicio, '+00:00', '-05:00') IS NULL AND DATE(fecha_inicio) = ?)`,
    [hoyISO, hoyISO]
  ).catch(async () => {
    const [[fb]] = await pool.query(
      `SELECT COALESCE(SUM(CASE WHEN estado = 'ENVIANDO' THEN total_con_correo ELSE destinatarios_enviados END), 0) AS usados
         FROM Edu_Notificaciones_Log
        WHERE DATE(fecha_inicio) = CURDATE()`
    );
    return [[fb]];
  });

  const [historial] = await pool.execute(
    `SELECT id, enviado_por, alcance_envio, nota_adicional, total_objetivo, total_con_correo, total_sin_correo,
            tamano_lote, total_lotes, lotes_enviados, lotes_fallidos, destinatarios_enviados, estado, detalle_error,
            DATE_FORMAT(fecha_inicio, '%Y-%m-%d %H:%i') AS fecha_inicio,
            DATE_FORMAT(fecha_fin, '%Y-%m-%d %H:%i') AS fecha_fin,
            TIMESTAMPDIFF(MINUTE, fecha_inicio, NOW()) AS minutos_desde_inicio
       FROM Edu_Notificaciones_Log
      WHERE curso_id = ?
      ORDER BY id DESC
      LIMIT 8`,
    [Number(cursoId)]
  );

  const ultimo = historial[0] || null;
  const enviandoActualmente = !!(ultimo && ultimo.estado === 'ENVIANDO' && (Number(ultimo.minutos_desde_inicio) || 0) < 60);
  const horasEnfriamiento = cfg.horasEnfriamientoReenvio ?? 24;
  let enEnfriamiento = false;
  let horasRestantesEnfriamiento = 0;

  if (ultimo && ultimo.estado !== 'ERROR' && horasEnfriamiento > 0) {
    const minsTranscurridos = Math.max(0, Number(ultimo.minutos_desde_inicio) || 0);
    const minsRequeridos = horasEnfriamiento * 60;
    if (minsTranscurridos < minsRequeridos) {
      enEnfriamiento = true;
      horasRestantesEnfriamiento = Math.ceil((minsRequeridos - minsTranscurridos) / 60);
    }
  }

  const usadosHoy = Number(usoHoy?.usados) || 0;
  const limiteDiario = cfg.limiteDiarioDestinatarios || 2000;
  const cupoDisponible = Math.max(0, limiteDiario - usadosHoy);

  return {
    usadosHoy,
    limiteDiario,
    cupoDisponible,
    horasEnfriamiento,
    enEnfriamiento,
    horasRestantesEnfriamiento,
    enviandoActualmente,
    ultimoEnvio: ultimo,
    historial,
  };
}

/**
 * Vista previa antes de confirmar el envío masivo por correo BCC.
 */
async function previsualizarNotificacionCurso(cursoId, cfg, alcanceEnvio = 'PENDIENTES') {
  const curso = await obtenerCursoYValidarPermiso(cursoId, cfg);
  const [dest, estadoCupo] = await Promise.all([
    resolverDestinatariosCurso(curso, alcanceEnvio),
    obtenerEstadoCupoYEnfriamiento(curso.id, cfg),
  ]);

  const tamanoLote = cfg.tamanoLoteBcc || 40;
  const pausaSegundos = cfg.pausaEntreLotesSeg || 5;
  const totalLotes = dest.totalConCorreo > 0 ? Math.ceil(dest.totalConCorreo / tamanoLote) : 0;
  const duracionEstimadaSeg = totalLotes > 1 ? (totalLotes - 1) * pausaSegundos + totalLotes * 2 : (totalLotes === 1 ? 3 : 0);

  const fechaProg = formatearFechaISO(curso.fecha_programacion);
  const fechaProgramacionFutura = !!(fechaProg && fechaProg > fechaHoyBogotaISO());

  let motivoBloqueo = null;
  if (!cfg.notificacionesHabilitadas) {
    motivoBloqueo = 'Las notificaciones por correo están desactivadas en Config_Parametros (Habilitar notificaciones de correo en Logyser Educativo = NO).';
  } else if (curso.estado !== 'PUBLICADO') {
    motivoBloqueo = `El curso está en estado "${curso.estado}". Solo se pueden notificar cursos PUBLICADOS.`;
  } else if (estadoCupo.enviandoActualmente) {
    motivoBloqueo = 'Ya hay un envío en curso para esta capacitación. Espera unos minutos a que finalice.';
  } else if (estadoCupo.enEnfriamiento) {
    motivoBloqueo = `Ya se envió una notificación para este curso recientemente. Podrás volver a enviar en aproximadamente ${estadoCupo.horasRestantesEnfriamiento} hora(s).`;
  } else if (dest.totalConCorreo === 0) {
    motivoBloqueo = dest.alcanceEnvio === 'PENDIENTES' && dest.yaCompletaron > 0
      ? 'Todos los colaboradores del público objetivo ya completaron este curso (o no tienen correo registrado).'
      : 'No hay colaboradores activos con correo electrónico válido para este curso.';
  } else if (dest.totalConCorreo > estadoCupo.cupoDisponible) {
    motivoBloqueo = `Este envío requiere ${dest.totalConCorreo} destinatarios, pero el cupo diario disponible hoy es de ${estadoCupo.cupoDisponible} (límite diario: ${estadoCupo.limiteDiario}).`;
  }

  return {
    curso: {
      id: curso.id,
      codigo: curso.codigo,
      titulo: curso.titulo,
      categoria: curso.categoria,
      area_propietaria: curso.area_propietaria,
      estado: curso.estado,
      obligatorio: !!curso.obligatorio,
      fecha_programacion: fechaProg,
      duracion_texto: formatearDuracion(curso),
    },
    habilitado: cfg.notificacionesHabilitadas,
    puedeEnviar: !motivoBloqueo,
    motivoBloqueo,
    alcanceEnvio: dest.alcanceEnvio,
    totalAudienciaCompleta: dest.totalAudienciaCompleta,
    yaCompletaron: dest.yaCompletaron,
    totalObjetivo: dest.totalObjetivo,
    totalConCorreo: dest.totalConCorreo,
    totalSinCorreo: dest.totalSinCorreo,
    tamanoLote,
    totalLotes,
    pausaSegundos,
    duracionEstimadaSeg,
    usadosHoy: estadoCupo.usadosHoy,
    limiteDiario: estadoCupo.limiteDiario,
    cupoDisponible: estadoCupo.cupoDisponible,
    horasEnfriamiento: estadoCupo.horasEnfriamiento,
    enEnfriamiento: estadoCupo.enEnfriamiento,
    horasRestantesEnfriamiento: estadoCupo.horasRestantesEnfriamiento,
    enviandoActualmente: estadoCupo.enviandoActualmente,
    fechaProgramacionFutura,
    urlPortalEmpleado: cfg.urlPortalEmpleado || 'https://digital.logyser.com/empleado',
    historial: estadoCupo.historial,
  };
}

/**
 * Construye el HTML corporativo del correo de invitación al curso para trabajadores.
 */
function construirHtmlCorreoCurso({ curso, urlPortal, notaAdicional }) {
  const tituloEsc = escaparHtml(curso.titulo);
  const categoriaEsc = escaparHtml(curso.categoria || 'Capacitación');
  const areaEsc = escaparHtml(curso.area_propietaria || 'Talento Humano');
  const duracionEsc = escaparHtml(formatearDuracion(curso));
  const urlEsc = escaparHtml(urlPortal || 'https://digital.logyser.com/empleado');
  const fechaProg = formatearFechaISO(curso.fecha_programacion);
  const notaEsc = notaAdicional ? escaparHtml(String(notaAdicional).trim()).replace(/\n/g, '<br>') : '';

  const badgeHtml = curso.obligatorio
    ? `<div style="display:inline-block;background:#fef2f2;border:1px solid #fecaca;border-radius:6px;padding:5px 14px;margin-bottom:14px">
         <span style="color:#b91c1c;font-weight:bold;font-size:.82rem">&#9679; FORMACIÓN OBLIGATORIA ASIGNADA</span>
       </div>`
    : `<div style="display:inline-block;background:#eff6ff;border:1px solid #bfdbfe;border-radius:6px;padding:5px 14px;margin-bottom:14px">
         <span style="color:#1B2A5E;font-weight:bold;font-size:.82rem">&#9679; NUEVA CAPACITACIÓN DISPONIBLE</span>
       </div>`;

  const notaBloque = notaEsc
    ? `<div style="background:#fffbeb;border-left:4px solid #f59e0b;border-radius:6px;padding:12px 14px;margin:16px 0;font-size:.9rem;color:#78350f;line-height:1.5">
         <strong>Mensaje del responsable:</strong><br>${notaEsc}
       </div>`
    : '';

  return `
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:620px;margin:0 auto;background:#ffffff">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="padding:26px 24px;background:#ffffff;border:1px solid #e5e7eb">
        ${badgeHtml}
        <h2 style="color:#1B2A5E;margin:0 0 8px;font-size:1.25rem;line-height:1.3">${tituloEsc}</h2>
        <p style="color:#4b5563;margin:0 0 18px;font-size:.94rem;line-height:1.55">
          Hola, tienes disponible una nueva formación en <strong>Logyser Educativo</strong>. Puedes realizarla desde tu celular o computador ingresando al Portal del Empleado.
        </p>

        <table role="presentation" style="width:100%;border-collapse:collapse;margin-bottom:18px;font-size:.9rem;border:1px solid #e5e7eb">
          <tr style="background:#f8f9fb">
            <td style="padding:9px 12px;color:#6b7280;width:38%">Tipo / Categoría</td>
            <td style="padding:9px 12px;font-weight:bold;color:#111827">${categoriaEsc}</td>
          </tr>
          <tr>
            <td style="padding:9px 12px;color:#6b7280">Área responsable</td>
            <td style="padding:9px 12px;color:#111827">${areaEsc}</td>
          </tr>
          <tr style="background:#f8f9fb">
            <td style="padding:9px 12px;color:#6b7280">Duración estimada</td>
            <td style="padding:9px 12px;color:#111827">${duracionEsc}</td>
          </tr>
          ${fechaProg ? `
          <tr>
            <td style="padding:9px 12px;color:#6b7280">Disponible desde</td>
            <td style="padding:9px 12px;font-weight:bold;color:#1B2A5E">${escaparHtml(fechaProg)}</td>
          </tr>` : ''}
          ${curso.emite_certificado ? `
          <tr style="background:#f8f9fb">
            <td style="padding:9px 12px;color:#6b7280">Certificado</td>
            <td style="padding:9px 12px;color:#15803d;font-weight:bold">Certificado oficial PDF al aprobar</td>
          </tr>` : ''}
        </table>

        ${notaBloque}

        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px 16px;margin:16px 0 22px;font-size:.88rem;color:#334155;line-height:1.6">
          <strong style="color:#1B2A5E;display:block;margin-bottom:4px">¿Cómo ingresar a tu capacitación?</strong>
          1. Haz clic en el botón de abajo o entra a <strong>${urlEsc.replace(/^https?:\/\//, '')}</strong><br>
          2. Escribe tu <strong>número de identificación (cédula)</strong><br>
          3. Abre la pestaña <strong>Capacitaciones</strong> e inicia tu curso
        </div>

        <div style="text-align:center;margin:20px 0 8px">
          <a href="${urlEsc}" target="_blank" rel="noopener" style="background:#1B2A5E;color:#ffffff;text-decoration:none;padding:13px 30px;border-radius:8px;font-weight:bold;font-size:14px;display:inline-block">
            Ingresar al Portal del Empleado
          </a>
        </div>
        <p style="text-align:center;font-size:.78rem;color:#9ca3af;margin:10px 0 0">
          Si el botón no funciona, copia y pega este enlace en tu navegador:<br>
          <a href="${urlEsc}" style="color:#1B2A5E">${urlEsc}</a>
        </p>
      </div>
      ${FOOTER}
    </div>`;
}

/**
 * Correo único de confirmación/copia para el usuario administrador que disparó el envío masivo.
 */
function construirHtmlResumenEjecutor({ curso, estadoFinal, totalObjetivo, enviados, sinCorreo, totalLotes, lotesEnviados, lotesFallidos, notaAdicional, errores }) {
  const ok = estadoFinal === 'COMPLETADO';
  const badgeColor = ok ? '#15803d' : (estadoFinal === 'PARCIAL' ? '#b45309' : '#b91c1c');
  const badgeBg = ok ? '#eafaf1' : (estadoFinal === 'PARCIAL' ? '#fffbeb' : '#fef2f2');
  return `
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;background:#ffffff">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="padding:24px;background:#ffffff;border:1px solid #e5e7eb">
        <div style="display:inline-block;background:${badgeBg};border-radius:6px;padding:5px 14px;margin-bottom:14px">
          <span style="color:${badgeColor};font-weight:bold;font-size:.82rem">&#9679; RESUMEN DE NOTIFICACIÓN — ${escaparHtml(estadoFinal)}</span>
        </div>
        <h2 style="color:#1B2A5E;margin:0 0 8px;font-size:1.18rem">${escaparHtml(curso.titulo)}</h2>
        <p style="color:#4b5563;margin:0 0 16px;font-size:.9rem;line-height:1.5">
          Constancia del envío de aviso por correo realizado desde <strong>Logyser Educativo</strong> (lotes en copia oculta).
        </p>
        <table role="presentation" style="width:100%;border-collapse:collapse;margin-bottom:16px;font-size:.88rem;border:1px solid #e5e7eb">
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#6b7280;width:48%">Colaboradores objetivo</td><td style="padding:8px 12px;font-weight:bold">${totalObjetivo}</td></tr>
          <tr><td style="padding:8px 12px;color:#6b7280">Correos notificados exitosamente</td><td style="padding:8px 12px;font-weight:bold;color:#15803d">${enviados}</td></tr>
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#6b7280">Sin correo registrado en base</td><td style="padding:8px 12px">${sinCorreo}</td></tr>
          <tr><td style="padding:8px 12px;color:#6b7280">Lotes BCC enviados</td><td style="padding:8px 12px">${lotesEnviados} de ${totalLotes}${lotesFallidos ? ` (${lotesFallidos} con error)` : ''}</td></tr>
        </table>
        ${notaAdicional ? `<div style="background:#f8fafc;border-left:3px solid #1B2A5E;padding:10px 12px;font-size:.85rem;color:#334155;margin-bottom:14px"><strong>Nota enviada:</strong> ${escaparHtml(notaAdicional)}</div>` : ''}
        ${errores && errores.length ? `<div style="background:#fef2f2;border:1px solid #fecaca;border-radius:6px;padding:10px 12px;font-size:.82rem;color:#991b1b"><strong>Detalle de errores:</strong><br>${errores.map(escaparHtml).join('<br>')}</div>` : ''}
      </div>
      ${FOOTER}
    </div>`;
}

async function procesarLotesEnSegundoPlano({ logId, curso, lotes, totalObjetivo, totalSinCorreo, notaAdicional, pausaSegundos, urlPortal, emailEjecutor }) {
  const asunto = `${curso.obligatorio ? '[Obligatorio] ' : ''}Capacitación asignada: ${curso.titulo}`;
  const htmlCorreo = construirHtmlCorreoCurso({ curso, urlPortal, notaAdicional });

  let lotesEnviados = 0;
  let lotesFallidos = 0;
  let destinatariosEnviados = 0;
  const errores = [];

  for (let i = 0; i < lotes.length; i++) {
    const lote = lotes[i];
    try {
      await transporter.sendMail({
        from: `"LOG&SER Educativo" <${EMAIL_FROM}>`,
        to: EMAIL_FROM,
        bcc: lote,
        subject: asunto,
        html: htmlCorreo,
        attachments: [LOGO_HEADER_ATTACHMENT],
      });
      lotesEnviados++;
      destinatariosEnviados += lote.length;
    } catch (err) {
      lotesFallidos++;
      const msg = `Lote ${i + 1}/${lotes.length} (${lote.length} correos): ${err.message}`;
      errores.push(msg);
      console.error(`[notificacionEducativo] ${msg}`);
    }

    await pool.execute(
      `UPDATE Edu_Notificaciones_Log
          SET lotes_enviados = ?, lotes_fallidos = ?, destinatarios_enviados = ?, detalle_error = ?
        WHERE id = ?`,
      [lotesEnviados, lotesFallidos, destinatariosEnviados, errores.length ? errores.join(' | ').slice(0, 2000) : null, logId]
    ).catch((e) => console.error('[notificacionEducativo] Error actualizando progreso:', e.message));

    if (i < lotes.length - 1 && pausaSegundos > 0) {
      await esperarMs(pausaSegundos * 1000);
    }
  }

  const estadoFinal = lotesFallidos === 0
    ? 'COMPLETADO'
    : (lotesEnviados > 0 ? 'PARCIAL' : 'ERROR');

  await pool.execute(
    `UPDATE Edu_Notificaciones_Log
        SET estado = ?, lotes_enviados = ?, lotes_fallidos = ?, destinatarios_enviados = ?,
            detalle_error = ?, fecha_fin = NOW()
      WHERE id = ?`,
    [estadoFinal, lotesEnviados, lotesFallidos, destinatariosEnviados, errores.length ? errores.join(' | ').slice(0, 2000) : null, logId]
  ).catch((e) => console.error('[notificacionEducativo] Error cerrando log:', e.message));

  // Enviar 1 único correo constancia/copia al usuario que ejecutó el envío
  if (emailEjecutor && EMAIL_REGEX.test(emailEjecutor)) {
    try {
      await transporter.sendMail({
        from: `"LOG&SER Educativo" <${EMAIL_FROM}>`,
        to: emailEjecutor,
        subject: `Constancia de notificación — ${curso.titulo} (${destinatariosEnviados} enviados)`,
        html: construirHtmlResumenEjecutor({
          curso,
          estadoFinal,
          totalObjetivo,
          enviados: destinatariosEnviados,
          sinCorreo: totalSinCorreo,
          totalLotes: lotes.length,
          lotesEnviados,
          lotesFallidos,
          notaAdicional,
          errores,
        }),
        attachments: [LOGO_HEADER_ATTACHMENT],
      });
    } catch (err) {
      console.error('[notificacionEducativo] Error enviando constancia al ejecutor:', err.message);
    }
  }
}

/**
 * Inicia el envío masivo en lotes BCC en segundo plano para un curso publicado.
 */
async function enviarNotificacionCurso({ cursoId, alcanceEnvio = 'PENDIENTES', notaAdicional = '', usuario, cfg }) {
  const preview = await previsualizarNotificacionCurso(cursoId, cfg, alcanceEnvio);
  if (!preview.puedeEnviar) {
    const err = new Error(preview.motivoBloqueo || 'No es posible enviar notificaciones para este curso en este momento.');
    err.status = 400;
    throw err;
  }

  const curso = await obtenerCursoYValidarPermiso(cursoId, cfg);
  const dest = await resolverDestinatariosCurso(curso, alcanceEnvio);
  const lotes = dividirEnLotes(dest.correosUnicos, preview.tamanoLote);
  const notaLimpia = String(notaAdicional || '').trim().slice(0, 500) || null;
  const emailEjecutor = await correoUsuarioPorId(usuario.usuarioId).catch(() => null);

  const [ins] = await pool.execute(
    `INSERT INTO Edu_Notificaciones_Log
      (curso_id, enviado_por, enviado_por_email, alcance_envio, nota_adicional,
       total_objetivo, total_con_correo, total_sin_correo, tamano_lote, total_lotes, estado)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ENVIANDO')`,
    [
      curso.id,
      usuario.usuarioId,
      emailEjecutor || null,
      dest.alcanceEnvio,
      notaLimpia,
      dest.totalObjetivo,
      dest.totalConCorreo,
      dest.totalSinCorreo,
      preview.tamanoLote,
      lotes.length,
    ]
  );

  const logId = ins.insertId;

  // Ejecutar envío de lotes en segundo plano sin bloquear la respuesta HTTP
  setImmediate(() => {
    procesarLotesEnSegundoPlano({
      logId,
      curso,
      lotes,
      totalObjetivo: dest.totalObjetivo,
      totalSinCorreo: dest.totalSinCorreo,
      notaAdicional: notaLimpia,
      pausaSegundos: preview.pausaSegundos,
      urlPortal: preview.urlPortalEmpleado,
      emailEjecutor,
    }).catch((err) => {
      console.error('[notificacionEducativo] Error inesperado en proceso en segundo plano:', err);
    });
  });

  return {
    ok: true,
    logId,
    estado: 'ENVIANDO',
    totalObjetivo: dest.totalObjetivo,
    totalConCorreo: dest.totalConCorreo,
    totalSinCorreo: dest.totalSinCorreo,
    tamanoLote: preview.tamanoLote,
    totalLotes: lotes.length,
    duracionEstimadaSeg: preview.duracionEstimadaSeg,
    emailEjecutor: emailEjecutor || null,
  };
}

module.exports = {
  dividirEnLotes,
  construirHtmlCorreoCurso,
  resolverDestinatariosCurso,
  previsualizarNotificacionCurso,
  enviarNotificacionCurso,
};
