const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('migración Maestro_Menu para Facturación Reportes existe y define accesos 1, 2 y 3', () => {
  const migPath = path.join(__dirname, '..', 'migraciones', '2026-11-30_maestro_menu_facturacion_reportes.sql');
  assert.ok(fs.existsSync(migPath), 'El archivo de migración debe existir');
  const sql = fs.readFileSync(migPath, 'utf8');

  assert.match(sql, /INSERT INTO Maestro_Menu/i);
  assert.match(sql, /'facturacion'/);
  assert.match(sql, /'Reportes'/);
  assert.match(sql, /Acceso.*1/s);
  assert.match(sql, /Acceso.*2/s);
  assert.match(sql, /Acceso.*3/s);
});

test('backend facturacion expone endpoint GET /api/resumen/reportes con control de acceso por rol', () => {
  const routeFile = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'facturacion.js'), 'utf8');

  // 1. Carga de permisos y tabs de resumen en GET /
  assert.match(routeFile, /'Reportes'/);
  assert.match(routeFile, /accesoPestanaResumen\s*=\s*accesoResumen\s*\|\|\s*accesoReportes/);
  assert.match(routeFile, /resumen:\s*resumenAcceso\(accesoPestanaResumen\)/);
  assert.match(routeFile, /resumen_diario:\s*resumenAcceso\(accesoResumen\)/);
  assert.match(routeFile, /resumen_reportes:\s*resumenAcceso\(accesoReportes\s*\|\|\s*accesoResumen\)/);

  // 2. Definición del endpoint /api/resumen/reportes
  assert.match(routeFile, /router\.get\('\/api\/resumen\/reportes'/);
  assert.match(routeFile, /computarAccesoFacturacion\(usuario,\s*'Reportes'\)/);
  assert.match(routeFile, /Data_Studio\s+IS\s+NOT\s+NULL/i);
  assert.match(routeFile, /REGIONAL\s*!=\s*'INACTIVO'/i);
  assert.match(routeFile, /acceso\.operacionesFiltro/);
});

test('frontend facturacion index.html incluye estilos de subpestañas y tarjetas Looker Studio', () => {
  const htmlIndex = fs.readFileSync(path.join(__dirname, '..', 'src', 'views', 'facturacion', 'index.html'), 'utf8');

  // 1. Clases CSS compartidas para subpestañas
  assert.match(htmlIndex, /\.resumen-subtabs/);
  assert.match(htmlIndex, /\.resumen-subtab-btn/);
  assert.match(htmlIndex, /\.resumen-subtab-count/);

  // 2. Estilos para tarjetas Looker
  assert.match(htmlIndex, /\.looker-grid/);
  assert.match(htmlIndex, /\.looker-card/);
  assert.match(htmlIndex, /\.looker-badge-cat/);
  assert.match(htmlIndex, /\.looker-btn/);
  assert.match(htmlIndex, /\.looker-chip/);

  // 3. Sincronización de URL y estado de subpestaña Resumen
  assert.match(htmlIndex, /activeSubTabResumen/);
  assert.match(htmlIndex, /inicializarResumenFacturacion\(activeSubTabResumen\)/);
});

test('frontend facturacion-resumen.js gestiona subpestañas y renderizado de reportes Looker', () => {
  const jsResumen = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'facturacion-resumen.js'), 'utf8');

  // 1. Barra de subpestañas
  assert.match(jsResumen, /id="subtab-btn-res-diario"/);
  assert.match(jsResumen, /id="subtab-btn-res-reportes"/);
  assert.match(jsResumen, /id="subtab-content-res-diario"/);
  assert.match(jsResumen, /id="subtab-content-res-reportes"/);

  // 2. Funciones de navegación
  assert.match(jsResumen, /window\.switchSubTabResumen\s*=/);
  assert.match(jsResumen, /subTabsResumenPermitidas/);

  // 3. Consulta y renderizado de reportes Looker
  assert.match(jsResumen, /\/facturacion\/api\/resumen\/reportes/);
  assert.match(jsResumen, /CATEGORIAS_LOOKER/);
  assert.match(jsResumen, /clasificarCategoriaLooker/);
  assert.match(jsResumen, /looker-card/);
  assert.match(jsResumen, /window\.abrirReporteLooker\s*=/);
});
