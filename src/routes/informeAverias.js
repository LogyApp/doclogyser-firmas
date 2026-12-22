// Contabilidad › Informe de averías (/informe-averias). Quién ve la pestaña: Maestro_Menu contabilidad /
// Informe_Averias (mismos roles de Reportes de Nómina). Los informes son abiertos: todos los que tienen la
// pestaña ven los de todas las operaciones; los borradores solo los ve quien los creó.
// Fase 1: formulario (borrador, productos, fotos, firma), PDF OP-R-006, documento general AVERIA y aviso.
// Servicio: src/services/informeAverias.js. Pestaña: public/js/contabilidad-averias.js.
const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const pool = require('../services/db');
const { subirFirma, subirEvidenciaInformeAverias, subirFacturaInformeAverias, descargarFirmaBase64PorUrl } = require('../services/storage');
const { notificarDescuentoAveria } = require('../services/email');
const { claveFirmaUsuario, urlFirmaRegistrada } = require('../services/firmaUsuario');
const ave = require('../services/informeAverias');
const auditoria = require('../services/auditoria');

const router = express.Router();
const { requerirSesion } = require('../middleware/sesion');
router.use(requerirSesion());

const FORM_HTML = path.join(__dirname, '../views/informeaverias/form.html');
const MAX_PRODUCTOS = 50;
// Archivos (evidencias y factura): fotos o PDF. El tamaño máximo sale de Config_Parametros (tope duro 50 MB).
const subida = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024, files: 1 } });
const TIPOS_ARCHIVO = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };

// Recibe un archivo (campo 'archivo') y responde 400 si no llega, es muy grande o no es foto/PDF
function recibirArchivo(req, res, maxMB) {
  return new Promise((resolve) => {
    subida.single('archivo')(req, res, (err) => {
      if (err) { res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? `El archivo supera ${maxMB} MB.` : 'No se pudo recibir el archivo.' }); return resolve(null); }
      const f = req.file;
      if (!f || !f.buffer || !f.buffer.length) { res.status(400).json({ error: 'No llegó el archivo.' }); return resolve(null); }
      if (!TIPOS_ARCHIVO[f.mimetype]) { res.status(400).json({ error: 'Solo se aceptan fotos (JPG, PNG, WEBP) o PDF.' }); return resolve(null); }
      if (f.size > maxMB * 1024 * 1024) { res.status(400).json({ error: `El archivo supera ${maxMB} MB.` }); return resolve(null); }
      resolve(f);
    });
  });
}

