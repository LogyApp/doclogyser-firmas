const express = require('express');
const path = require('path');
const crypto = require('crypto');
const sesion = require('../services/asistente/sesion');
const config = require('../services/asistente/config');
const historial = require('../services/asistente/historial');
const fichasAdmin = require('../services/asistente/fichasAdmin');
const { alcanceDelRol } = require('../services/asistente/permisos');
const { responder } = require('../services/asistente/orquestador');
const { enviarEnlaceActivacion, enviarAlertaGasto } = require('../services/asistente/correo');
const gasto = require('../services/asistente/gasto');
const bitacora = require('../services/asistente/bitacora');
const { Seudonimos } = require('../services/asistente/seudonimos');
const { herramientasDisponibles, contextoDatos } = require('../services/asistente/datos');
const { pantallasDelRol } = require('../services/asistente/navegacion');
const perfil = require('../services/asistente/perfil');
const operaciones = require('../services/asistente/operaciones');
const apariencia = require('../services/asistente/apariencia');

// IP real del usuario (detrás del balanceador de Cloud Run viene en X-Forwarded-For).
// Límite diario de mensajes del usuario; null = sin límite (rol en "Roles sin límite de mensajes").
// El tope de gasto mensual sigue aplicando a todos.
async function limiteDiario(rol) {
  const exentos = config.lista(await config.parametro('Limites', 'Roles sin límite de mensajes')).map(config.normalizar);
  if (exentos.includes(config.normalizar(rol))) return null;
  return config.numero('Limites', 'Mensajes por dia');
}

function ipDe(req) {
  return (String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.ip || '').slice(0, 45) || null;
}

const MAX_PREGUNTA = 2000;
// Incluye las vueltas de consulta del modo global y la lentitud ocasional de Gemini (503 con reintentos).
const TIEMPO_MAXIMO_MS = 150 * 1000;
const MENSAJE_ACTIVAR = 'Si su usuario tiene habilitado el asistente, le enviamos un enlace a su correo registrado. Revise su bandeja (y la carpeta de correo no deseado).';

