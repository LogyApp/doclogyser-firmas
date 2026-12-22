// Apariencia del panel de Logy: el usuario le pide a Logy otro color o modo (claro/oscuro) y ella
// lo cambia con la herramienta cambiar_apariencia. Solo afecta el panel de ese usuario en su
// navegador: no toca datos, permisos ni la apariencia de la plataforma.
// El servidor valida el valor (lista de colores o #RRGGBB) y calcula el color del texto para que
// siempre se pueda leer; el navegador solo aplica lo que llega validado.
const config = require('./config');

const CORPORATIVO = '#1B2A5E';
const COLORES = {
  corporativo: CORPORATIVO, azul: '#1d4ed8', 'azul claro': '#0284c7', celeste: '#0ea5e9', turquesa: '#0d9488',
  verde: '#15803d', 'verde claro': '#16a34a', lima: '#65a30d', amarillo: '#ca8a04', dorado: '#b45309',
  naranja: '#ea580c', rojo: '#b91c1c', vinotinto: '#7f1d1d', rosado: '#db2777', fucsia: '#c026d3',
  morado: '#7e22ce', lila: '#8b5cf6', cafe: '#78350f', gris: '#4b5563', negro: '#111827',
};
const MODOS = ['claro', 'oscuro', 'automatico'];

async function habilitada() {
  return config.esSi(await config.parametro('Acceso', 'Logy puede cambiar su apariencia'));
}

const normalizar = (v) => String(v == null ? '' : v).normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

function resolverColor(valor) {
  const v = normalizar(valor);
  if (!v) return null;
  if (COLORES[v]) return COLORES[v].toUpperCase();
  const hex = v.match(/^#?([0-9a-f]{6}|[0-9a-f]{3})$/);
  if (!hex) return undefined; // inválido
  const h = hex[1].length === 3 ? hex[1].split('').map((c) => c + c).join('') : hex[1];
  return `#${h.toUpperCase()}`;
}

// Luminancia relativa (WCAG) para escoger texto blanco o casi negro sobre el color principal.
function luminancia(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contraste(a, b) {
  const [x, y] = [luminancia(a), luminancia(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

function textoSobre(hex) {
  return contraste(hex, '#FFFFFF') >= contraste(hex, '#111827') ? '#FFFFFF' : '#111827';
}

// Devuelve { error } o { apariencia } lista para el navegador.
function validar(args = {}) {
  if (args.restablecer === true || normalizar(args.restablecer) === 'true') {
    return { apariencia: { restablecer: true }, descripcion: 'apariencia original (azul corporativo, modo automático)' };
  }
  const color = resolverColor(args.color);
  if (color === undefined) {
    return { error: `Color no reconocido. Use un nombre (${Object.keys(COLORES).join(', ')}) o un código #RRGGBB.` };
  }
  const modo = args.modo ? normalizar(args.modo) : null;
  if (modo && !MODOS.includes(modo)) return { error: 'El modo debe ser claro, oscuro o automatico.' };
  if (!color && !modo) return { error: 'Indique un color, un modo (claro u oscuro) o restablecer.' };
  const apariencia = {};
  if (color) Object.assign(apariencia, { primario: color, sobrePrimario: textoSobre(color) });
  if (modo) apariencia.modo = modo;
  const partes = [color && `color ${color}`, modo && `modo ${modo}`].filter(Boolean);
  return { apariencia, descripcion: partes.join(' y ') };
}

const CAMBIAR_APARIENCIA = {
  name: 'cambiar_apariencia',
  description: 'Cambia el color principal y/o el modo (claro u oscuro) del panel de Logy para este usuario. Solo cambia cómo se ve el chat; no modifica datos ni la plataforma.',
  parameters: {
    type: 'OBJECT',
    properties: {
      color: { type: 'STRING', description: `Nombre (${Object.keys(COLORES).join(', ')}) o código #RRGGBB.` },
      modo: { type: 'STRING', enum: MODOS },
      restablecer: { type: 'BOOLEAN', description: 'true para volver a la apariencia original.' },
    },
  },
};

module.exports = { CAMBIAR_APARIENCIA, validar, habilitada, resolverColor, textoSobre, COLORES };