function nombreArchivo(original) {
  // multer entrega el nombre en latin1: se pasa a UTF-8 para conservar tildes y eñes
  let n = String(original || '');
  try { n = Buffer.from(n, 'latin1').toString('utf8'); } catch (_) { /* se deja como llegó */ }
  return n.normalize('NFC').replace(/[\\/:*?"<>|]+/g, '_').trim().slice(0, 200) || 'archivo';
}
const CAMPOS_TEXTO = ['descripcion', 'analisis_causas', 'plan_accion', 'comentarios_fotos'];

function ahoraBogota() {
  const p = {};
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date()).forEach((x) => { p[x.type] = x.value; });
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

async function obtenerAveria(id) {
  const [[av]] = await pool.execute('SELECT * FROM Dynamic_Averias WHERE id_averia = ? LIMIT 1', [id]);
  return av || null;
}

async function productosDe(id) {
  const [rows] = await pool.execute('SELECT id, producto, cantidad, valor_unitario, total FROM Dynamic_Averias_Productos WHERE id_averia = ? ORDER BY id', [id]);
  return rows.map(r => ({ id: r.id, producto: r.producto, cantidad: Number(r.cantidad), valorUnitario: Number(r.valor_unitario), total: Number(r.total) }));
}

async function trabajadoresDe(id) {
  const [rows] = await pool.execute('SELECT * FROM Dynamic_Averias_Trabajadores WHERE id_averia = ? ORDER BY id', [id]);
  return rows;
}

async function evidenciasDe(id) {
  const [rows] = await pool.execute('SELECT id, url, tipo, nombre FROM Dynamic_Averias_Evidencias WHERE id_averia = ? ORDER BY id', [id]);
  return rows.map(r => ({ idEvidencia: r.id, url: r.url, esPdf: ave.esPdf(r), nombre: r.nombre || '' }));
}

function htmlError(msg) {
  return `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><title>Informe de averías</title><link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet"></head>
<body style="font-family:'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif;background:#f0f0f0;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0">
<div style="background:#fff;padding:32px;border-radius:8px;box-shadow:0 2px 8px rgba(0,0,0,.1);max-width:420px;text-align:center">
<h2 style="color:#1a1a2e;margin-top:0">Informe de averías</h2><p style="color:#666">${String(msg).replace(/</g, '&lt;')}</p></div></body></html>`;
}

// Borrador propio y editable, o un error para responder
async function borradorPropio(id, a) {
  const av = await obtenerAveria(id);
  if (!av || av.usuario !== a.usuarioId) return { error: [404, 'No se encontró el borrador.'] };
  if (av.estado !== 'Borrador') return { error: [409, 'Este informe ya fue enviado y no se puede editar.'] };
  return { av };
}

// ── Formulario (iframe de la pestaña; ?id= continúa un borrador) ─────────────
router.get('/form', async (req, res) => {
  try {
    const a = await ave.accesoAverias(req.query.usuario);
    if (!a) return res.status(403).send(htmlError('Usuario no autorizado para registrar informes de averías'));
    if (!a.operaciones.length) return res.status(403).send(htmlError('No tiene operaciones asignadas para registrar informes de averías.'));

    let borrador = null;
    if (req.query.id) {
      const { av, error } = await borradorPropio(req.query.id, a);
      if (error) return res.status(error[0]).send(htmlError(error[1]));
      borrador = {
        id: av.id_averia, operacion: av.operacion || '', coordinador: av.coordinador || '',
        fechaHoraEvento: ave.fechaHoraIso(av.fecha_hora_evento), lugarEvento: av.lugar_evento || '',
        productos: await productosDe(av.id_averia), evidencias: await evidenciasDe(av.id_averia),
        trabajadores: (await trabajadoresDe(av.id_averia)).map(t => ({
          identificacion: String(t.identificacion), nombre: t.nombre || '', cargo: t.cargo || '',
          valor: t.valor_descuento == null ? '' : Number(t.valor_descuento), cuotas: t.cuotas || '', disciplinario: !!t.aplica_disciplinario,
        })),
        factura: av.url_factura ? { url: av.url_factura, nombre: av.nombre_factura || 'Factura' } : null,
        ...Object.fromEntries(CAMPOS_TEXTO.map(c => [c, av[c] || ''])),
      };
    }

    const config = JSON.stringify({
      usuario: a.usuarioId,
      usuarioNombre: a.usuarioNombre,
      cargo: a.cargo,
      ahora: ahoraBogota().slice(0, 16).replace(' ', 'T'),
      operaciones: a.operaciones,
      maxFotos: a.maxFotos,
      maxMB: a.maxMB,
      maxProductos: MAX_PRODUCTOS,
      maxCuotas: a.maxCuotas,
      borrador,
    }).replace(/<\/script>/gi, '<\\/script>');
    res.send(fs.readFileSync(FORM_HTML, 'utf8').replace('__CONFIG__', config));
  } catch (err) {
    console.error('[informeAverias] GET /form:', err);
    res.status(500).send(htmlError('Error interno del servidor'));
  }
});

// Coordinador sugerido para la operación escogida
router.get('/api/coordinador', async (req, res) => {
  try {
    const a = await ave.accesoAverias(req.query.usuario);
    if (!a) return res.status(403).json({ error: 'No autorizado' });
    const op = ave.operacionPermitida(a, req.query.operacion);
    res.json(await ave.resolverCoordinador(a, op ? op.operacion : ''));
  } catch (err) {
    console.error('[informeAverias] GET /api/coordinador:', err);
    res.status(500).json({ error: 'No se pudo buscar el coordinador' });
  }
});

// Trabajadores activos de la operación escogida (para relacionarlos como implicados)
router.get('/api/trabajadores', async (req, res) => {
  try {
    const a = await ave.accesoAverias(req.query.usuario);
    if (!a) return res.status(403).json({ error: 'No autorizado' });
    const op = ave.operacionPermitida(a, req.query.operacion);
    if (!op) return res.json({ trabajadores: [] });
    res.json({ trabajadores: await ave.trabajadoresOperacion(op.operacion) });
  } catch (err) {
    console.error('[informeAverias] GET /api/trabajadores:', err);
    res.status(500).json({ error: 'No se pudieron cargar los trabajadores' });
  }
});

// Firma registrada de quien registra (vista previa)
router.get('/api/firma', async (req, res) => {
  try {
    const a = await ave.accesoAverias(req.query.usuario);
    if (!a) return res.status(403).json({ error: 'No autorizado' });
    const url = await urlFirmaRegistrada(a.usuarioId);
    const base64 = url ? await descargarFirmaBase64PorUrl(url).catch(() => null) : null;
    res.json({ tieneFirma: !!base64, firmaBase64: base64 });
  } catch (err) {
    console.error('[informeAverias] GET /api/firma:', err);
    res.status(500).json({ error: 'No se pudo leer la firma' });
  }
});

// ── Guardar como borrador (crea o actualiza) ─────────────────────────────────
router.post('/api/averia', async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const a = await ave.accesoAverias(req.query.usuario);
    if (!a) return res.status(403).json({ error: 'No autorizado' });
    const b = req.body || {};
    let id = b.id ? String(b.id) : null;
    if (id) {
      const { error } = await borradorPropio(id, a);
      if (error) return res.status(error[0]).json({ error: error[1] });
    }

    const op = b.operacion ? ave.operacionPermitida(a, b.operacion) : null;
    if (b.operacion && !op) return res.status(400).json({ error: 'No tiene acceso a esa operación.' });
    const fechaEvento = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(b.fecha_hora_evento || '')) ? `${b.fecha_hora_evento.replace('T', ' ')}:00` : null;
    const productos = (Array.isArray(b.productos) ? b.productos : []).slice(0, MAX_PRODUCTOS)
      .map(p => ({ producto: String(p.producto || '').trim().slice(0, 255), cantidad: Number(p.cantidad), valor: Number(p.valorUnitario) }))
      .filter(p => p.producto || p.cantidad || p.valor);
    if (productos.some(p => !p.producto || !(p.cantidad > 0) || !(p.valor >= 0) || p.cantidad > 1e9 || p.valor > 1e13)) {
      return res.status(400).json({ error: 'Cada producto debe tener nombre, cantidad mayor que 0 y valor unitario.' });
    }
    const textos = CAMPOS_TEXTO.map(c => String(b[c] || '').trim().slice(0, 8000) || null);

    // Trabajadores implicados: solo activos de la operación; valor y cuotas van juntos (o ninguno)
    const entrada = Array.isArray(b.trabajadores) ? b.trabajadores : [];
    let trabajadores = [];
    if (entrada.length) {
      if (!op) return res.status(400).json({ error: 'Escoja la operación antes de relacionar trabajadores.' });
      const activos = new Map((await ave.trabajadoresOperacion(op.operacion)).map(t => [t.identificacion, t]));
      const vistos = new Set();
      for (const t of entrada) {
        const id = String(t.identificacion || '').trim();
        if (!id || vistos.has(id)) continue;
        vistos.add(id);
        const act = activos.get(id);
        if (!act) return res.status(400).json({ error: `El trabajador ${id} no está activo en ${op.operacion}.` });
        const valor = t.valor === '' || t.valor == null ? null : Number(t.valor);
        const cuotas = t.cuotas === '' || t.cuotas == null ? null : Number(t.cuotas);
        if (valor != null && !(valor > 0 && valor <= 1e12)) return res.status(400).json({ error: `Revise el valor a descontar de ${act.nombre}.` });
        if (cuotas != null && !(Number.isInteger(cuotas) && cuotas >= 1 && cuotas <= a.maxCuotas)) return res.status(400).json({ error: `Las cuotas de ${act.nombre} deben ser de 1 a ${a.maxCuotas}.` });
        if ((valor == null) !== (cuotas == null)) return res.status(400).json({ error: `Para ${act.nombre} indique el valor y las cuotas, o deje los dos vacíos.` });
        trabajadores.push({ identificacion: id, nombre: act.nombre, cargo: act.cargo, valor, cuotas, disciplinario: t.disciplinario === true || t.disciplinario === 1 || t.disciplinario === '1' });
      }
    }
    const recuperado = trabajadores.reduce((s2, t) => s2 + (t.valor || 0), 0);
    const costo = productos.reduce((s, p) => s + Math.round(p.cantidad * p.valor * 100) / 100, 0);

    await conn.beginTransaction();
    const valores = [op ? op.operacion : null, op ? op.regional : null, String(b.coordinador || '').trim().slice(0, 200) || null,
      fechaEvento, String(b.lugar_evento || '').trim().slice(0, 255) || null, costo, recuperado, ...textos, a.usuarioNombre, a.cargo || null];
    if (id) {
      await conn.execute(
        `UPDATE Dynamic_Averias SET operacion = ?, regional = ?, coordinador = ?, fecha_hora_evento = ?, lugar_evento = ?, costo_total = ?,
           valor_recuperado = ?, descripcion = ?, analisis_causas = ?, plan_accion = ?, comentarios_fotos = ?, nombre_registra = ?, cargo_registra = ?
         WHERE id_averia = ? AND estado = 'Borrador'`,
        [...valores, id]
      );
      await conn.execute('DELETE FROM Dynamic_Averias_Productos WHERE id_averia = ?', [id]);
      await conn.execute('DELETE FROM Dynamic_Averias_Trabajadores WHERE id_averia = ?', [id]);
    } else {
      id = uuidv4();
      await conn.execute(
        `INSERT INTO Dynamic_Averias (operacion, regional, coordinador, fecha_hora_evento, lugar_evento, costo_total, valor_recuperado,
           descripcion, analisis_causas, plan_accion, comentarios_fotos, nombre_registra, cargo_registra, id_averia, usuario, estado)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Borrador')`,
        [...valores, id, a.usuarioId]
      );
    }
    for (const p of productos) {
      await conn.execute('INSERT INTO Dynamic_Averias_Productos (id_averia, producto, cantidad, valor_unitario) VALUES (?, ?, ?, ?)', [id, p.producto, p.cantidad, p.valor]);
    }
    for (const t of trabajadores) {
      await conn.execute(
        'INSERT INTO Dynamic_Averias_Trabajadores (id_averia, identificacion, nombre, cargo, valor_descuento, cuotas, aplica_disciplinario) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [id, t.identificacion, t.nombre, t.cargo || null, t.valor, t.cuotas, t.disciplinario ? 1 : 0]
      );
    }
    await conn.commit();
    res.json({ ok: true, id });
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error('[informeAverias] POST /api/averia:', err);
    res.status(500).json({ error: 'No se pudo guardar el informe' });
  } finally {
    conn.release();
  }
});

