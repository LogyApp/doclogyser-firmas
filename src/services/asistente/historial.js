const { poolRegistro } = require('./db');

// Conversaciones del asistente. Todo se filtra por el usuario de la SESIÓN: nadie ve las de otro.

async function mensajesHoy(usuarioId) {
  const [[{ total }]] = await poolRegistro().execute(
    "SELECT COUNT(*) AS total FROM IA_Mensajes WHERE usuario_id = ? AND rol = 'usuario' AND creado >= CURDATE()",
    [usuarioId]
  );
  return Number(total) || 0;
}

async function obtenerOCrearConversacion(usuarioId, conversacionId, modulo, pregunta) {
  if (conversacionId) {
    const [rows] = await poolRegistro().execute(
      'SELECT id FROM IA_Conversaciones WHERE id = ? AND usuario_id = ? LIMIT 1',
      [conversacionId, usuarioId]
    );
    if (rows.length) return rows[0].id;
  }
  const [res] = await poolRegistro().execute(
    'INSERT INTO IA_Conversaciones (usuario_id, modulo, titulo) VALUES (?, ?, ?)',
    [usuarioId, modulo || null, String(pregunta || '').slice(0, 120)]
  );
  return res.insertId;
}

// Historial para reenviar al MODELO: las respuestas van con alias (texto_modelo), nunca con nombres.
async function historialDeConversacion(usuarioId, conversacionId, limite = 20) {
  const [rows] = await poolRegistro().execute(
    `SELECT rol, texto FROM (
       SELECT id, rol, COALESCE(texto_modelo, texto) AS texto FROM IA_Mensajes
       WHERE conversacion_id = ? AND usuario_id = ? ORDER BY id DESC LIMIT ${Number(limite)}
     ) t ORDER BY id ASC`,
    [conversacionId, usuarioId]
  );
  return rows;
}

// Alias usados antes en la conversación (alias -> nombre), para restituirlos si el modelo los repite.
async function aliasDeConversacion(usuarioId, conversacionId) {
  const [rows] = await poolRegistro().execute(
    "SELECT alias FROM IA_Mensajes WHERE conversacion_id = ? AND usuario_id = ? AND alias IS NOT NULL",
    [conversacionId, usuarioId]
  );
  const mapa = {};
  rows.forEach((r) => {
    try { Object.assign(mapa, typeof r.alias === 'string' ? JSON.parse(r.alias) : r.alias); } catch { /* fila dañada: se ignora */ }
  });
  return mapa;
}

async function guardarMensaje({ conversacionId, usuarioId, rol, texto, textoModelo, alias, fichasUsadas, tokensEntrada, tokensSalida }) {
  const [res] = await poolRegistro().execute(
    `INSERT INTO IA_Mensajes (conversacion_id, usuario_id, rol, texto, texto_modelo, alias, fichas_usadas, tokens_entrada, tokens_salida)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [conversacionId, usuarioId, rol, texto,
      textoModelo && textoModelo !== texto ? textoModelo : null,
      alias && Object.keys(alias).length ? JSON.stringify(alias) : null,
      fichasUsadas ? fichasUsadas.join(',').slice(0, 1000) : null,
      tokensEntrada ?? null, tokensSalida ?? null]
  );
  await poolRegistro().execute('UPDATE IA_Conversaciones SET actualizado = NOW() WHERE id = ?', [conversacionId]);
  return res.insertId;
}

async function calificar(usuarioId, mensajeId, valor, comentario) {
  const [res] = await poolRegistro().execute(
    "UPDATE IA_Mensajes SET calificacion = ?, comentario = ? WHERE id = ? AND usuario_id = ? AND rol = 'asistente'",
    [valor, comentario ? String(comentario).slice(0, 500) : null, mensajeId, usuarioId]
  );
  return res.affectedRows === 1;
}

async function listarConversaciones(usuarioId) {
  const [rows] = await poolRegistro().execute(
    `SELECT id, titulo, modulo, actualizado FROM IA_Conversaciones
     WHERE usuario_id = ? AND actualizado >= NOW() - INTERVAL 90 DAY ORDER BY actualizado DESC LIMIT 30`,
    [usuarioId]
  );
  return rows;
}

async function mensajesDeConversacion(usuarioId, conversacionId) {
  const [rows] = await poolRegistro().execute(
    `SELECT id, rol, texto, calificacion, creado FROM IA_Mensajes
     WHERE conversacion_id = ? AND usuario_id = ? ORDER BY id ASC LIMIT 200`,
    [conversacionId, usuarioId]
  );
  return rows;
}

module.exports = {
  mensajesHoy, obtenerOCrearConversacion, historialDeConversacion, aliasDeConversacion, guardarMensaje,
  calificar, listarConversaciones, mensajesDeConversacion,
};