function referencia() {
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

function esc(valor) {
  return String(valor == null ? '' : valor).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function pagina(titulo, cuerpo) {
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer"><title>${esc(titulo)}</title>
<style>body{font-family:Arial,sans-serif;background:#f3f4f6;margin:0;display:flex;min-height:100vh;align-items:center;justify-content:center;color:#1f2937}
.caja{background:#fff;max-width:440px;margin:16px;padding:28px;border-radius:12px;box-shadow:0 4px 20px rgba(0,0,0,.08);text-align:center}
h1{color:#1B2A5E;font-size:1.25rem}button{background:#1B2A5E;color:#fff;border:0;border-radius:8px;padding:12px 22px;font-size:1rem;cursor:pointer}
p{line-height:1.5}</style></head><body><div class="caja">${cuerpo}</div></body></html>`;
}

function crearRouter({ crearClienteIA } = {}) {
  const router = express.Router();
  const enCurso = new Set();
  let clienteIA = null;

  function obtenerClienteIA() {
    if (crearClienteIA) return crearClienteIA();
    if (!process.env.GEMINI_API_KEY) return null;
    if (!clienteIA) {
      const { GoogleGenAI } = require('@google/genai');
      clienteIA = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    }
    return clienteIA;
  }

  router.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Cache-Control', 'no-store');
    res.set('Referrer-Policy', 'no-referrer');
    next();
  });

  // ── ¿Mostrar el botón del asistente en esta página? Solo responde sí/no. ────────────────
  router.get('/api/disponible', async (req, res, next) => {
    try {
      const usuario = await sesion.cargarUsuario(String(req.query.usuario || '').slice(0, 100));
      res.json({
        disponible: await sesion.puedeUsarAsistente(usuario),
        verificacionCorreo: await config.verificaPorCorreo(),
      });
    } catch (err) { next(err); }
  });

  // ── Entrada directa (solo si "Verificación por correo" = NO): basta con ser líder ─────────
  // La identidad sale del ?usuario= de la plataforma, igual que en el resto de pantallas.
  // Solo los roles de "Roles con acceso al asistente" entran; nadie más.
  router.post('/api/entrar-directo', express.json({ limit: '2kb' }), async (req, res, next) => {
    try {
      // Solo JSON: un formulario de otro sitio no puede abrir sesión en este navegador.
      if (!req.is('application/json')) return res.status(415).json({ ok: false, error: 'Formato no permitido.' });
      if (await config.verificaPorCorreo()) {
        return res.status(403).json({ ok: false, codigo: 'requiere_correo', error: 'El asistente se activa con el enlace enviado a su correo.' });
      }
      const usuario = await sesion.cargarUsuario(String(req.body?.usuario || '').slice(0, 100));
      if (!usuario || !(await sesion.usaChat(usuario))) {
        return res.status(403).json({ ok: false, codigo: 'sin_acceso', error: 'Su rol no tiene acceso a Logy.' });
      }
      await sesion.revocarSesion(sesion.leerCookie(req)); // si había otra persona en este navegador
      const { sid, maxAgeMs } = await sesion.crearSesion(usuario.ID);
      res.cookie(sesion.COOKIE, sid, sesion.opcionesCookie(maxAgeMs, req));
      return res.json({ ok: true });
    } catch (err) { return next(err); }
  });

  // ── Pedir el enlace de activación (siempre la misma respuesta) ─────────────────────────
  router.post('/api/activar', express.json({ limit: '2kb' }), async (req, res) => {
    const usuarioId = String(req.body?.usuario || '').slice(0, 100);
    try {
      const enlace = await sesion.solicitarEnlace(usuarioId);
      if (enlace) {
        const base = (process.env.ASISTENTE_BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
        // Sin await: el tiempo de respuesta no debe revelar si el usuario existe.
        enviarEnlaceActivacion({
          email: enlace.email,
          nombre: enlace.nombre,
          enlace: `${base}/asistente/entrar?t=${encodeURIComponent(enlace.token)}`,
          minutos: sesion.ENLACE_MINUTOS,
        }).catch((err) => console.error(`[asistente] correo de activación: ${err.message}`));
      }
    } catch (err) {
      console.error(`[asistente] activar: ${err.message}`);
    }
    res.json({ ok: true, mensaje: MENSAJE_ACTIVAR });
  });

  // ── Abrir el enlace: muestra un botón; el enlace solo se consume al pulsarlo ──────────
  router.get('/entrar', (req, res) => {
    const t = String(req.query.t || '').slice(0, 100);
    res.send(pagina('Activar Logy', `<h1>Logy, asistente de la plataforma Logyser</h1>
      <p>Pulse el botón para activar el asistente en este navegador durante ${sesion.SESION_HORAS} horas.</p>
      <form method="post" action="/asistente/entrar"><input type="hidden" name="t" value="${esc(t)}">
      <button type="submit">Activar el asistente</button></form>`));
  });

  router.post('/entrar', express.urlencoded({ extended: false, limit: '2kb' }), async (req, res, next) => {
    try {
      const usuarioId = await sesion.consumirEnlace(String(req.body?.t || ''));
      const usuario = usuarioId ? await sesion.cargarUsuario(usuarioId) : null;
      if (!usuario || !(await sesion.puedeUsarAsistente(usuario))) {
        return res.status(400).send(pagina('Enlace no válido', `<h1>El enlace no es válido</h1>
          <p>Ya se usó o venció (dura ${sesion.ENLACE_MINUTOS} minutos). Vuelva a la plataforma, abra el asistente y pida un enlace nuevo.</p>`));
      }
      const { sid, maxAgeMs } = await sesion.crearSesion(usuario.ID);
      res.cookie(sesion.COOKIE, sid, sesion.opcionesCookie(maxAgeMs, req));
      return res.send(pagina('Asistente activado', `<h1>¡Listo, ${esc(usuario.Nombre || '')}!</h1>
        <p>El asistente quedó activo en este navegador por ${sesion.SESION_HORAS} horas.</p>
        <p>Puede cerrar esta pestaña, volver a la plataforma y abrir el asistente.</p>`));
    } catch (err) { return next(err); }
  });

  // ── Todo lo que sigue exige sesión verificada ──────────────────────────────────────────
  router.get('/api/estado', sesion.requiereSesion, async (req, res, next) => {
    try {
      const limite = await limiteDiario(req.ia.rol);
      const usados = limite === null ? 0 : await historial.mensajesHoy(req.ia.usuarioId);
      res.json({
        ok: true,
        usuarioId: req.ia.usuarioId,
        nombre: req.ia.nombre,
        rol: req.ia.rol,
        csrf: req.ia.csrf,
        mensajesRestantes: limite === null ? null : Math.max(0, limite - usados),
        modeloConfigurado: !!(crearClienteIA || process.env.GEMINI_API_KEY),
        usaChat: req.ia.usaChat,
        revisaFichas: (await fichasAdmin.areasQueRevisa(req.ia)).length > 0,
        aprendizaje: await perfil.habilitado(),
        operaciones: req.ia.usaChat && (await operaciones.herramientasOperacion(req.ia.usuarioId)).length > 0,
      });
    } catch (err) { next(err); }
  });

  router.post('/api/salir', sesion.requiereSesion, sesion.requiereCsrf, async (req, res, next) => {
    try {
      await sesion.revocarSesion(sesion.leerCookie(req));
      res.clearCookie(sesion.COOKIE, { path: '/asistente' });
      res.json({ ok: true });
    } catch (err) { next(err); }
  });

  router.post('/api/mensaje', express.json({ limit: '16kb' }), sesion.requiereSesion, sesion.requiereCsrf, sesion.requiereChat, async (req, res) => {
    const { usuarioId, rol } = req.ia;
    const pregunta = typeof req.body?.texto === 'string' ? req.body.texto.trim() : '';
    const ruta = typeof req.body?.ruta === 'string' && req.body.ruta.startsWith('/') ? req.body.ruta.slice(0, 300) : null;
    const conversacionId = Number.isInteger(req.body?.conversacionId) ? req.body.conversacionId : null;

    if (!pregunta || pregunta.length > MAX_PREGUNTA) {
      return res.status(400).json({ ok: false, error: `Escriba una pregunta de máximo ${MAX_PREGUNTA} caracteres.` });
    }
    if (enCurso.has(usuarioId)) {
      return res.status(429).json({ ok: false, codigo: 'en_curso', error: 'Espere a que termine la respuesta anterior.' });
    }
    const cliente = obtenerClienteIA();
    if (!cliente) {
      return res.status(503).json({ ok: false, codigo: 'sin_modelo', error: 'El asistente todavía no tiene configurado el modelo de IA.' });
    }

    enCurso.add(usuarioId);
    const control = new AbortController();
    const temporizador = setTimeout(() => control.abort(), TIEMPO_MAXIMO_MS);
    res.on('close', () => { if (!res.writableEnded) control.abort(); });

    try {
      const limite = await limiteDiario(rol);
      if (limite !== null && (await historial.mensajesHoy(usuarioId)) >= limite) {
        return res.status(429).json({ ok: false, codigo: 'limite', error: `Llegó al límite de ${limite} mensajes de hoy. Mañana podrá seguir consultando.` });
      }
      if ((await gasto.estadoGasto()).pausado) {
        return res.status(503).json({ ok: false, codigo: 'tope', error: 'El asistente está en pausa este mes porque alcanzó su presupuesto. La plataforma sigue funcionando normalmente.' });
      }

      const modulo = ruta ? (ruta.split(/[/?#]/).filter(Boolean)[0] || null) : null;
      const idConv = await historial.obtenerOCrearConversacion(usuarioId, conversacionId, modulo, pregunta);
      const previos = await historial.historialDeConversacion(usuarioId, idConv);
      await historial.guardarMensaje({ conversacionId: idConv, usuarioId, rol: 'usuario', texto: pregunta });

      res.status(200).set({ 'Content-Type': 'text/event-stream; charset=utf-8', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.flushHeaders();
      const enviar = (evento, datos) => res.write(`event: ${evento}\ndata: ${JSON.stringify(datos)}\n\n`);
      enviar('inicio', { conversacionId: idConv });

      try {
        const alcance = await alcanceDelRol(rol);
        const modelo = process.env.GEMINI_MODEL || await config.parametro('Modelo', 'Modelo Gemini') || 'gemini-3.5-flash';
        const seudonimos = new Seudonimos(idConv, await historial.aliasDeConversacion(usuarioId, idConv));
        const ctx = await contextoDatos(req.ia, seudonimos);
        // Datos para las operaciones: dónde guardar la propuesta y cómo mostrar la tarjeta.
        Object.assign(ctx, { ip: ipDe(req), conversacionId: idConv, alProponer: (op) => enviar('confirmar', op) });
        const datos = {
          herramientas: [...await herramientasDisponibles(usuarioId, rol), ...await operaciones.herramientasOperacion(usuarioId)],
          ctx,
          registrar: (evento) => bitacora.registrar({ usuarioId, rol, conversacionId: idConv, ...evento }),
          // Pestañas del menú del rol (Maestro_Menu). El navegador las abre al recibir el evento 'navegar'.
          navegacion: { pantallas: await pantallasDelRol(rol), alNavegar: (destino) => enviar('navegar', destino) },
          // Colores del panel: el navegador los aplica al recibir el evento 'apariencia'.
          apariencia: (await apariencia.habilitada()) ? { alCambiar: (a) => enviar('apariencia', a) } : null,
        };
        const r = await responder({
          cliente, modelo, ia: req.ia, alcance, pregunta, ruta, historial: previos,
          onTexto: (fragmento) => enviar('texto', { t: fragmento }), senal: control.signal,
          datos, seudonimos, perfil: await perfil.perfilDe(usuarioId).catch(() => null),
        });
        const mensajeId = await historial.guardarMensaje({
          conversacionId: idConv, usuarioId, rol: 'asistente', texto: r.texto, textoModelo: r.textoModelo, alias: r.alias,
          fichasUsadas: r.fichasUsadas, tokensEntrada: r.tokensEntrada, tokensSalida: r.tokensSalida,
        });
        enviar('fin', { mensajeId });
        gasto.revisarAlertas(enviarAlertaGasto).catch((err) => console.error(`[asistente] alerta de gasto: ${err.message}`));
        // Aprendizaje: en segundo plano, sin demorar al usuario.
        perfil.actualizarSiCorresponde({ cliente, modelo, usuarioId })
          .catch((err) => console.error(`[asistente] perfil ${usuarioId}: ${String(err.message).slice(0, 200)}`));
      } catch (err) {
        const ref = referencia();
        console.error(`[asistente] mensaje ref=${ref} usuario=${usuarioId}: ${err.name}: ${String(err.message).slice(0, 300)}`);
        enviar('error', {
          error: control.signal.aborted
            ? 'La respuesta se detuvo.'
            : `No pude responder en este momento. Intente de nuevo en unos minutos (ref. ${ref}).`,
        });
      }
      return res.end();
    } catch (err) {
      const ref = referencia();
      console.error(`[asistente] mensaje ref=${ref}: ${err.message}`);
      if (!res.headersSent) return res.status(500).json({ ok: false, error: `Ocurrió un error (ref. ${ref}).` });
      return res.end();
    } finally {
      clearTimeout(temporizador);
      enCurso.delete(usuarioId);
    }
  });

  router.get('/api/conversaciones', sesion.requiereSesion, sesion.requiereChat, async (req, res, next) => {
    try { res.json({ ok: true, conversaciones: await historial.listarConversaciones(req.ia.usuarioId) }); } catch (err) { next(err); }
  });

  router.get('/api/conversaciones/:id', sesion.requiereSesion, sesion.requiereChat, async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) return res.status(400).json({ ok: false });
      return res.json({ ok: true, mensajes: await historial.mensajesDeConversacion(req.ia.usuarioId, id) });
    } catch (err) { return next(err); }
  });

  // ── Operaciones propuestas por Logy: solo se ejecutan con este clic del usuario ──────────
  router.post('/api/operaciones/:id/confirmar', sesion.requiereSesion, sesion.requiereCsrf, sesion.requiereChat, async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) return res.status(400).json({ ok: false });
      const r = await operaciones.confirmar({ id, ia: req.ia, ip: ipDe(req) });
      if (r.mensaje) {
        await bitacora.registrar({ usuarioId: req.ia.usuarioId, rol: req.ia.rol, conversacionId: r.conversacionId,
          herramienta: `confirmar:${r.tipo}`, argumentos: { id }, estado: r.ok ? 'ok' : 'error' });
        // Queda en la conversación para que Logy sepa qué pasó en los siguientes turnos.
        if (r.conversacionId) {
          await historial.guardarMensaje({ conversacionId: r.conversacionId, usuarioId: req.ia.usuarioId, rol: 'asistente', texto: r.mensaje });
        }
      }
      return res.json({ ok: r.ok, estado: r.estado, mensaje: r.mensaje, error: r.error });
    } catch (err) { return next(err); }
  });

  router.post('/api/operaciones/:id/cancelar', sesion.requiereSesion, sesion.requiereCsrf, sesion.requiereChat, async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) return res.status(400).json({ ok: false });
      return res.json(await operaciones.cancelar({ id, ia: req.ia }));
    } catch (err) { return next(err); }
  });

  // ── Lo que Logy sabe del usuario (solo el suyo) ─────────────────────────────────────────
  router.get('/api/perfil', sesion.requiereSesion, sesion.requiereChat, async (req, res, next) => {
    try { res.json({ ok: true, habilitado: await perfil.habilitado(), ...(await perfil.verPerfil(req.ia.usuarioId) || { perfil: null }) }); } catch (err) { next(err); }
  });

  router.delete('/api/perfil', sesion.requiereSesion, sesion.requiereCsrf, sesion.requiereChat, async (req, res, next) => {
    try {
      const borrado = await perfil.borrarPerfil(req.ia.usuarioId);
      await bitacora.registrar({ usuarioId: req.ia.usuarioId, rol: req.ia.rol, herramienta: 'olvidar_perfil', argumentos: {}, estado: 'ok' });
      res.json({ ok: true, borrado });
    } catch (err) { next(err); }
  });

  // ── Revisión de fichas ────────────────────────────────────────────────────────────────
  router.get('/admin', (req, res) => res.sendFile(path.join(__dirname, '..', 'views', 'asistente', 'admin.html')));

  router.get('/api/admin/fichas', sesion.requiereSesion, async (req, res, next) => {
    try {
      const areas = await fichasAdmin.areasQueRevisa(req.ia);
      if (!areas.length) return res.status(403).json({ ok: false, error: 'No tiene permiso para revisar fichas.' });
      return res.json({ ok: true, areas, fichas: await fichasAdmin.listarFichas(areas) });
    } catch (err) { return next(err); }
  });

  router.post('/api/admin/fichas/:id/:accion', sesion.requiereSesion, sesion.requiereCsrf, async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) return res.status(400).json({ ok: false, error: 'Ficha no válida.' });
      const r = await fichasAdmin.cambiarEstado(req.ia, id, req.params.accion);
      return res.status(r.ok ? 200 : r.status).json(r);
    } catch (err) { return next(err); }
  });

  // Errores: mensaje genérico con referencia; el detalle solo en el log del servidor.
  router.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    const ref = referencia();
    console.error(`[asistente] ref=${ref} ${req.method} ${req.path}: ${err.message}`);
    if (res.headersSent) return res.end();
    return res.status(500).json({ ok: false, error: `Ocurrió un error (ref. ${ref}).` });
  });

  return router;
}

module.exports = crearRouter();
module.exports.crearRouter = crearRouter;