// Evidencias: una foto (comprimida en el formulario) o un PDF por petición, como multipart (campo 'archivo')
router.post('/api/averia/:id/evidencia', async (req, res) => {
  try {
    const a = await ave.accesoAverias(req.query.usuario);
    if (!a) return res.status(403).json({ error: 'No autorizado' });
    const { av, error } = await borradorPropio(req.params.id, a);
    if (error) return res.status(error[0]).json({ error: error[1] });
    const [[{ n }]] = await pool.execute('SELECT COUNT(*) AS n FROM Dynamic_Averias_Evidencias WHERE id_averia = ?', [av.id_averia]);
    if (n >= a.maxFotos) return res.status(400).json({ error: `Máximo ${a.maxFotos} evidencias por informe.` });
    const f = await recibirArchivo(req, res, a.maxMB);
    if (!f) return;
    const nombre = nombreArchivo(f.originalname);
    const url = await subirEvidenciaInformeAverias(av.id_averia, `evidencia_${Date.now()}.${TIPOS_ARCHIVO[f.mimetype]}`, f.buffer, f.mimetype);
    const [ins] = await pool.execute('INSERT INTO Dynamic_Averias_Evidencias (id_averia, url, tipo, nombre) VALUES (?, ?, ?, ?)', [av.id_averia, url, f.mimetype, nombre]);
    res.json({ ok: true, idEvidencia: ins.insertId, url, esPdf: f.mimetype === 'application/pdf', nombre });
  } catch (err) {
    console.error('[informeAverias] POST evidencia:', err);
    res.status(500).json({ error: 'No se pudo subir la evidencia' });
  }
});

// Factura del cliente (opcional): un PDF o una foto; reemplaza la anterior
router.post('/api/averia/:id/factura', async (req, res) => {
  try {
    const a = await ave.accesoAverias(req.query.usuario);
    if (!a) return res.status(403).json({ error: 'No autorizado' });
    const { av, error } = await borradorPropio(req.params.id, a);
    if (error) return res.status(error[0]).json({ error: error[1] });
    const f = await recibirArchivo(req, res, a.maxMB);
    if (!f) return;
    const nombre = nombreArchivo(f.originalname);
    const url = await subirFacturaInformeAverias(av.id_averia, `factura_${Date.now()}.${TIPOS_ARCHIVO[f.mimetype]}`, f.buffer, f.mimetype);
    await pool.execute("UPDATE Dynamic_Averias SET url_factura = ?, nombre_factura = ? WHERE id_averia = ? AND estado = 'Borrador'", [url, nombre, av.id_averia]);
    res.json({ ok: true, url, nombre });
  } catch (err) {
    console.error('[informeAverias] POST factura:', err);
    res.status(500).json({ error: 'No se pudo subir la factura' });
  }
});

router.delete('/api/averia/:id/factura', async (req, res) => {
  try {
    const a = await ave.accesoAverias(req.query.usuario);
    if (!a) return res.status(403).json({ error: 'No autorizado' });
    const { av, error } = await borradorPropio(req.params.id, a);
    if (error) return res.status(error[0]).json({ error: error[1] });
    await pool.execute("UPDATE Dynamic_Averias SET url_factura = NULL, nombre_factura = NULL WHERE id_averia = ? AND estado = 'Borrador'", [av.id_averia]);
    res.json({ ok: true });
  } catch (err) {
    console.error('[informeAverias] DELETE factura:', err);
    res.status(500).json({ error: 'No se pudo quitar la factura' });
  }
});

router.delete('/api/averia/:id/evidencia/:idEvidencia', async (req, res) => {
  try {
    const a = await ave.accesoAverias(req.query.usuario);
    if (!a) return res.status(403).json({ error: 'No autorizado' });
    const { av, error } = await borradorPropio(req.params.id, a);
    if (error) return res.status(error[0]).json({ error: error[1] });
    await pool.execute('DELETE FROM Dynamic_Averias_Evidencias WHERE id = ? AND id_averia = ?', [req.params.idEvidencia, av.id_averia]);
    res.json({ ok: true });
  } catch (err) {
    console.error('[informeAverias] DELETE evidencia:', err);
    res.status(500).json({ error: 'No se pudo quitar la foto' });
  }
});

