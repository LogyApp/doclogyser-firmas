/**
 * Envío manual del recordatorio de confirmación de inventario (con la fecha de hoy).
 * Usa la base de datos y el correo de PRODUCCIÓN: muestra los destinatarios y pide confirmación.
 *
 *   node scripts/enviar-recordatorio-inventario.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const readline = require('readline');
const pool = require('../src/services/db');
const { enviarRecordatorioInventario, obtenerDestinatariosRecordatorio } = require('../src/services/recordatorioInventario');

function preguntar(texto) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(texto, (r) => { rl.close(); resolve(r); }));
}

async function main() {
  const d = await obtenerDestinatariosRecordatorio();
  console.log('\n=== Recordatorio de confirmación de inventario ===');
  console.log(`Habilitado: ${d.habilitado ? 'sí' : 'NO'}`);
  console.log(`Categorías: ${d.categorias.join(', ')}`);
  console.log(`\nPara (${d.para.length}):`);
  d.para.forEach((c) => console.log(`  - ${c}`));
  console.log(`\nCopia (${d.copia.length}):`);
  d.copia.forEach((c) => console.log(`  - ${c}`));

  if (!d.habilitado) { console.log('\nEl recordatorio está deshabilitado en Config_Parametros. No se envía.'); return; }
  if (!d.para.length) { console.log('\nNo hay destinatarios en el Para. No se envía.'); return; }

  const r = String(await preguntar(`\n¿Enviar el correo a estos ${d.para.length + d.copia.length} destinatarios? (s/n): `)).trim().toLowerCase();
  if (r !== 's' && r !== 'si' && r !== 'sí') { console.log('Cancelado. No se envió nada.'); return; }

  const res = await enviarRecordatorioInventario({ fecha: new Date() });
  if (res.motivo) { console.log(`No se envió: ${res.motivo}`); return; }
  console.log(`\nEnviado a ${res.enviados} correo(s): ${res.para.length} en Para y ${res.copia.length} en Copia.`);
  console.log(`Para: ${res.para.join(', ')}`);
  if (res.copia.length) console.log(`Copia: ${res.copia.join(', ')}`);
}

main()
  .catch((err) => { console.error('Error:', err.message); process.exitCode = 1; })
  .finally(() => pool.end().catch(() => {}).finally(() => process.exit()));
