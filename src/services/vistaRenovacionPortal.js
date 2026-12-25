function esc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function generarHtmlRenovacionPortal({ nombre, renovacion, seleccion, sst, siguiente }) {
  const documentos = [...seleccion, ...sst];
  const firmados = documentos.filter((d) => d.firmado).length;
  const pendientes = documentos.filter((d) => !d.firmado).length;
  const lista = (titulo, docs) => !docs.length ? '' : `<section class="card"><h2>${esc(titulo)}</h2><ul>${docs.map((d) => `<li>
    <span>${esc(d.nombre)}</span><span class="estado ${d.firmado ? 'firmado' : 'pendiente'}">${d.firmado ? '✓ Firmado' : 'Pendiente'}</span>
  </li>`).join('')}</ul></section>`;
  return `<!doctype html><html lang="es"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Renovación de documentos | Logyser</title>
    <link rel="stylesheet" href="/css/theme-tokens.css?v=4">
    <link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&display=swap" rel="stylesheet">
    <style>
      * { box-sizing: border-box; } body { margin: 0; background: var(--bg); color: var(--text); font-family: var(--font-base); }
      main { max-width: 760px; margin: auto; padding: 24px 16px 48px; } img { height: 58px; max-width: 190px; object-fit: contain; margin: 0 0 20px; }
      .card { padding: 22px; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--card-bg); box-shadow: var(--shadow-sm); margin-bottom: 16px; }
      h1 { margin: 6px 0; font-size: 28px; } h2 { font-size: 17px; margin: 0 0 12px; } p { color: var(--text-muted); line-height: 1.55; margin: 8px 0; }
      .etiqueta { color: var(--primary); font-size: 13px; font-weight: 800; text-transform: uppercase; } .progreso { color: var(--text); font-weight: 700; }
      ul { list-style: none; padding: 0; margin: 0; } li { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 13px 0; border-top: 1px solid var(--border); font-size: 15px; }
      .estado { font-size: 12px; font-weight: 700; white-space: nowrap; padding: 5px 10px; border-radius: var(--radius-sm); }
      .firmado { color: var(--success-dark); background: var(--success-soft); } .pendiente { color: var(--warning-dark); background: var(--warning-soft); }
      .accion { display: flex; min-height: 52px; align-items: center; justify-content: space-between; gap: 12px; margin-top: 18px; padding: 14px 18px; border-radius: var(--radius-md); color: var(--accent-contrast); background: var(--accent); font-weight: 800; text-decoration: none; }
      .accion:focus-visible { outline: none; box-shadow: var(--focus-ring); } .accion span:last-child { font-size: 24px; } .completo { color: var(--success-dark); }
      @media (max-width: 500px) { .card { padding: 18px; } h1 { font-size: 24px; } }
    </style></head><body><main>
      <img src="https://storage.googleapis.com/logyser-recibo-public/logo.png" alt="Logyser">
      <section class="card"><span class="etiqueta">${renovacion ? 'Renovación de documentos' : 'Documentos pendientes'}</span><h1>¡Hola, ${esc(nombre)}!</h1>
        ${renovacion ? `<p>${esc(renovacion)}</p>` : ''}
        <p>Revisa y firma tus documentos en un solo recorrido. Si tienes documentos SST habilitados, continuarás con ellos después de los de Selección.</p>
        <p class="progreso">${firmados} de ${documentos.length} firmados</p>
        ${pendientes ? `<a class="accion" href="${esc(siguiente)}"><span>✍️ Firmar mis documentos</span><span>→</span></a>` : `<h2 class="completo">✓ No tienes documentos pendientes</h2>`}
      </section>
      ${lista('Firmar mis documentos', seleccion)}${lista('Documentos SST', sst)}
    </main></body></html>`;
}

module.exports = { generarHtmlRenovacionPortal };