// Descartar un borrador propio (nunca un informe enviado)
router.delete('/api/averia/:id', async (req, res) => {
  try {
    const a = await ave.accesoAverias(req.query.usuario);
    if (!a) return res.status(403).json({ error: 'No autorizado' });
    const { av, error } = await borradorPropio(req.params.id, a);
    if (error) return res.status(error[0]).json({ error: error[1] });
    await pool.execute('DELETE FROM Dynamic_Averias_Productos WHERE id_averia = ?', [av.id_averia]);
    await pool.execute('DELETE FROM Dynamic_Averias_Evidencias WHERE id_averia = ?', [av.id_averia]);
    await pool.execute('DELETE FROM Dynamic_Averias_Trabajadores WHERE id_averia = ?', [av.id_averia]);
    await pool.execute("DELETE FROM Dynamic_Averias WHERE id_averia = ? AND estado = 'Borrador'", [av.id_averia]);
    res.json({ ok: true });
  } catch (err) {
    console.error('[informeAverias] DELETE borrador:', err);
    res.status(500).json({ error: 'No se pudo descartar el borrador' });
  }
});

// ── Guardar y enviar: firma, PDF, documento general y aviso ──────────────────
const OBLIGATORIOS = {
  operacion: 'Operación', coordinador: 'Coordinador de la operación', fecha_hora_evento: 'Fecha y hora del evento',
  lugar_evento: 'Lugar del evento', descripcion: 'Descripción del evento', analisis_causas: 'Análisis de causas',
  plan_accion: 'Plan de acción',
};

router.post('/api/averia/:id/enviar', async (req, res) => {
  try {
    const a = await ave.accesoAverias(req.query.usuario);
    if (!a) return res.status(403).json({ error: 'No autorizado' });
    const { av, error } = await borradorPropio(req.params.id, a);
    if (error) return res.status(error[0]).json({ error: error[1] });

    const faltan = Object.entries(OBLIGATORIOS).filter(([c]) => !String(av[c] == null ? '' : av[c]).trim()).map(([, l]) => l);
    const productos = await productosDe(av.id_averia);
    if (!productos.length) faltan.push('Al menos un producto');
    if (faltan.length) return res.status(400).json({ error: `Falta diligenciar: ${faltan.join(', ')}.` });
    if (!ave.operacionPermitida(a, av.operacion)) return res.status(400).json({ error: 'No tiene acceso a la operación del informe.' });
    const implicados = await trabajadoresDe(av.id_averia);
    if (implicados.length) {
      const activos = new Set((await ave.trabajadoresOperacion(av.operacion)).map(t => t.identificacion));
      const inactivos = implicados.filter(t => !activos.has(String(t.identificacion))).map(t => t.nombre || t.identificacion);
      if (inactivos.length) return res.status(400).json({ error: `Ya no están activos en ${av.operacion}: ${inactivos.join(', ')}. Quítelos del informe.` });
    }
    const ahora = ahoraBogota();
    if (ave.fechaHoraIso(av.fecha_hora_evento).replace('T', ' ') > ahora.slice(0, 16)) {
      return res.status(400).json({ error: 'La fecha y hora del evento no puede ser posterior a ahora.' });
    }

    const { usarFirmaRegistrada, firmaBase64 } = req.body || {};
    let urlFirma;
    if (usarFirmaRegistrada) {
      urlFirma = await urlFirmaRegistrada(a.usuarioId);
      if (!urlFirma) return res.status(400).json({ error: 'No tiene una firma registrada; dibuje su firma.' });
    } else {
      if (!firmaBase64) return res.status(400).json({ error: 'Debe dibujar su firma.' });
      const buffer = Buffer.from(String(firmaBase64).replace(/^data:.*;base64,/, ''), 'base64');
      urlFirma = await subirFirma(await claveFirmaUsuario(a.usuarioId), buffer);
    }

    const costo = productos.reduce((s, p) => s + p.total, 0);
    const recuperado = implicados.reduce((s, t) => s + (Number(t.valor_descuento) || 0), 0);
    const [upd] = await pool.execute(
      `UPDATE Dynamic_Averias SET estado = 'Registrado', url_firma = ?, fecha_firma = ?, fecha_registro = ?, costo_total = ?,
         valor_recuperado = ?, nombre_registra = ?, cargo_registra = ?
       WHERE id_averia = ? AND estado = 'Borrador'`,
      [urlFirma, ahora, ahora, costo, recuperado, a.usuarioNombre, a.cargo || null, av.id_averia]
    );
    if (!upd.affectedRows) return res.status(409).json({ error: 'Este informe ya fue enviado.' });

    const enviado = await obtenerAveria(av.id_averia);
    const rad = ave.radicado(enviado.consecutivo);
    let urlDoc = null;
    try {
      urlDoc = await ave.generarPdfAveria(enviado);
      await pool.execute('UPDATE Dynamic_Averias SET url_doc = ? WHERE id_averia = ?', [urlDoc, av.id_averia]);
      await ave.registrarDocumentoEmpresa(enviado, urlDoc);
    } catch (errPdf) {
      console.error('[informeAverias] No se pudo generar el PDF del informe', av.id_averia, errPdf);
    }

    try {
      await auditoria.registrarCreacionEn(pool, auditoria.contexto(req, a), {
        modulo: 'contabilidad', seccion: ave.SECCION_MENU, tabla: 'Dynamic_Averias', llave: 'id_averia', registroId: av.id_averia, referencia: rad,
      });
    } catch (errAud) {
      console.warn('[informeAverias] No se pudo registrar la auditoría:', errAud.message);
    }

    // Autorizaciones de descuento Específicas de los implicados con valor (y su correo de firma)
    let descuentos = { creados: 0, correos: 0 };
    try {
      const baseUrl = `${req.secure ? 'https' : 'http'}://${req.get('host')}`;
      descuentos = await ave.crearDescuentosAveria(enviado, a, baseUrl, await ave.correosHabilitados());
    } catch (errDesc) {
      console.error('[informeAverias] No se pudieron crear los descuentos del informe', av.id_averia, errDesc);
    }

    // Informes disciplinarios de los implicados marcados (Nómina › Informes Disciplinarios, correo a Jurídica)
    let disciplinarios = { creados: 0, errores: 0 };
    try {
      disciplinarios = await ave.crearDisciplinariosAveria(enviado, a);
    } catch (errDis) {
      console.error('[informeAverias] No se pudieron crear los disciplinarios del informe', av.id_averia, errDis);
    }

    // Aviso final (Calidad, auxiliar, coordinador…): sale ya si no hay descuentos; si los hay, cuando todos
    // estén firmados o cerrados con soporte por correo (ver revisarAvisoAveria)
    let aviso = 'error';
    try { aviso = await ave.revisarAvisoAveria(av.id_averia); }
    catch (errCorreo) { console.error('[informeAverias] No se pudo enviar el aviso del informe', av.id_averia, errCorreo.message); }
    const correoEnviado = aviso === 'enviado';
    res.json({ ok: true, id: av.id_averia, radicado: rad, urlDoc, correoEnviado, aviso, descuentos, disciplinarios });
  } catch (err) {
    console.error('[informeAverias] POST enviar:', err);
    res.status(500).json({ error: 'No se pudo enviar el informe' });
  }
});

