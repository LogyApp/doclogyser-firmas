const { poolLectura } = require('./db');

// Parámetros del asistente: Config_Parametros con Modulo = 'asistente'.
// Si una fila no existe se usa el valor por defecto (el asistente queda apagado por defecto).
const POR_DEFECTO = {
  'Gobierno|Asistente habilitado': 'NO',
  'Gobierno|Consultas de datos habilitadas': 'NO',
  'Acceso|Roles con acceso al asistente': 'Lider, Lider 1, Lider 2, Lider 3',
  'Acceso|Usuarios piloto': '',
  'Acceso|Verificación por correo': 'SI',
  'Datos|Habilitar salud': 'NO',
  'Limites|Mensajes por dia': '60',
  'Limites|Filas por consulta': '50',
  'Limites|Tope mensual USD': '100',
  'Modelo|Modelo Gemini': 'gemini-3.5-flash',
  'Sistema|Acceso global para Sistema': 'NO',
  'Acceso|Navegación entre pestañas': 'NO',
  'Sistema|Filas por consulta global': '200',
  'Personalizacion|Aprendizaje por usuario': 'NO',
  'Personalizacion|Mensajes entre actualizaciones del perfil': '4',
  'Operaciones|Operaciones habilitadas': 'NO',
  'Operaciones|Minutos para confirmar': '10',
  'Acceso|Logy puede cambiar su apariencia': 'NO',
  'Limites|Roles sin límite de mensajes': '',
};

const CACHE_MS = 60 * 1000;
let cache = null;
let cacheEn = 0;

function normalizar(valor) {
  return String(valor == null ? '' : valor).normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
}

function lista(texto) {
  return String(texto == null ? '' : texto).split(',').map((s) => s.trim()).filter(Boolean);
}

function esSi(valor) {
  return ['si', 'true', '1', 'yes'].includes(normalizar(valor));
}

async function leerParametros() {
  if (cache && Date.now() - cacheEn < CACHE_MS) return cache;
  const valores = { ...POR_DEFECTO };
  const [rows] = await poolLectura().execute(
    "SELECT Seccion, Concepto, Parametro FROM Config_Parametros WHERE Modulo = 'asistente'"
  );
  rows.forEach((r) => { valores[`${r.Seccion}|${r.Concepto}`] = r.Parametro == null ? '' : String(r.Parametro); });
  cache = valores;
  cacheEn = Date.now();
  return valores;
}

function limpiarCache() {
  cache = null;
}

async function parametro(seccion, concepto) {
  const valores = await leerParametros();
  return valores[`${seccion}|${concepto}`] ?? '';
}

async function numero(seccion, concepto) {
  const n = parseInt(await parametro(seccion, concepto), 10);
  const defecto = parseInt(POR_DEFECTO[`${seccion}|${concepto}`], 10);
  return Number.isFinite(n) && n > 0 ? n : defecto;
}

async function asistenteHabilitado() {
  return esSi(await parametro('Gobierno', 'Asistente habilitado'));
}

// Solo los roles de la lista usan el chat (por defecto, los líderes de operación).
// "Todos" (o "*") en la lista: cualquier usuario con un rol asignado.
async function rolConAcceso(rol) {
  const buscado = normalizar(rol);
  if (!buscado) return false;
  const roles = lista(await parametro('Acceso', 'Roles con acceso al asistente')).map(normalizar);
  return roles.includes('todos') || roles.includes('*') || roles.includes(buscado);
}

// Lista piloto opcional: si tiene usuarios, solo ellos (dentro de los roles permitidos) usan el chat.
// Vacía: todos los usuarios con un rol permitido.
async function esUsuarioPiloto(usuarioId) {
  const piloto = lista(await parametro('Acceso', 'Usuarios piloto'));
  if (!piloto.length) return true;
  const buscado = normalizar(usuarioId);
  return piloto.some((id) => normalizar(id) === buscado);
}

// SI: el asistente se activa con el enlace enviado al correo registrado.
// NO: un líder entra directo desde la plataforma, con su ?usuario= (sin correo).
async function verificaPorCorreo() {
  return esSi(await parametro('Acceso', 'Verificación por correo'));
}

async function revisoresDeArea(area) {
  return lista(await parametro('Gobierno', `Revisores fichas: ${area}`));
}

module.exports = {
  normalizar, lista, esSi, parametro, numero, limpiarCache,
  asistenteHabilitado, rolConAcceso, esUsuarioPiloto, revisoresDeArea, verificaPorCorreo,
};
