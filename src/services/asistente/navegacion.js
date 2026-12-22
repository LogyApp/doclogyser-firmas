// Navegación entre pestañas: Logy puede abrirle al usuario una pantalla de la plataforma.
// Solo puede ir a las pestañas que el rol del usuario tiene en Maestro_Menu (las mismas del menú),
// y el servidor valida la dirección exacta: el modelo no puede inventar ni armar direcciones.
// No modifica datos: solo cambia la página que está viendo el usuario.
const { menuDelRol } = require('../maestroMenu');
const config = require('./config');

// Quita el parámetro usuario (lo pone el navegador con el de la página actual) y ordena la dirección.
function normalizarUrl(url) {
  const texto = String(url || '').trim();
  if (!texto.startsWith('/') || texto.startsWith('//') || texto.includes('\\')) return null;
  try {
    const u = new URL(texto, 'http://plataforma.local');
    if (u.origin !== 'http://plataforma.local') return null;
    u.searchParams.delete('usuario');
    return `${u.pathname}${u.search}`;
  } catch {
    return null;
  }
}

async function navegacionHabilitada() {
  return config.esSi(await config.parametro('Acceso', 'Navegación entre pestañas'));
}

// [{ modulo, etiqueta, url }] de las pestañas que ve el rol. Vacío si la navegación está apagada.
async function pantallasDelRol(rol, leerMenu = menuDelRol) {
  if (!(await navegacionHabilitada())) return [];
  const grupos = await leerMenu(rol);
  const vistas = new Set();
  const pantallas = [];
  grupos.forEach((g) => g.items.forEach((item) => {
    const url = normalizarUrl(item.url);
    if (!url || vistas.has(url)) return;
    vistas.add(url);
    pantallas.push({ modulo: g.nombre || g.modulo, etiqueta: item.etiqueta, url });
  }));
  return pantallas;
}

// Devuelve la pantalla permitida que corresponde a la dirección pedida, o null.
function validarDestino(url, pantallas) {
  const buscada = normalizarUrl(url);
  if (!buscada) return null;
  return pantallas.find((p) => p.url === buscada) || null;
}

module.exports = { pantallasDelRol, validarDestino, normalizarUrl, navegacionHabilitada };