// ── Autorizaciones de descuento pendientes de firma (desde el detalle del informe) ──
// Las gestionan quien registró el informe y, de la operación del informe, Auxiliar, AuxiliarR, Coordinador y
// CoordinadorR (también los roles que pueden eliminar informes, para soporte).
const ROLES_GESTION_DESCUENTO = ['auxiliar', 'auxiliarr', 'coordinador', 'coordinadorr'];
function puedeGestionarDescuentos(a, av) {
  if (av.usuario === a.usuarioId || a.puedeEliminar) return true;
  return ROLES_GESTION_DESCUENTO.includes(ave.normalizar(a.rol)) && !!ave.operacionPermitida(a, av.operacion);
}

async function descuentoGestionable(req, res) {
  const a = await ave.accesoAverias(req.query.usuario);
  if (!a) { res.status(403).json({ error: 'No autorizado' }); return null; }
  const av = await obtenerAveria(req.params.id);
  if (!av || av.estado !== 'Registrado') { res.status(404).json({ error: 'Informe no encontrado' }); return null; }
  if (!puedeGestionarDescuentos(a, av)) { res.status(403).json({ error: 'Su rol no puede gestionar las autorizaciones de este informe.' }); return null; }
  const [[d]] = await pool.execute('SELECT * FROM Dynamic_descuentonomina WHERE id_descuento = ? AND id_averia = ? LIMIT 1', [req.params.idDescuento, av.id_averia]);
  if (!d) { res.status(404).json({ error: 'Autorización no encontrada' }); return null; }
  if (d.url_doc) { res.status(409).json({ error: 'Esta autorización ya está firmada o cerrada.' }); return null; }
  return { a, av, d };
}

// Enlace de firma vigente (si venció, se genera uno nuevo con la vigencia de Config_Parametros)
async function enlaceVigente(req, d) {
  let token = d.token_firma;
  if (!token || !d.token_expira || new Date(d.token_expira) < new Date()) {
    token = require('crypto').randomBytes(32).toString('hex');
    const { vigenciaEnlaceMs } = require('../services/configClouddocsDescuentos');
    await pool.execute('UPDATE Dynamic_descuentonomina SET token_firma = ?, token_expira = ? WHERE id_descuento = ? AND url_doc IS NULL',
      [token, new Date(Date.now() + await vigenciaEnlaceMs()), d.id_descuento]);
  }
  return `${req.secure ? 'https' : 'http'}://${req.get('host')}/descuentonomina/firmar?item=${d.id_descuento}&token=${token}`;
}

// Celular del trabajador en formato internacional para WhatsApp (Colombia: 57 + 10 dígitos)
function celularWhatsapp(celular) {
  let n = String(celular || '').replace(/\D/g, '');
  if (n.length === 10 && n.startsWith('3')) n = `57${n}`;
  return n.length >= 11 ? n : '';
}

// WhatsApp: devuelve el enlace wa.me con el mensaje y el enlace de firma
router.post('/api/averia/:id/descuento/:idDescuento/whatsapp', async (req, res) => {
  try {
    const g = await descuentoGestionable(req, res);
    if (!g) return;
    const urlFirma = await enlaceVigente(req, g.d);
    const [[seg]] = await pool.execute('SELECT Celular FROM `Maestro_Segmentación` WHERE `Identificación` = ? LIMIT 1', [g.d.identificacion]);
    const numero = celularWhatsapp(seg && seg.Celular);
    const mensaje = `Hola ${g.d.nombre_trabajador}, tiene pendiente firmar la autorización de descuento por nómina del informe de averías ${ave.radicado(g.av.consecutivo)} (${g.d.valor} en ${g.d.cuotas} cuota(s)). Puede revisarla y firmarla aquí: ${urlFirma}`;
    res.json({ ok: true, numero, urlFirma, whatsapp: `https://wa.me/${numero}?text=${encodeURIComponent(mensaje)}`, sinCelular: !numero });
  } catch (err) {
    console.error('[informeAverias] POST descuento/whatsapp:', err);
    res.status(500).json({ error: 'No se pudo preparar el mensaje de WhatsApp' });
  }
});

// Reenviar el correo de firma al trabajador (con copia a auxiliar, coordinador y quien registró)
router.post('/api/averia/:id/descuento/:idDescuento/reenviar', async (req, res) => {
  try {
    const g = await descuentoGestionable(req, res);
    if (!g) return;
    const urlFirma = await enlaceVigente(req, g.d);
    const [[seg]] = await pool.execute('SELECT Email FROM `Maestro_Segmentación` WHERE `Identificación` = ? LIMIT 1', [g.d.identificacion]);
    const email = seg && seg.Email ? String(seg.Email).trim() : '';
    const copia = await ave.copiaDescuento(g.av, g.a.email);
    const ant = g.d.id_descuento_anticipada ? await ave.anticipadasFirmadas([g.d.identificacion]) : {};
    const datosAnt = ant[String(g.d.identificacion)];
    const { vigenciaEnlaceMs } = require('../services/configClouddocsDescuentos');
    const ok = await notificarDescuentoAveria({
      email, copia, nombreTrabajador: g.d.nombre_trabajador, cargo: g.d.cargo, operacion: g.av.operacion,
      radicado: ave.radicado(g.av.consecutivo), valor: g.d.valor, cuotas: g.d.cuotas, motivo: g.d.motivo,
      conAnticipada: !!g.d.id_descuento_anticipada, fechaAnticipada: datosAnt ? ave.fechaLargaIso(datosAnt.fechaIso) : '',
      urlFirma, horasEnlace: Math.round((await vigenciaEnlaceMs()) / 3600000),
    });
    if (!ok) return res.status(400).json({ error: 'No hay correos para enviar (ni del trabajador ni de la copia).' });
    res.json({ ok: true, alTrabajador: !!email });
  } catch (err) {
    console.error('[informeAverias] POST descuento/reenviar:', err);
    res.status(500).json({ error: 'No se pudo reenviar el correo' });
  }
});

