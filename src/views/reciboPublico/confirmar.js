const { esc, formatPrice } = require('./helpers');

// Pantalla pública que se muestra ANTES del recibo provisional RECAUDO: el cliente confirma sus datos de
// facturación o los corrige (src/services/confirmacionRecibo.js). Al confirmar o enviar la corrección,
// la página se recarga y muestra el recibo con el sello de confirmación.
function renderConfirmar({ idRecibo, datos, config }) {
  const politica = config.urlPolitica
    ? ` <a href="${esc(config.urlPolitica)}" target="_blank" rel="noopener">Ver política de tratamiento de datos</a>.`
    : '';
  const fila = (etiqueta, valor) => `<div class="dato"><span>${etiqueta}</span><strong>${esc(valor) || '<em>Sin dato</em>'}</strong></div>`;

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>Confirma tus datos - Logyser</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&display=swap">
  <link rel="stylesheet" href="/css/theme-tokens.css?v=2">
  <style>
    body { margin: 0; background: var(--bg); color: var(--text); font-family: var(--font-base); }
    .wrap { max-width: 560px; margin: 0 auto; padding: 16px; }
    .card { background: var(--card-bg); border: 1px solid var(--border); border-radius: var(--radius-lg); box-shadow: var(--shadow-sm); padding: 20px; }
    .logo { display: block; width: 150px; height: auto; margin: 4px auto 14px; }
    h1 { font-size: 1.25rem; margin: 0 0 6px; color: var(--primary); text-align: center; }
    .sub { text-align: center; color: var(--text-muted); margin: 0 0 16px; font-size: .95rem; }
    .recibo { text-align: center; font-weight: 700; margin-bottom: 14px; }
    .dato { display: flex; justify-content: space-between; gap: 12px; padding: 11px 0; border-top: 1px solid var(--border); font-size: 1rem; }
    .dato span { color: var(--text-muted); }
    .dato strong { text-align: right; word-break: break-word; }
    .dato em { color: var(--danger); font-style: normal; }
    .declaracion { margin: 16px 0 10px; padding: 12px 14px; background: var(--bg-elevated); border-left: 4px solid var(--primary); border-radius: var(--radius-sm); font-size: .95rem; line-height: 1.45; }
    .check { display: flex; gap: 10px; align-items: flex-start; margin: 12px 0; font-size: .95rem; line-height: 1.4; cursor: pointer; }
    .check input { width: 22px; height: 22px; flex: none; margin-top: 1px; }
    .btn { display: block; width: 100%; min-height: 48px; border: 0; border-radius: var(--radius-md); font: inherit; font-weight: 700; font-size: 1rem; cursor: pointer; margin-top: 10px; transition: var(--transition); }
    .btn:disabled { opacity: .6; cursor: wait; }
    .btn-ok { background: var(--success); color: #fff; }
    .btn-sec { background: var(--card-bg); color: var(--primary); border: 2px solid var(--primary); }
    .btn-link { background: none; color: var(--text-muted); text-decoration: underline; min-height: 44px; }
    label.campo { display: block; font-weight: 600; margin: 12px 0 4px; font-size: .95rem; }
    input.ctl { width: 100%; box-sizing: border-box; font: inherit; font-size: 16px; padding: 12px; border: 1px solid var(--border-strong, var(--border)); border-radius: var(--radius-sm); background: var(--card-bg); color: var(--text); }
    input.ctl:focus { outline: none; box-shadow: var(--focus-ring); }
    .ayuda { color: var(--text-muted); font-size: .85rem; margin-top: 3px; }
    .error { display: none; margin-top: 12px; padding: 10px 12px; border-radius: var(--radius-sm); background: var(--danger-soft); color: var(--danger-dark, var(--danger)); font-weight: 600; }
    #formCorregir { display: none; }
    .pie { text-align: center; color: var(--text-muted); font-size: .8rem; margin-top: 14px; }
  </style>
</head>
<body>
<div class="wrap">
  <div class="card">
    <img class="logo" src="https://storage.googleapis.com/logyser-recibo-public/logo.png" alt="Logyser">
    <h1>Confirma tus datos de facturación</h1>
    <p class="sub">Antes de ver tu recibo, revisa que estos datos sean correctos. Con ellos se expedirá tu factura electrónica.</p>
    <div class="recibo">Recibo ${esc(datos.consecutivo)} · ${formatPrice(datos.total)}</div>

    <div id="vistaDatos">
      ${fila('Nit / CC', datos.nit)}
      ${fila('Nombre o razón social', datos.nombre)}
      ${fila('Correo para la factura', datos.correo)}
      ${fila('Teléfono', datos.telefono)}
      ${datos.placa ? fila('Placa', datos.placa) : ''}
    </div>

    <form id="formCorregir" novalidate>
      <label class="campo" for="cNit">Nit o cédula</label>
      <input class="ctl" id="cNit" inputmode="numeric" autocomplete="off" value="${esc(datos.nit)}">
      <div class="ayuda">Solo números, sin dígito de verificación.</div>
      <label class="campo" for="cNombre">Nombre o razón social</label>
      <input class="ctl" id="cNombre" autocomplete="name" value="${esc(datos.nombre)}">
      <label class="campo" for="cCorreo">Correo para recibir la factura</label>
      <input class="ctl" id="cCorreo" type="email" inputmode="email" autocomplete="email" value="${esc(datos.correo)}">
      <label class="campo" for="cTelefono">Teléfono</label>
      <input class="ctl" id="cTelefono" type="tel" inputmode="tel" autocomplete="tel" value="${esc(datos.telefono)}">
    </form>

    <div class="declaracion">${esc(config.texto)}</div>
    <label class="check"><input type="checkbox" id="chkDatos"> <span>${esc(config.textoDatos)}${politica}</span></label>

    <div class="error" id="error"></div>

    <div id="accionesConfirmar">
      <button type="button" class="btn btn-ok" id="btnSi">Sí, mis datos son correctos</button>
      <button type="button" class="btn btn-sec" id="btnNo">No, quiero corregirlos</button>
    </div>
    <div id="accionesCorregir" style="display:none">
      <button type="button" class="btn btn-ok" id="btnEnviar">Enviar datos corregidos</button>
      <button type="button" class="btn btn-link" id="btnVolver">Volver sin corregir</button>
    </div>
  </div>
  <p class="pie">LOG&amp;SER S.A.S · Al aceptar se guarda la fecha, la hora y el dispositivo como constancia de tu confirmación.</p>
</div>

<script>
  (function () {
    var ID = ${JSON.stringify(String(idRecibo))};
    var $ = function (id) { return document.getElementById(id); };
    function error(msg) { var e = $('error'); e.textContent = msg; e.style.display = msg ? 'block' : 'none'; }
    function modoCorregir(si) {
      $('vistaDatos').style.display = si ? 'none' : '';
      $('formCorregir').style.display = si ? 'block' : 'none';
      $('accionesConfirmar').style.display = si ? 'none' : '';
      $('accionesCorregir').style.display = si ? '' : 'none';
      error('');
      if (si) $('cNit').focus();
    }
    function enviar(cuerpo, btn) {
      if (!$('chkDatos').checked) { error('Para continuar debes aceptar la autorización de tratamiento de datos.'); return; }
      cuerpo.autorizaDatos = true;
      btn.disabled = true;
      error('');
      fetch('/recibo/' + encodeURIComponent(ID) + '/confirmar', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo)
      }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
        .then(function (x) {
          if (!x.ok) throw new Error(x.d && x.d.error || 'No se pudo guardar. Intenta de nuevo.');
          window.location.reload();
        })
        .catch(function (e) { error(e.message); btn.disabled = false; });
    }
    $('btnSi').addEventListener('click', function () { enviar({ accion: 'confirmar' }, this); });
    $('btnNo').addEventListener('click', function () { modoCorregir(true); });
    $('btnVolver').addEventListener('click', function () { modoCorregir(false); });
    $('btnEnviar').addEventListener('click', function () {
      enviar({ accion: 'corregir', nit: $('cNit').value, nombre: $('cNombre').value, correo: $('cCorreo').value, telefono: $('cTelefono').value }, this);
    });
  })();
</script>
</body>
</html>`;
}

module.exports = { renderConfirmar };
