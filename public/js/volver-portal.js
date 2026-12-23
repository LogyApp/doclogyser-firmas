// Páginas de firma de SST abiertas desde el portal del aspirante o trabajador
// (services/docSstPortal.js): al terminar se vuelve al portal general o se avanza al siguiente documento de
// renovación. El servidor solo incluye este script cuando el enlace viene del portal; SST queda como siempre.
(function () {
  const url = window.VOLVER_PORTAL;
  if (!url) return;
  const PANELES = ['panelExito', 'panelResultado', 'panel-exito'];
  let continuando = false;

  function agregar(panel) {
    if (!panel || panel.querySelector('.volver-portal') || getComputedStyle(panel).display === 'none') return;
    const a = document.createElement('a');
    a.className = 'volver-portal';
    a.href = url;
    a.textContent = window.RENOVACION_PORTAL ? 'Continuar con mi renovación →' : '← Volver a mi portal';
    a.style.cssText = 'display:inline-block;margin-top:18px;padding:12px 22px;border-radius:12px;background:#ea580c;color:#fff;font-weight:800;text-decoration:none;font-size:15px';
    const p = document.createElement('p');
    p.style.cssText = 'margin:12px 0 0;font-size:13px;color:#64748b';
    p.textContent = window.RENOVACION_PORTAL ? 'Continuaremos con los demás documentos habilitados.' : 'Desde su portal puede abrir y firmar los demás documentos.';
    panel.appendChild(a);
    panel.appendChild(p);
    if (window.RENOVACION_PORTAL && !continuando) {
      continuando = true;
      setTimeout(() => { window.location.href = url; }, 1800);
    }
  }

  function revisar() { PANELES.forEach(id => agregar(document.getElementById(id))); }

  const obs = new MutationObserver(revisar);
  PANELES.forEach(id => {
    const el = document.getElementById(id);
    if (el) obs.observe(el, { attributes: true, attributeFilter: ['style', 'class'], childList: true });
  });
  revisar();
})();
