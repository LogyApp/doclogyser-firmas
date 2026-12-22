'use strict';

// ── Seudonimización reversible de personas hacia Gemini (Ley 1581 / Habeas Data) ──
// Reemplaza nombres y cédulas por alias estables dentro de la conversación (PERSONA_XXXXXX)
// antes de entregarlos al modelo, y restaura el nombre real al responder al usuario.

const crypto = require('crypto');

const PATRON_ALIAS = /PERSONA_[0-9A-F]{6}/g;
const SECRETO_PROCESO = crypto.randomBytes(32).toString('hex');

function obtenerSecreto() {
  return (
    process.env.IA_SESION_SECRET ||
    process.env.SESSION_SECRET ||
    process.env.JWT_SECRET ||
    SECRETO_PROCESO
  );
}

function limpiarNombreTrabajador(raw) {
  return String(raw || '')
    .replace(/^\s*\d{5,15}\s*\*\*\s*/, '')
    .trim();
}

class SeudonimizadorIA {
  constructor(conversacionId, activo = true) {
    this.conversacionId = String(conversacionId || 'tmp');
    this.activo = Boolean(activo);
    this.aliasANombre = new Map();
  }

  /**
   * Devuelve el alias (PERSONA_XXXXXX) si está activo, o el nombre limpio si está desactivado.
   */
  alias(identificacion, nombreReal) {
    const nombreLimpio = limpiarNombreTrabajador(nombreReal) || 'Trabajador sin nombre';
    if (!this.activo) return nombreLimpio;
    const llave = String(identificacion || nombreLimpio).trim();
    const codigo = crypto
      .createHmac('sha256', obtenerSecreto())
      .update(`${this.conversacionId}:${llave}`)
      .digest('hex')
      .slice(0, 6)
      .toUpperCase();
    const a = `PERSONA_${codigo}`;
    this.aliasANombre.set(a, nombreLimpio);
    return a;
  }

  /**
   * Restaura los alias PERSONA_XXXXXX por el nombre real antes de mostrar al usuario.
   */
  restaurar(texto) {
    if (!this.activo || !this.aliasANombre.size) return String(texto || '');
    return String(texto || '').replace(PATRON_ALIAS, (a) => this.aliasANombre.get(a) || a);
  }
}

module.exports = {
  SeudonimizadorIA,
  limpiarNombreTrabajador,
  PATRON_ALIAS,
};
