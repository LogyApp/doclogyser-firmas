const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer');

const leer = (archivo) => fs.readFileSync(path.join(__dirname, '..', archivo), 'utf8');
const html = leer('src/views/sst/index.html');
const estilos = html.match(/<style>([\s\S]*?)<\/style>/)[1];
const barra = html.match(/<div class="subtabs-bar sst-docinicial-bar"[\s\S]*?<div id="pane-aro"/)[0].replace('<div id="pane-aro"', '');
const css = leer('public/css/sst-recordatorios.css');
const tema = leer('public/css/theme-tokens.css');

test('la barra mantiene seis pestañas accesibles y separa la acción del tablist', () => {
  assert.equal((barra.match(/role="tab"/g) || []).length, 6);
  assert.match(barra, /<div class="sst-docinicial-tabs" role="tablist"[\s\S]*Compromisos SST[\s\S]*<\/div>\s*<button[^>]+id="sst-btn-recordatorios"/);
  assert.match(html, /sst-recordatorios\.css\?v=2/);
});

test('en móvil todas las pestañas y el botón entran en pantalla, sin recortar el último', { skip: !fs.existsSync(puppeteer.executablePath()) }, async () => {
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] });
  try {
    const page = await browser.newPage();
    for (const ancho of [360, 390, 768]) {
      await page.setViewport({ width: ancho, height: 850 });
      await page.setContent(`<html><head><style>${tema}</style><style>${estilos}</style><style>${css}</style></head><body><div style="padding:6px">${barra.replace('id="sst-btn-recordatorios" hidden', 'id="sst-btn-recordatorios"')}</div></body></html>`);
      const medidas = await page.evaluate(() => {
        const rect = (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, ancho: r.width, alto: r.height, derecha: r.right, abajo: r.bottom }; };
        const tabs = [...document.querySelectorAll('.sst-docinicial-tabs button')];
        return { viewport: innerWidth, contenedor: rect(document.querySelector('.sst-docinicial-bar')),
          tabs: tabs.map(rect), boton: rect(document.querySelector('#sst-btn-recordatorios')),
          columnas: getComputedStyle(document.querySelector('.sst-docinicial-tabs')).gridTemplateColumns.split(' ').length };
      });
      assert.equal(medidas.tabs.length, 6);
      assert.equal(medidas.columnas, ancho <= 600 ? 2 : 3);
      assert.ok(medidas.boton.y >= Math.max(...medidas.tabs.map((t) => t.abajo)));
      assert.ok(medidas.boton.ancho >= medidas.contenedor.ancho - 2);
      assert.ok(medidas.boton.alto >= 44);
      for (const t of [...medidas.tabs, medidas.boton]) {
        assert.ok(t.x >= 0 && t.derecha <= medidas.viewport, `${ancho}px: ${JSON.stringify(t)}`);
        assert.ok(t.alto >= 44);
      }
    }
    await page.setViewport({ width: 1280, height: 850 });
    await page.setContent(`<html><head><style>${tema}</style><style>${estilos}</style><style>${css}</style></head><body><div style="padding:6px">${barra.replace('id="sst-btn-recordatorios" hidden', 'id="sst-btn-recordatorios"')}</div></body></html>`);
    const escritorio = await page.evaluate(() => {
      const tabs = document.querySelector('.sst-docinicial-tabs').getBoundingClientRect();
      const boton = document.querySelector('#sst-btn-recordatorios').getBoundingClientRect();
      return { tabs: tabs.right, boton: boton.left, ancho: innerWidth };
    });
    assert.ok(escritorio.boton >= escritorio.tabs);
    assert.ok(escritorio.boton < escritorio.ancho);
  } finally { await browser.close(); }
});
