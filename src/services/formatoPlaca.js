'use strict';

// Formato único de la placa de vehículo (Maestro_Placas): exactamente 6 letras o números, en mayúscula.
// Los espacios, guiones y demás símbolos se quitan ("wgr-275" → "WGR275"). Lo que quede con más o menos de
// 6 caracteres se rechaza: nunca se recorta, porque al recortar quedaría guardada la placa de otro vehículo.

const LARGO_PLACA = 6;
const MENSAJE_PLACA = 'La placa debe tener exactamente 6 caracteres (solo letras y números).';

function limpiarPlaca(valor) {
  return String(valor === undefined || valor === null ? '' : valor).toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function placaValida(placa) {
  return /^[A-Z0-9]{6}$/.test(String(placa || ''));
}

module.exports = { LARGO_PLACA, MENSAJE_PLACA, limpiarPlaca, placaValida };