// Generar el documento con soporte por correo electrónico (el trabajador no firma en línea)
router.post('/api/averia/:id/descuento/:idDescuento/no-firma', async (req, res) => {
  try {
    const g = await descuentoGestionable(req, res);
    if (!g) return;
    const { cerrarDescuentoNoFirma } = require('./descuentonomina');
    const r = await cerrarDescuentoNoFirma(g.d, req.body && req.body.anotacion);
    if (r.error) return res.status(r.status).json({ error: r.error });
    res.json({ ok: true, urlDoc: r.urlDoc });
  } catch (err) {
    console.error('[informeAverias] POST descuento/no-firma:', err);
    res.status(500).json({ error: 'No se pudo generar el documento con soporte por correo' });
  }
});

// ── Anular y eliminar (fase 4) ───────────────────────────────────────────────
router.post('/api/averia/:id/anular', async (req, res) => {
  try {
    const a = await ave.accesoAverias(req.query.usuario);
    if (!a) return res.status(403).json({ error: 'No autorizado' });
    if (!a.puedeAnular) return res.status(403).json({ error: 'Su rol no puede anular informes de averías.' });
    const motivo = String((req.body && req.body.motivo) || '').trim();
    if (motivo.length < 5 || motivo.length > 400) return res.status(400).json({ error: 'Escriba el motivo de la anulación (5 a 400 caracteres).' });
    const av = await obtenerAveria(req.params.id);
    if (!av) return res.status(404).json({ error: 'Informe no encontrado' });
    if (av.estado !== 'Registrado') return res.status(409).json({ error: 'Solo se pueden anular informes registrados.' });
    const r = await ave.anularAveria(av, motivo, a, auditoria.contexto(req, a));
    res.json({ ok: true, ...r });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error('[informeAverias] POST anular:', err);
    res.status(500).json({ error: 'No se pudo anular el informe' });
  }
});

router.post('/api/averia/:id/eliminar', async (req, res) => {
  try {
    const a = await ave.accesoAverias(req.query.usuario);
    if (!a) return res.status(403).json({ error: 'No autorizado' });
    if (!a.puedeEliminar) return res.status(403).json({ error: 'Su rol no puede eliminar informes de averías.' });
    const av = await obtenerAveria(req.params.id);
    if (!av) return res.status(404).json({ error: 'Informe no encontrado' });
    const rad = av.estado === 'Borrador' ? 'BORRADOR' : ave.radicado(av.consecutivo);
    const confirmacion = String((req.body && req.body.confirmacion) || '').trim().toUpperCase();
    if (confirmacion !== rad) return res.status(400).json({ error: `Para confirmar escriba exactamente ${rad}.` });
    const motivo = String((req.body && req.body.motivo) || '').trim().slice(0, 200) || 'Sin motivo';
    const r = await ave.eliminarAveria(av, motivo, auditoria.contexto(req, a));
    res.json({ ok: true, ...r });
  } catch (err) {
    console.error('[informeAverias] POST eliminar:', err);
    res.status(500).json({ error: 'No se pudo eliminar el informe' });
  }
});

