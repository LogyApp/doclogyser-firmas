// Carga las fichas de conocimiento (local/asistente/fichas/**/*.md) en IA_Fichas de la base LOCAL.
// Uso, desde la raíz del proyecto:  node local/asistente/cargar-fichas.js
//
// - Ficha nueva            -> se crea como 'borrador'.
// - Ficha con texto nuevo  -> sube de versión y vuelve a 'borrador' (requiere nueva aprobación).
// - Archivo eliminado      -> la ficha pasa a 'retirada' (nunca se borra).
// - Sin cambios            -> no se toca (conserva su aprobación).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env.asistente.local') });
const mysql = require('mysql2/promise');

const HOSTS_LOCALES = ['127.0.0.1', 'localhost'];
const CARPETA = path.join(__dirname, 'fichas');
const CAMPOS_OBLIGATORIOS = ['clave', 'modulo', 'tipo', 'titulo', 'revisor_area'];

function leerFicha(archivo) {
  const texto = fs.readFileSync(archivo, 'utf8').replace(/\r\n/g, '\n');
  const m = texto.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!m) throw new Error(`${archivo}: falta el encabezado --- ... ---`);
  const meta = {};
  m[1].split('\n').forEach((linea) => {
    const i = linea.indexOf(':');
    if (i > 0) meta[linea.slice(0, i).trim()] = linea.slice(i + 1).trim();
  });
  const faltan = CAMPOS_OBLIGATORIOS.filter((c) => !meta[c]);
  if (faltan.length) throw new Error(`${archivo}: faltan campos ${faltan.join(', ')}`);
  const contenido = m[2].trim();
  if (!contenido) throw new Error(`${archivo}: la ficha no tiene contenido`);
  return {
    clave: meta.clave,
    modulo: meta.modulo,
    seccion: meta.seccion || null,
    ruta: meta.ruta || null,
    tipo: meta.tipo,
    titulo: meta.titulo,
    revisor_area: meta.revisor_area,
    fuente: meta.fuente || null,
    contenido,
    hash: crypto.createHash('sha256').update(JSON.stringify([meta.titulo, meta.seccion, meta.ruta, meta.tipo, contenido])).digest('hex'),
  };
}

function archivosMd(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return archivosMd(p);
    return e.name.endsWith('.md') ? [p] : [];
  });
}

async function main() {
  const host = String(process.env.DB_HOST || '').trim();
  if (!HOSTS_LOCALES.includes(host)) {
    throw new Error(`Bloqueado: DB_HOST="${host}" no es local. Este script solo trabaja contra la base de este equipo.`);
  }

  const fichas = archivosMd(CARPETA).map(leerFicha);
  const claves = new Set();
  fichas.forEach((f) => {
    if (claves.has(f.clave)) throw new Error(`Clave repetida: ${f.clave}`);
    claves.add(f.clave);
  });

  const db = await mysql.createConnection({
    host, port: Number(process.env.DB_PORT) || 3307, database: process.env.DB_NAME,
    user: 'ia_registro', password: process.env.IA_REGISTRO_PASSWORD, charset: 'utf8mb4',
  });

  const resumen = { nuevas: 0, actualizadas: 0, sinCambios: 0, retiradas: 0 };
  try {
    const [existentes] = await db.execute('SELECT clave, hash_contenido, estado FROM IA_Fichas');
    const porClave = new Map(existentes.map((r) => [r.clave, r]));

    for (const f of fichas) {
      const actual = porClave.get(f.clave);
      if (!actual) {
        await db.execute(
          `INSERT INTO IA_Fichas (clave, modulo, seccion, ruta, tipo, titulo, contenido, fuente, revisor_area, hash_contenido)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [f.clave, f.modulo, f.seccion, f.ruta, f.tipo, f.titulo, f.contenido, f.fuente, f.revisor_area, f.hash]
        );
        resumen.nuevas++;
      } else if (actual.hash_contenido !== f.hash || actual.estado === 'retirada') {
        await db.execute(
          `UPDATE IA_Fichas SET modulo = ?, seccion = ?, ruta = ?, tipo = ?, titulo = ?, contenido = ?, fuente = ?,
             revisor_area = ?, hash_contenido = ?, version = version + 1, estado = 'borrador',
             aprobada_por = NULL, fecha_aprobacion = NULL
           WHERE clave = ?`,
          [f.modulo, f.seccion, f.ruta, f.tipo, f.titulo, f.contenido, f.fuente, f.revisor_area, f.hash, f.clave]
        );
        resumen.actualizadas++;
      } else {
        resumen.sinCambios++;
      }
    }

    for (const r of existentes) {
      if (!claves.has(r.clave) && r.estado !== 'retirada') {
        await db.execute("UPDATE IA_Fichas SET estado = 'retirada' WHERE clave = ?", [r.clave]);
        resumen.retiradas++;
      }
    }
  } finally {
    await db.end();
  }
  console.log(`Fichas: ${fichas.length} archivos ->`, resumen);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Error:', err.message);
    process.exit(1);
  });
}

module.exports = { leerFicha, archivosMd, CARPETA };
