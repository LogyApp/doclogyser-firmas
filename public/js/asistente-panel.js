// Panel lateral del Asistente IA. Informativo; las operaciones de asistencia y recibos que Logy
// prepara solo se ejecutan cuando el usuario pulsa Confirmar en la tarjeta.
// Con "Verificación por correo" = SI, ?usuario= solo sirve para mostrar el botón y pedir el enlace
// que llega al correo registrado. Con NO, el líder entra directo con su ?usuario= (el servidor
// solo lo acepta si su rol es de líder). En los dos casos, lo demás usa la cookie de sesión.
(() => {
  if (window.__asistenteIA) return;
  window.__asistenteIA = true;

  const API = '/asistente/api';
  const usuarioPagina = new URLSearchParams(location.search).get('usuario') || '';
  const estado = { sesion: null, conversacionId: null, enviando: false, control: null, reabrir: null };
  const CLAVE_REABRIR = 'logy-reabrir'; // conversación a reabrir después de que Logy cambia de pestaña

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // Markdown mínimo y seguro: primero se escapa TODO el HTML; luego solo negritas, listas,
  // párrafos y enlaces internos (que empiezan por /). Nunca se inserta HTML del modelo.
  function enLinea(texto) {
    return esc(texto)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\[([^\]]+)\]\((\/(?![/\\])[^)\s]*)\)/g, (m, etiqueta, url) => `<a href="${url}">${etiqueta}</a>`);
  }
  function markdown(texto) {
    const lineas = String(texto || '').replace(/\r/g, '').split('\n');
    let html = '';
    let lista = null;
    const cerrar = () => { if (lista) { html += `</${lista}>`; lista = null; } };
    lineas.forEach((linea) => {
      const vineta = linea.match(/^\s*[-*•]\s+(.*)$/);
      const numero = linea.match(/^\s*\d+[.)]\s+(.*)$/);
      if (vineta || numero) {
        const tipo = vineta ? 'ul' : 'ol';
        if (lista !== tipo) { cerrar(); html += `<${tipo}>`; lista = tipo; }
        html += `<li>${enLinea((vineta || numero)[1])}</li>`;
      } else if (!linea.trim()) {
        cerrar();
      } else {
        cerrar();
        html += `<p>${enLinea(linea)}</p>`;
      }
    });
    cerrar();
    return html;
  }

  // Ruta actual sin el parámetro usuario: el modelo no necesita saber quién es.
  function rutaActual() {
    const u = new URL(location.href);
    u.searchParams.delete('usuario');
    return (u.pathname + u.search).slice(0, 300);
  }

  async function api(ruta, opciones = {}) {
    const headers = { ...(opciones.headers || {}) };
    if (opciones.body) headers['Content-Type'] = 'application/json';
    if (estado.sesion && (opciones.method || 'GET') !== 'GET') headers['X-CSRF-Token'] = estado.sesion.csrf;
    return fetch(API + ruta, { credentials: 'same-origin', ...opciones, headers });
  }

  // ── Construcción del panel ─────────────────────────────────────────────────────────────
  let panel; let cuerpo; let pie; let disparador;

  function crearPanel() {
    panel = document.createElement('aside');
    panel.className = 'ia-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Logy, asistente de la plataforma');
    panel.setAttribute('aria-hidden', 'true');
    panel.innerHTML = `
      <div class="ia-cabecera">
        <h2>✦ Logy</h2>
        <button type="button" data-accion="historial" title="Conversaciones anteriores" aria-label="Conversaciones anteriores">🕘</button>
        <button type="button" data-accion="nueva" title="Nueva conversación" aria-label="Nueva conversación">＋</button>
        <button type="button" data-accion="cerrar" title="Cerrar" aria-label="Cerrar Logy">✕</button>
      </div>
      <div class="ia-cuerpo" aria-live="polite"></div>
      <div class="ia-pie"></div>`;
    document.body.appendChild(panel);
    cuerpo = panel.querySelector('.ia-cuerpo');
    pie = panel.querySelector('.ia-pie');
    panel.querySelector('[data-accion="cerrar"]').addEventListener('click', cerrarPanel);
    panel.querySelector('[data-accion="nueva"]').addEventListener('click', () => { estado.conversacionId = null; pintarChat(); });
    panel.querySelector('[data-accion="historial"]').addEventListener('click', pintarHistorial);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && panel.classList.contains('ia-abierto')) cerrarPanel(); });
  }

  // En pantallas anchas la página se corre a la izquierda para dejar el espacio del panel (no lo tapa).
  // Al terminar el movimiento se avisa un 'resize' para que tablas y gráficos se reacomoden.
  function empujarPagina(abierto) {
    document.documentElement.classList.toggle('ia-con-panel', abierto);
    setTimeout(() => window.dispatchEvent(new Event('resize')), 260);
  }

  function abrirPanel() {
    if (!panel) crearPanel();
    empujarPagina(true);
    panel.classList.add('ia-abierto');
    panel.setAttribute('aria-hidden', 'false');
    disparador?.setAttribute('aria-expanded', 'true');
    cargarEstado();
  }

  function cerrarPanel() {
    empujarPagina(false);
    panel.classList.remove('ia-abierto');
    panel.setAttribute('aria-hidden', 'true');
    disparador?.setAttribute('aria-expanded', 'false');
    disparador?.focus();
  }

  function centro(html) {
    cuerpo.innerHTML = `<div class="ia-centro">${html}</div>`;
    pie.innerHTML = '';
  }

  // ¿El asistente pide enlace por correo, o el líder entra directo? Lo decide el servidor
  // (Config_Parametros "Verificación por correo").
  async function verificacionPorCorreo() {
    if (estado.verificacionCorreo == null) {
      const r = await fetch(`${API}/disponible?usuario=${encodeURIComponent(usuarioPagina)}`, { credentials: 'same-origin' });
      estado.verificacionCorreo = r.ok ? (await r.json()).verificacionCorreo !== false : true;
    }
    return estado.verificacionCorreo;
  }

  async function entrarDirecto() {
    const r = await fetch(`${API}/entrar-directo`, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usuario: usuarioPagina }),
    });
    const d = await r.json().catch(() => ({}));
    return r.ok ? null : (d.error || 'No pude activar el asistente.');
  }

  async function cargarEstado(reintento = false) {
    centro('Cargando…');
    try {
      const r = await api('/estado');
      const directo = !(await verificacionPorCorreo());
      if (r.status === 401) {
        estado.sesion = null;
        if (!directo) return pintarActivacion();
        if (reintento) return centro('No pude activar el asistente. Intente de nuevo en unos minutos.');
        const error = await entrarDirecto();
        return error ? centro(`<p>${esc(error)}</p>`) : cargarEstado(true);
      }
      if (!r.ok) throw new Error();
      estado.sesion = await r.json();
      // Entrada directa: si el navegador tenía la sesión de otro usuario, se cambia al de esta página.
      if (directo && !reintento && estado.sesion.usuarioId !== usuarioPagina) {
        const error = await entrarDirecto();
        return error ? centro(`<p>${esc(error)}</p>`) : cargarEstado(true);
      }
      if (!estado.sesion.usaChat) return pintarSoloRevision();
      if (estado.reabrir) return reabrirConversacion(estado.reabrir);
      return pintarChat();
    } catch {
      return centro('No pude conectar con el asistente. Intente de nuevo en unos minutos.');
    }
  }

  function pintarActivacion(mensaje) {
    centro(`<p><strong>Por seguridad</strong>, el asistente se activa con un enlace que le enviamos a su correo registrado en la plataforma.</p>
      ${mensaje ? `<p>${esc(mensaje)}</p>` : ''}
      <button type="button" class="ia-btn" data-accion="activar">Enviarme el enlace</button><br>
      <button type="button" class="ia-btn ia-btn-sec" data-accion="revisar">Ya abrí el enlace</button>`);
    cuerpo.querySelector('[data-accion="activar"]').addEventListener('click', async (e) => {
      e.target.disabled = true;
      try {
        const r = await api('/activar', { method: 'POST', body: JSON.stringify({ usuario: usuarioPagina }) });
        const d = await r.json();
        pintarActivacion(d.mensaje);
      } catch {
        pintarActivacion('No pude enviar el enlace. Intente de nuevo en unos minutos.');
      }
    });
    cuerpo.querySelector('[data-accion="revisar"]').addEventListener('click', cargarEstado);
  }

  // Revisores de fichas sin acceso al chat: no conversan con la IA, solo aprueban fichas.
  function pintarSoloRevision() {
    pie.innerHTML = '';
    centro(`<p>Hola, ${esc(estado.sesion.nombre)}. Su rol no tiene acceso al chat de Logy.</p>
      ${estado.sesion.revisaFichas ? '<p>Usted puede revisar y aprobar las fichas de conocimiento de su área.</p><a class="ia-btn" href="/asistente/admin" target="_blank" rel="noopener">Revisar fichas</a>' : ''}`);
  }

  function pintarChat(mensajesPrevios = []) {
    if (!estado.sesion.usaChat) return pintarSoloRevision();
    cuerpo.innerHTML = '';
    if (!mensajesPrevios.length) {
      agregarMensaje('asistente', estado.sesion.operaciones
        ? `Hola, ${estado.sesion.nombre}. Soy **Logy**, el asistente de la plataforma. Puedo explicarle cómo funciona, consultar información y preparar registros o correcciones de **asistencia** y **recibos**. Nada se guarda hasta que usted pulse **Confirmar**. ¿En qué le ayudo?`
        : `Hola, ${estado.sesion.nombre}. Soy **Logy**, el asistente de la plataforma. Puedo explicarle cómo funciona la plataforma: pantallas, procesos, estados y mensajes de error. Soy **solo informativo**: no registro ni modifico nada. ¿En qué le ayudo?`);
    } else {
      mensajesPrevios.forEach((m) => agregarMensaje(m.rol, m.texto));
    }
    pie.innerHTML = `
      <form class="ia-form">
        <textarea rows="1" maxlength="2000" placeholder="Escriba su pregunta…" aria-label="Pregunta para el asistente"></textarea>
        <button type="submit" class="ia-btn">Enviar</button>
      </form>
      <p class="ia-nota">${estado.sesion.modeloConfigurado ? '' : '⚠ El modelo de IA aún no está configurado. '}${estado.sesion.mensajesRestantes === null ? 'Sin límite diario de mensajes.' : `Le quedan <span data-restantes>${Number(estado.sesion.mensajesRestantes)}</span> mensajes hoy.`}
      ${estado.sesion.aprendizaje ? ' · <a href="#" data-accion="perfil">Lo que Logy sabe de usted</a>' : ''}
      ${estado.sesion.revisaFichas ? ' · <a href="/asistente/admin" target="_blank" rel="noopener">Revisar fichas</a>' : ''}</p>`;
    const enlacePerfil = pie.querySelector('[data-accion="perfil"]');
    if (enlacePerfil) enlacePerfil.addEventListener('click', (e) => { e.preventDefault(); verPerfil(); });
    const form = pie.querySelector('form');
    const area = form.querySelector('textarea');
    area.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
    area.addEventListener('input', () => { area.style.height = 'auto'; area.style.height = `${area.scrollHeight}px`; });
    form.addEventListener('submit', (e) => { e.preventDefault(); if (estado.enviando) detener(); else enviar(area); });
    area.focus();
  }

  function agregarMensaje(rol, texto) {
    const div = document.createElement('div');
    div.className = `ia-msj ia-msj-${rol}`;
    if (rol === 'usuario') div.textContent = texto;
    else if (rol === 'error') div.textContent = texto;
    else div.innerHTML = markdown(texto);
    cuerpo.appendChild(div);
    cuerpo.scrollTop = cuerpo.scrollHeight;
    return div;
  }

  function detener() { estado.control?.abort(); }

  async function enviar(area) {
    const texto = area.value.trim();
    if (!texto) return;
    area.value = '';
    area.style.height = 'auto';
    agregarMensaje('usuario', texto);
    const boton = pie.querySelector('.ia-btn');
    estado.enviando = true;
    boton.textContent = 'Detener';
    estado.control = new AbortController();
    const respuesta = agregarMensaje('asistente', '');
    respuesta.classList.add('ia-escribiendo');
    let acumulado = '';
    let destino = null; // pestaña que Logy pidió abrir (evento 'navegar'); se abre al terminar

    try {
      const r = await api('/mensaje', {
        method: 'POST',
        body: JSON.stringify({ texto, ruta: rutaActual(), conversacionId: estado.conversacionId }),
        signal: estado.control.signal,
      });
      if (r.status === 401) { estado.sesion = null; return pintarActivacion('Su sesión del asistente venció.'); }
      if (!r.ok || !r.body) {
        const d = await r.json().catch(() => ({}));
        respuesta.remove();
        return agregarMensaje('error', d.error || 'No pude responder en este momento.');
      }
      const lector = r.body.getReader();
      const decodificador = new TextDecoder();
      let bufer = '';
      for (;;) {
        const { value, done } = await lector.read();
        if (done) break;
        bufer += decodificador.decode(value, { stream: true });
        let corte;
        while ((corte = bufer.indexOf('\n\n')) >= 0) {
          const bloque = bufer.slice(0, corte);
          bufer = bufer.slice(corte + 2);
          const evento = (bloque.match(/^event: (.*)$/m) || [])[1];
          const datos = JSON.parse((bloque.match(/^data: (.*)$/m) || [])[1] || '{}');
          if (evento === 'inicio') estado.conversacionId = datos.conversacionId;
          else if (evento === 'texto') { acumulado += datos.t; respuesta.innerHTML = markdown(acumulado); cuerpo.scrollTop = cuerpo.scrollHeight; }
          else if (evento === 'fin') { if (estado.sesion.mensajesRestantes !== null) estado.sesion.mensajesRestantes = Math.max(0, estado.sesion.mensajesRestantes - 1); }
          else if (evento === 'error') agregarMensaje('error', datos.error);
          else if (evento === 'navegar') destino = datos;
          else if (evento === 'confirmar') agregarTarjeta(datos);
          else if (evento === 'apariencia') cambiarApariencia(datos);
        }
      }
      if (destino) irA(destino);
    } catch (err) {
      if (err.name === 'AbortError') agregarMensaje('error', 'Respuesta detenida.');
      else agregarMensaje('error', 'Se perdió la conexión con el asistente. Intente de nuevo.');
    } finally {
      respuesta.classList.remove('ia-escribiendo');
      if (!respuesta.textContent.trim()) respuesta.remove();
      estado.enviando = false;
      const b = pie.querySelector('.ia-btn');
      if (b) b.textContent = 'Enviar';
      const restantes = pie.querySelector('[data-restantes]');
      if (restantes && estado.sesion) restantes.textContent = String(estado.sesion.mensajesRestantes);
    }
    return undefined;
  }

  // ── Operaciones: tarjeta con Confirmar / Cancelar ───────────────────────────────────────
  // El servidor guardó la operación como pendiente; solo este clic (con CSRF) la ejecuta.
  function agregarTarjeta({ id, titulo, detalles = [], minutos, peligro = false }) {
    const t = document.createElement('div');
    t.className = peligro ? 'ia-tarjeta ia-tarjeta-peligro' : 'ia-tarjeta';
    t.innerHTML = `<strong>${esc(titulo)}</strong>
      <ul>${detalles.map((d) => `<li>${esc(d)}</li>`).join('')}</ul>
      ${peligro ? '<p class="ia-aviso-peligro">⚠ Esta acción borra información. Revise bien antes de confirmar.</p>' : ''}
      <p class="ia-nota">Nada se ha guardado todavía. Vence en ${Number(minutos) || 10} minutos.</p>
      <div class="ia-tarjeta-acciones">
        <button type="button" class="ia-btn" data-op="confirmar">Confirmar</button>
        <button type="button" class="ia-btn ia-btn-sec" data-op="cancelar">Cancelar</button>
      </div>
      <p class="ia-tarjeta-estado" role="status"></p>`;
    const botones = t.querySelectorAll('button');
    const salida = t.querySelector('.ia-tarjeta-estado');
    const terminar = (clase, msg) => { botones.forEach((b) => { b.disabled = true; }); t.classList.add(clase); salida.textContent = msg; };
    t.querySelector('[data-op="confirmar"]').addEventListener('click', async () => {
      botones.forEach((b) => { b.disabled = true; });
      salida.textContent = 'Ejecutando…';
      try {
        const r = await api(`/operaciones/${Number(id)}/confirmar`, { method: 'POST', body: '{}' });
        const d = await r.json().catch(() => ({}));
        if (d.ok) terminar('ia-tarjeta-ok', '✔ Hecho.');
        else terminar('ia-tarjeta-error', d.error ? `✖ ${d.error}` : '✖ No se pudo completar.');
        if (d.mensaje) agregarMensaje(d.ok ? 'asistente' : 'error', d.mensaje);
      } catch (e) {
        terminar('ia-tarjeta-error', '✖ Se perdió la conexión. Revise en la pantalla si el cambio quedó hecho antes de repetirlo.');
      }
    });
    t.querySelector('[data-op="cancelar"]').addEventListener('click', async () => {
      botones.forEach((b) => { b.disabled = true; });
      await api(`/operaciones/${Number(id)}/cancelar`, { method: 'POST', body: '{}' }).catch(() => null);
      terminar('ia-tarjeta-cancelada', 'Cancelada. No se hizo ningún cambio.');
    });
    cuerpo.appendChild(t);
    cuerpo.scrollTop = cuerpo.scrollHeight;
  }

  // ── Lo que Logy sabe del usuario ─────────────────────────────────────────────────────────
  async function verPerfil() {
    const r = await api('/perfil').catch(() => null);
    const d = r && r.ok ? await r.json() : null;
    if (!d) return agregarMensaje('error', 'No pude leer su perfil en este momento.');
    const p = d.perfil;
    const lista = (titulo, items) => (items && items.length ? `<p><strong>${titulo}</strong></p><ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '');
    const t = document.createElement('div');
    t.className = 'ia-tarjeta';
    t.innerHTML = p
      ? `<strong>Lo que Logy sabe de usted</strong>
        <p>${esc([p.forma_de_trato, p.tono, `detalle ${p.nivel_detalle}`].filter(Boolean).join(' · '))}</p>
        ${lista('Preferencias', p.preferencias)}${lista('Procesos que usa', p.procesos_frecuentes)}
        ${lista('Consultas frecuentes', p.consultas_frecuentes)}${lista('Contexto', p.contexto_util)}
        <p class="ia-nota">Se aprende de sus conversaciones con Logy. Solo usted lo ve. No guarda salarios, salud, cédulas ni datos de otras personas.</p>
        <div class="ia-tarjeta-acciones"><button type="button" class="ia-btn ia-btn-sec" data-op="olvidar">Olvidar todo</button></div>
        <p class="ia-tarjeta-estado" role="status"></p>`
      : `<strong>Lo que Logy sabe de usted</strong><p>Todavía nada: Logy aprende su forma de trabajar a medida que conversan.</p>`;
    const olvidar = t.querySelector('[data-op="olvidar"]');
    if (olvidar) {
      olvidar.addEventListener('click', async () => {
        olvidar.disabled = true;
        const x = await api('/perfil', { method: 'DELETE' }).catch(() => null);
        t.querySelector('.ia-tarjeta-estado').textContent = x && x.ok ? 'Listo: Logy olvidó su perfil y empezará de cero.' : 'No se pudo borrar. Intente de nuevo.';
      });
    }
    cuerpo.appendChild(t);
    cuerpo.scrollTop = cuerpo.scrollHeight;
    return undefined;
  }

  // ── Navegación entre pestañas ─────────────────────────────────────────────────────────────
  // El servidor solo envía direcciones del menú del rol (Maestro_Menu). Aquí además se exige que
  // sea del mismo sitio y se conserva el ?usuario= de la página actual.
  function irA({ url, etiqueta }) {
    const texto = String(url || '');
    if (!texto.startsWith('/') || texto.startsWith('//') || texto.includes('\\')) return;
    const nueva = new URL(texto, location.origin);
    if (nueva.origin !== location.origin) return;
    if (usuarioPagina) nueva.searchParams.set('usuario', usuarioPagina);
    const sinUsuario = (u) => { const c = new URL(u.href); c.searchParams.delete('usuario'); return c.pathname + c.search; };
    if (sinUsuario(nueva) === sinUsuario(new URL(location.href))) return; // ya está en esa pestaña
    agregarMensaje('asistente', `↪ Abriendo **${String(etiqueta || 'la pantalla').replace(/\*/g, '')}**…`);
    try {
      sessionStorage.setItem(CLAVE_REABRIR, JSON.stringify({ conversacionId: estado.conversacionId, t: Date.now() }));
    } catch { /* sin sessionStorage: se abre la pestaña sin reabrir el panel */ }
    setTimeout(() => location.assign(nueva.href), 700);
  }

  async function reabrirConversacion(id) {
    estado.reabrir = null;
    try {
      const m = await (await api(`/conversaciones/${Number(id)}`)).json();
      estado.conversacionId = Number(id);
      return pintarChat(m.mensajes || []);
    } catch {
      return pintarChat();
    }
  }

  async function pintarHistorial() {
    if (!estado.sesion) return;
    if (!estado.sesion.usaChat) { pintarSoloRevision(); return; }
    centro('Cargando conversaciones…');
    try {
      const d = await (await api('/conversaciones')).json();
      if (!d.conversaciones?.length) return centro('Aún no tiene conversaciones guardadas (se conservan 90 días).');
      cuerpo.innerHTML = '<ul class="ia-lista"></ul>';
      const ul = cuerpo.querySelector('ul');
      d.conversaciones.forEach((c) => {
        const li = document.createElement('li');
        li.innerHTML = `<button type="button">${esc(c.titulo || 'Conversación')}<small>${esc(new Date(c.actualizado).toLocaleString('es-CO'))}</small></button>`;
        li.querySelector('button').addEventListener('click', async () => {
          const m = await (await api(`/conversaciones/${Number(c.id)}`)).json();
          estado.conversacionId = Number(c.id);
          pintarChat(m.mensajes || []);
        });
        ul.appendChild(li);
      });
      pie.innerHTML = '';
    } catch {
      centro('No pude cargar las conversaciones.');
    }
    return undefined;
  }

  // ── Botón de apertura: en la barra lateral si existe; si no, pestaña fija a la derecha ──
  function crearDisparador() {
    if (!document.querySelector('link[data-asistente-ia]')) {
      const css = document.createElement('link');
      css.rel = 'stylesheet'; css.href = '/css/asistente-panel.css?v=20261216e'; css.dataset.asistenteIa = 'true';
      document.head.appendChild(css);
    }
    disparador = document.createElement('button');
    disparador.type = 'button';
    disparador.className = 'ia-trigger';
    disparador.innerHTML = '<span aria-hidden="true">✦</span> Logy';
    disparador.setAttribute('aria-expanded', 'false');
    disparador.addEventListener('click', () => (panel?.classList.contains('ia-abierto') ? cerrarPanel() : abrirPanel()));
    const sidebar = document.querySelector('.sidebar');
    const nav = sidebar?.querySelector('.nav-list');
    if (nav) nav.parentNode.insertBefore(disparador, nav);
    else { disparador.classList.add('ia-trigger-flotante'); document.body.appendChild(disparador); }
  }

  // ── Apariencia del panel (la cambia Logy a pedido del usuario) ────────────────────────────
  // Se guarda en este navegador por usuario. Solo se aplican valores con formato válido.
  const claveApariencia = () => `logy-apariencia:${String((estado.sesion && estado.sesion.usuarioId) || usuarioPagina).toLowerCase()}`;
  const HEX = /^#[0-9A-F]{6}$/i;

  function pintarApariencia(a) {
    const raiz = document.documentElement;
    raiz.style.removeProperty('--ia-primario');
    raiz.style.removeProperty('--ia-sobre-primario');
    raiz.removeAttribute('data-ia-modo');
    if (!a) return;
    if (HEX.test(a.primario || '') && HEX.test(a.sobrePrimario || '')) {
      raiz.style.setProperty('--ia-primario', a.primario);
      raiz.style.setProperty('--ia-sobre-primario', a.sobrePrimario);
    }
    if (a.modo === 'claro' || a.modo === 'oscuro') raiz.setAttribute('data-ia-modo', a.modo);
  }

  function leerApariencia() {
    try { return JSON.parse(localStorage.getItem(claveApariencia()) || 'null'); } catch { return null; }
  }

  function cambiarApariencia(cambio) {
    let nueva = null;
    if (!cambio.restablecer) {
      nueva = { ...(leerApariencia() || {}) };
      if (cambio.primario) Object.assign(nueva, { primario: cambio.primario, sobrePrimario: cambio.sobrePrimario });
      if (cambio.modo) nueva.modo = cambio.modo;
    }
    try {
      if (nueva) localStorage.setItem(claveApariencia(), JSON.stringify(nueva));
      else localStorage.removeItem(claveApariencia());
    } catch { /* sin almacenamiento: se aplica solo en esta página */ }
    pintarApariencia(nueva);
  }

  async function iniciar() {
    pintarApariencia(leerApariencia());
    try {
      const r = await fetch(`${API}/disponible?usuario=${encodeURIComponent(usuarioPagina)}`, { credentials: 'same-origin' });
      if (!r.ok) return; // la ruta /asistente no está activa en este servidor
      const d = await r.json();
      if (d.disponible) {
        crearDisparador();
        // Si Logy acaba de traer al usuario a esta pestaña, el panel se vuelve a abrir con la conversación.
        let pendiente = null;
        try {
          pendiente = JSON.parse(sessionStorage.getItem(CLAVE_REABRIR) || 'null');
          sessionStorage.removeItem(CLAVE_REABRIR);
        } catch { pendiente = null; }
        if (pendiente && Date.now() - Number(pendiente.t) < 2 * 60 * 1000 && Number.isInteger(pendiente.conversacionId)) {
          estado.reabrir = pendiente.conversacionId;
          abrirPanel();
        }
      }
    } catch { /* sin asistente: la plataforma sigue igual */ }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar, { once: true });
  else iniciar();
})();