// ── Exportar a Excel (periodo, operación y estado de la pestaña) ─────────────
// Hoja Informes para todos; hoja Trabajadores solo con los de las operaciones del usuario (como el detalle).
router.get('/api/averias/excel', async (req, res) => {
  try {
    const a = await ave.accesoAverias(req.query.usuario);
    if (!a) return res.status(403).send('No autorizado');
    const desde = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.desde || '')) ? req.query.desde : '2000-01-01';
    const hasta = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.hasta || '')) ? req.query.hasta : '2999-12-31';
    const filtros = ["a.estado <> 'Borrador'", 'a.fecha_registro >= ?', 'a.fecha_registro <= ?'];
    const params = [`${desde} 00:00:00`, `${hasta} 23:59:59`];
    if (req.query.operacion) { filtros.push('a.operacion = ?'); params.push(String(req.query.operacion)); }
    const proceso = String(req.query.estado || '');
    if (proceso === 'Pendiente') filtros.push("a.estado = 'Registrado' AND a.fecha_aviso IS NULL");
    else if (proceso === 'Completado') filtros.push("a.estado = 'Registrado' AND a.fecha_aviso IS NOT NULL");
    else if (proceso === 'Anulado') filtros.push("a.estado = 'Anulado'");
    else if (proceso === 'Borrador') filtros.push('1 = 0');
    const [rows] = await pool.execute(
      `SELECT a.*, (SELECT GROUP_CONCAT(CONCAT(p.producto, ' (', p.cantidad + 0, ')') ORDER BY p.id SEPARATOR ', ')
                      FROM Dynamic_Averias_Productos p WHERE p.id_averia = a.id_averia) AS productos
         FROM Dynamic_Averias a WHERE ${filtros.join(' AND ')} ORDER BY a.fecha_registro`,
      params
    );
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    const hoja = wb.addWorksheet('Informes');
    hoja.columns = [
      { header: 'Estado', key: 'estado', width: 13 }, { header: 'Radicado', key: 'radicado', width: 12 },
      { header: 'Fecha de registro', key: 'registro', width: 18 }, { header: 'Fecha del evento', key: 'evento', width: 18 },
      { header: 'Regional', key: 'regional', width: 16 }, { header: 'Operación', key: 'operacion', width: 24 },
      { header: 'Coordinador', key: 'coordinador', width: 28 }, { header: 'Lugar', key: 'lugar', width: 24 },
      { header: 'Productos', key: 'productos', width: 44 }, { header: 'Costo total', key: 'costo', width: 15 },
      { header: 'Valor recuperado', key: 'recuperado', width: 16 }, { header: 'Registró', key: 'registra', width: 28 },
      { header: 'Cargo', key: 'cargo', width: 22 }, { header: 'Aviso enviado', key: 'aviso', width: 18 },
      { header: 'Motivo de anulación', key: 'anulacion', width: 36 }, { header: 'PDF', key: 'pdf', width: 20 },
    ];
    const fh = (v) => ave.fechaHoraIso(v).replace('T', ' ');
    rows.forEach(r => hoja.addRow({
      estado: r.estado === 'Registrado' ? (r.fecha_aviso ? 'Completado' : 'Pendiente') : r.estado, radicado: ave.radicado(r.consecutivo),
      registro: fh(r.fecha_registro), evento: fh(r.fecha_hora_evento), regional: r.regional, operacion: r.operacion, coordinador: r.coordinador,
      lugar: r.lugar_evento, productos: r.productos, costo: Number(r.costo_total) || 0, recuperado: Number(r.valor_recuperado) || 0,
      registra: r.nombre_registra, cargo: r.cargo_registra, aviso: fh(r.fecha_aviso), anulacion: r.motivo_anulacion || '',
      pdf: r.url_doc ? { text: 'Ver PDF', hyperlink: r.url_doc } : '',
    }));

    const propias = rows.filter(r => ave.operacionPermitida(a, r.operacion));
    const hojaT = wb.addWorksheet('Trabajadores');
    hojaT.columns = [
      { header: 'Radicado', key: 'radicado', width: 12 }, { header: 'Operación', key: 'operacion', width: 24 },
      { header: 'Trabajador', key: 'nombre', width: 34 }, { header: 'Identificación', key: 'identificacion', width: 16 },
      { header: 'Cargo', key: 'cargo', width: 24 }, { header: 'Valor a descontar', key: 'valor', width: 17 },
      { header: 'Cuotas', key: 'cuotas', width: 8 }, { header: 'Autorización', key: 'autorizacion', width: 22 },
      { header: 'Disciplinario', key: 'disciplinario', width: 16 }, { header: 'Estado disciplinario', key: 'estadoDis', width: 18 },
    ];
    if (propias.length) {
      const ids = propias.map(r => r.id_averia);
      const [trab] = await pool.query(
        `SELECT t.*, d.url_doc AS desc_url, d.firma_trabajador LIKE 'NO_FIRMA_SOPORTE_EMAIL:%' AS no_firma,
                i.estado AS dis_estado, i.anulado AS dis_anulado
           FROM Dynamic_Averias_Trabajadores t
           LEFT JOIN Dynamic_descuentonomina d ON d.id_descuento = t.id_descuento
           LEFT JOIN Dynamic_Informe_Disciplinario i ON i.id_informe = t.id_informe_disciplinario
          WHERE t.id_averia IN (?) ORDER BY t.id_averia, t.id`, [ids]
      );
      const porId = new Map(propias.map(r => [r.id_averia, r]));
      trab.sort((x, y) => porId.get(x.id_averia).consecutivo - porId.get(y.id_averia).consecutivo).forEach(t => {
        const av = porId.get(t.id_averia);
        hojaT.addRow({
          radicado: ave.radicado(av.consecutivo), operacion: av.operacion, nombre: t.nombre, identificacion: String(t.identificacion), cargo: t.cargo,
          valor: t.valor_descuento == null ? null : Number(t.valor_descuento), cuotas: t.cuotas || null,
          autorizacion: t.valor_descuento == null ? 'Sin descuento' : (t.desc_url ? (Number(t.no_firma) ? 'Soporte por correo' : 'Firmada') : (av.estado === 'Anulado' ? 'Anulada' : 'Pendiente de firma')),
          disciplinario: t.id_informe_disciplinario ? String(t.id_informe_disciplinario).replace(/-/g, '').slice(0, 8).toUpperCase() : (t.aplica_disciplinario ? 'No se creó' : 'No'),
          estadoDis: t.id_informe_disciplinario ? (Number(t.dis_anulado) ? 'Anulado' : t.dis_estado) : '',
        });
      });
    }
    [hoja, hojaT].forEach(h => {
      h.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
      h.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1B2A5E' } };
      h.views = [{ state: 'frozen', ySplit: 1 }];
      h.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: h.columns.length } };
    });
    ['costo', 'recuperado'].forEach(k => { hoja.getColumn(k).numFmt = '"$"#,##0'; });
    hojaT.getColumn('valor').numFmt = '"$"#,##0';
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="Informe_averias_${desde}_a_${hasta}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('[informeAverias] GET excel:', err);
    if (!res.headersSent) res.status(500).send('No se pudo generar el Excel');
  }
});

// ── Pestaña: listado y detalle ───────────────────────────────────────────────
router.get('/api/averias', async (req, res) => {
  try {
    const a = await ave.accesoAverias(req.query.usuario);
    if (!a) return res.status(403).json({ error: 'No autorizado' });
    const desde = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.desde || '')) ? req.query.desde : null;
    const hasta = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.hasta || '')) ? req.query.hasta : null;
    const filtros = ["(a.estado <> 'Borrador' OR a.usuario = ?)"];
    const params = [a.usuarioId];
    if (desde) { filtros.push('COALESCE(a.fecha_registro, a.fecha_creacion) >= ?'); params.push(`${desde} 00:00:00`); }
    if (hasta) { filtros.push('COALESCE(a.fecha_registro, a.fecha_creacion) <= ?'); params.push(`${hasta} 23:59:59`); }
    const [rows] = await pool.execute(
      `SELECT a.id_averia, a.consecutivo, a.estado, a.operacion, a.regional, a.coordinador, a.fecha_hora_evento, a.lugar_evento,
              a.costo_total, a.valor_recuperado, a.usuario, a.nombre_registra, a.cargo_registra, a.fecha_registro, a.fecha_creacion, a.url_doc, a.fecha_aviso,
              (SELECT COUNT(*) FROM Dynamic_Averias_Trabajadores t JOIN Dynamic_descuentonomina d ON d.id_descuento = t.id_descuento
                WHERE t.id_averia = a.id_averia) AS descuentos,
              (SELECT COUNT(*) FROM Dynamic_Averias_Trabajadores t JOIN Dynamic_descuentonomina d ON d.id_descuento = t.id_descuento
                WHERE t.id_averia = a.id_averia AND (d.url_doc IS NULL OR d.url_doc = '')) AS sin_firma,
              (SELECT GROUP_CONCAT(p.producto ORDER BY p.id SEPARATOR ', ') FROM Dynamic_Averias_Productos p WHERE p.id_averia = a.id_averia) AS productos,
              (SELECT COUNT(*) FROM Dynamic_Averias_Trabajadores t WHERE t.id_averia = a.id_averia) AS trabajadores
         FROM Dynamic_Averias a
        WHERE ${filtros.join(' AND ')}
        ORDER BY COALESCE(a.fecha_registro, a.fecha_creacion) DESC
        LIMIT 2000`,
      params
    );
    res.json({
      permisos: { puedeAnular: a.puedeAnular, puedeEliminar: a.puedeEliminar, puedeRegistrar: a.operaciones.length > 0 },
      averias: rows.map(r => ({
        id: r.id_averia, radicado: r.estado === 'Borrador' ? 'Borrador' : ave.radicado(r.consecutivo), estado: r.estado,
        operacion: r.operacion || '', regional: r.regional || '', coordinador: r.coordinador || '',
        fechaEvento: ave.fechaHoraIso(r.fecha_hora_evento), lugar: r.lugar_evento || '', productos: r.productos || '',
        costoTotal: Number(r.costo_total) || 0, valorRecuperado: Number(r.valor_recuperado) || 0, trabajadores: Number(r.trabajadores) || 0,
        registra: r.nombre_registra || '', cargoRegistra: r.cargo_registra || '', propio: r.usuario === a.usuarioId,
        fechaRegistro: ave.fechaHoraIso(r.fecha_registro), fechaCreacion: ave.fechaHoraIso(r.fecha_creacion), urlDoc: r.url_doc || '',
        // Estado del proceso: Pendiente mientras falten firmas de descuento (el aviso final no ha salido); Completado cuando salió
        proceso: r.estado === 'Registrado' ? (r.fecha_aviso ? 'Completado' : 'Pendiente') : r.estado,
        descuentos: Number(r.descuentos) || 0, sinFirma: Number(r.sin_firma) || 0,
        avisoEnviado: ave.fechaHoraIso(r.fecha_aviso),
      })),
    });
  } catch (err) {
    console.error('[informeAverias] GET /api/averias:', err);
    res.status(500).json({ error: 'No se pudieron cargar los informes' });
  }
});

