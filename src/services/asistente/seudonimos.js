const crypto = require('crypto');

// Seudónimos: el modelo de IA nunca recibe nombres ni cédulas. Cada persona se envía como
// PERSONA_XXXXXX, estable dentro de una conversación (el mismo trabajador siempre tiene el mismo
// alias en esa conversación y uno distinto en otra). El servidor restituye el nombre real
// antes de mostrar la respuesta al usuario.
const PATRON = /PERSONA_[0-9A-F]{6}/g;
// Final de texto que podría ser el comienzo de un alias partido entre dos fragmentos.
const PARCIAL = /P(?:E(?:R(?:S(?:O(?:N(?:A(?:_[0-9A-F]{0,5})?)?)?)?)?)?)?$/;

function secreto() {
  const s = process.env.IA_SESION_SECRET;
  if (!s) throw new Error('Falta IA_SESION_SECRET');
  return s;
}

class Seudonimos {
  constructor(conversacionId, previos = {}) {
    this.conversacionId = String(conversacionId || 'sin-conversacion');
    this.nombres = new Map(Object.entries(previos)); // alias -> nombre real
  }

  // Devuelve el alias de una persona y recuerda su nombre para restituirlo después.
  alias(identificacion, nombre) {
    const a = `PERSONA_${crypto.createHmac('sha256', secreto())
      .update(`${this.conversacionId}:${String(identificacion).trim()}`)
      .digest('hex').slice(0, 6).toUpperCase()}`;
    this.nombres.set(a, String(nombre || '').trim() || 'Trabajador sin nombre');
    return a;
  }

  restaurar(texto) {
    return String(texto).replace(PATRON, (a) => this.nombres.get(a) || 'un trabajador');
  }

  // Lo que se guarda en IA_Mensajes para poder restituir alias de turnos anteriores.
  usados(texto) {
    const out = {};
    (String(texto).match(PATRON) || []).forEach((a) => { if (this.nombres.has(a)) out[a] = this.nombres.get(a); });
    return out;
  }
}

// Restituye nombres en texto que llega por fragmentos: retiene el final si puede ser un alias
// partido ("PERSO" + "NA_1A2B3C") y lo suelta cuando se completa.
function crearRestaurador(seudonimos, emitir) {
  let pendiente = '';
  return {
    agregar(fragmento) {
      pendiente += fragmento;
      const m = pendiente.match(PARCIAL);
      const corte = m && m[0] ? pendiente.length - m[0].length : pendiente.length;
      const listo = pendiente.slice(0, corte);
      pendiente = pendiente.slice(corte);
      if (listo) emitir(seudonimos.restaurar(listo));
    },
    terminar() {
      if (pendiente) emitir(seudonimos.restaurar(pendiente));
      pendiente = '';
    },
  };
}

module.exports = { Seudonimos, crearRestaurador, PATRON };