router.get('/api/averia/:id', async (req, res) => {
  try {
    const a = await ave.accesoAverias(req.query.usuario);
    if (!a) return res.status(403).json({ error: 'No autorizado' });
    const av = await obtenerAveria(req.params.id);
    if (!av || (av.estado === 'Borrador' && av.usuario !== a.usuarioId)) return res.status(404).json({ error: 'Informe no encontrado' });
    // Descuentos y disciplinarios de los implicados: solo para quien tiene acceso a la operación del informe
    const verDetalle = !!ave.operacionPermitida(a, av.operacion);
    const [trab] = await pool.execute(
      `SELECT t.identificacion, t.nombre, t.cargo, t.valor_descuento, t.cuotas, t.tenia_anticipada, t.id_descuento,
              d.url_doc AS desc_url, d.firma_trabajador LIKE 'NO_FIRMA_SOPORTE_EMAIL:%' AS desc_no_firma,
              t.aplica_disciplinario, t.id_informe_disciplinario, i.estado AS dis_estado, i.url_doc AS dis_url, i.anulado AS dis_anulado
         FROM Dynamic_Averias_Trabajadores t
         LEFT JOIN Dynamic_descuentonomina d ON d.id_descuento = t.id_descuento
         LEFT JOIN Dynamic_Informe_Disciplinario i ON i.id_informe = t.id_informe_disciplinario
        WHERE t.id_averia = ? ORDER BY t.id`,
      [av.id_averia]
    );
    res.json({
      id: av.id_averia, radicado: av.estado === 'Borrador' ? 'Borrador' : ave.radicado(av.consecutivo), estado: av.estado,
      operacion: av.operacion || '', regional: av.regional || '', coordinador: av.coordinador || '',
      fechaEvento: ave.fechaHoraIso(av.fecha_hora_evento), lugar: av.lugar_evento || '',
      costoTotal: Number(av.costo_total) || 0, valorRecuperado: Number(av.valor_recuperado) || 0,
      descripcion: av.descripcion || '', analisisCausas: av.analisis_causas || '', planAccion: av.plan_accion || '',
      comentariosFotos: av.comentarios_fotos || '', factura: av.url_factura ? { url: av.url_factura, nombre: av.nombre_factura || 'Factura' } : null, registra: av.nombre_registra || '', cargoRegistra: av.cargo_registra || '',
      fechaRegistro: ave.fechaHoraIso(av.fecha_registro), urlDoc: av.url_doc || '', propio: av.usuario === a.usuarioId,
      motivoAnulacion: av.motivo_anulacion || '', anuladoPor: av.anulado_por || '', fechaAnulacion: ave.fechaHoraIso(av.fecha_anulacion),
      puedeAnular: a.puedeAnular && av.estado === 'Registrado', puedeEliminar: a.puedeEliminar,
      productos: await productosDe(av.id_averia), evidencias: await evidenciasDe(av.id_averia),
      verDetalle,
      puedeGestionar: verDetalle && puedeGestionarDescuentos(a, av),
      avisoEnviado: av.fecha_aviso ? ave.fechaHoraIso(av.fecha_aviso) : '',
      trabajadores: trab.map(t => {
        const base = { identificacion: String(t.identificacion), nombre: t.nombre || '', cargo: t.cargo || '' };
        if (!verDetalle) return base;
        const estado = t.valor_descuento == null ? '' : (t.desc_url ? (Number(t.desc_no_firma) ? 'No firmó' : 'Firmado') : (av.estado === 'Borrador' ? '' : av.estado === 'Anulado' ? 'Anulada' : 'Pendiente de firma'));
        return { ...base, idDescuento: t.id_descuento || '', valor: t.valor_descuento == null ? null : Number(t.valor_descuento), cuotas: t.cuotas || null,
          anticipada: !!Number(t.tenia_anticipada), estadoDescuento: estado, urlDescuento: t.desc_url || '',
          disciplinario: Number(t.aplica_disciplinario) ? {
            radicado: t.id_informe_disciplinario ? String(t.id_informe_disciplinario).replace(/-/g, '').slice(0, 8).toUpperCase() : '',
            estado: t.id_informe_disciplinario ? (Number(t.dis_anulado) ? 'Anulado' : (t.dis_estado || '')) : (av.estado === 'Borrador' ? 'Al enviar' : 'No se creó'),
            url: t.dis_url || '',
          } : null };
      }),
    });
  } catch (err) {
    console.error('[informeAverias] GET /api/averia/:id:', err);
    res.status(500).json({ error: 'No se pudo cargar el informe' });
  }
});

module.exports = router;
