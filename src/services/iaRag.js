'use strict';

// ── RAG sobre documentos normativos y PDFs corporativos en Cloud Storage ─────
// - Indexa DOCUMENTOS_NORMATIVOS (RIT 2026, MCL 2026) y POLITICAS de identidadCorporativa.js
//   en la tabla IA_Gemini_Documentos_Chunks con índice FULLTEXT.
// - Usa Vertex AI Gemini multimodal para extraer texto limpio de PDFs una sola vez
//   (deduplicación por hash SHA-256: si el PDF no cambió, no vuelve a consumir tokens).

const crypto = require('crypto');
const pool = require('./db');
const poolLectura = require('./iaDbLectura');
const { obtenerClienteVertex } = require('./geminiClient');
const { obtenerConfigEfectivaIA } = require('./iaConfig');
const { normalizar } = require('./maestroMenu');
const { DOCUMENTOS_NORMATIVOS, POLITICAS } = require('../data/identidadCorporativa');

const TAMANO_BLOQUE = 1800;
const SOLAPE_BLOQUE = 200;
const PALABRAS_VACIAS = new Set([
  'que', 'como', 'para', 'por', 'una', 'uno', 'los', 'las', 'del', 'con',
  'sin', 'mas', 'esta', 'este', 'cual', 'donde', 'cuando', 'hay', 'son',
  'sus', 'mis', 'dice', 'sobre', 'segun', 'articulo', 'reglamento',
]);

function dividirEnBloques(texto, tamano = TAMANO_BLOQUE, solape = SOLAPE_BLOQUE) {
  const limpio = String(texto || '').replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!limpio) return [];
  if (limpio.length <= tamano) return [limpio];

  const bloques = [];
  let inicio = 0;
  while (inicio < limpio.length) {
    let fin = Math.min(limpio.length, inicio + tamano);
    if (fin < limpio.length) {
      const salto = limpio.lastIndexOf('\n', fin);
      if (salto > inicio + tamano * 0.6) fin = salto;
    }
    const pedazo = limpio.slice(inicio, fin).trim();
    if (pedazo) bloques.push(pedazo);
    if (fin >= limpio.length) break;
    inicio = Math.max(fin - solape, inicio + 1);
  }
  return bloques;
}

function consultaBooleana(texto) {
  const palabras = normalizar(texto)
    .replace(/[^a-z0-9ñ\s]/g, ' ')
    .split(/\s+/)
    .filter((p) => p.length >= 3 && !PALABRAS_VACIAS.has(p))
    .slice(0, 12)
    .map((p) => {
      let raiz = p;
      if (raiz.length > 5 && raiz.endsWith('es')) raiz = raiz.slice(0, -2);
      else if (raiz.length > 4 && raiz.endsWith('s')) raiz = raiz.slice(0, -1);
      return `${raiz}*`;
    });
  return [...new Set(palabras)].join(' ');
}

async function extraerTextoPdfConGemini(bufferPdf, titulo, config) {
  const ai = await obtenerClienteVertex(config.regionVertex);
  const res = await ai.models.generateContent({
    model: config.modeloDefecto,
    contents: [
      {
        role: 'user',
        parts: [
          {
            inlineData: {
              mimeType: 'application/pdf',
              data: bufferPdf.toString('base64'),
            },
          },
          {
            text: `Extrae y resume de forma fiel y estructurada todo el contenido normativo del documento "${titulo}" en español, conservando títulos de capítulos, artículos, reglas, deberes, derechos, prohibiciones, sanciones, horarios, permisos y procedimientos. No inventes nada que no esté en el PDF.`,
          },
        ],
      },
    ],
    config: {
      temperature: 0.1,
      maxOutputTokens: 8192,
    },
  });
  return typeof res.text === 'string' ? res.text.trim() : '';
}

async function guardarBloquesDocumento({ docClave, titulo, codigo, categoria, url, hashFuente, bloques }) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute('DELETE FROM IA_Gemini_Documentos_Chunks WHERE doc_clave = ?', [docClave]);
    for (let i = 0; i < bloques.length; i++) {
      await conn.execute(
        `INSERT INTO IA_Gemini_Documentos_Chunks
           (doc_clave, titulo, codigo, categoria, url, bloque_num, contenido, hash_fuente)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [docClave, titulo, codigo || null, categoria || 'Normativa', url || null, i + 1, bloques[i], hashFuente]
      );
    }
    await conn.commit();
  } catch (err) {
    try { await conn.rollback(); } catch (_) {}
    throw err;
  } finally {
    conn.release();
  }
}

async function indexarDocumentosCorporativos({ forzar = false } = {}) {
  const config = await obtenerConfigEfectivaIA();
  const reporte = [];

  // 1. Indexar Políticas corporativas (texto local, costo $0)
  if (Array.isArray(POLITICAS) && POLITICAS.length) {
    const textoPoliticas = POLITICAS.map((p) => {
      const partes = [p.titulo, p.codigo ? `(${p.codigo})` : '', p.resumen, p.contenido, p.descripcion].filter(Boolean);
      return `## ${partes[0]}\n${partes.slice(1).join('\n')}`;
    }).join('\n\n');
    const hash = crypto.createHash('sha256').update(textoPoliticas).digest('hex');
    const [ex] = await pool.execute(
      'SELECT hash_fuente FROM IA_Gemini_Documentos_Chunks WHERE doc_clave = ? LIMIT 1',
      ['politicas-corporativas']
    );
    if (!forzar && ex.length && ex[0].hash_fuente === hash) {
      reporte.push({ clave: 'politicas-corporativas', estado: 'sin_cambios' });
    } else {
      const bloques = dividirEnBloques(textoPoliticas);
      await guardarBloquesDocumento({
        docClave: 'politicas-corporativas',
        titulo: 'Políticas Corporativas LOG&SER S.A.S.',
        codigo: 'POL-CORP',
        categoria: 'Políticas',
        url: '/home',
        hashFuente: hash,
        bloques,
      });
      reporte.push({ clave: 'politicas-corporativas', estado: 'indexado', bloques: bloques.length });
    }
  }

  // 2. Indexar PDFs normativos en Cloud Storage (RIT 2026, MCL 2026, etc.)
  for (const doc of (DOCUMENTOS_NORMATIVOS || [])) {
    if (!doc.url) continue;
    try {
      const resp = await fetch(doc.url);
      if (!resp.ok) {
        reporte.push({ clave: doc.id, estado: 'error', detalle: `HTTP ${resp.status} descargando PDF` });
        continue;
      }
      const buf = Buffer.from(await resp.arrayBuffer());
      const hash = crypto.createHash('sha256').update(buf).digest('hex');
      const [ex] = await pool.execute(
        'SELECT hash_fuente FROM IA_Gemini_Documentos_Chunks WHERE doc_clave = ? LIMIT 1',
        [doc.id]
      );
      if (!forzar && ex.length && ex[0].hash_fuente === hash) {
        reporte.push({ clave: doc.id, estado: 'sin_cambios' });
        continue;
      }

      const textoExtraido = await extraerTextoPdfConGemini(buf, doc.titulo, config);
      if (!textoExtraido) {
        reporte.push({ clave: doc.id, estado: 'error', detalle: 'No se pudo extraer texto del PDF' });
        continue;
      }
      const bloques = dividirEnBloques(textoExtraido);
      await guardarBloquesDocumento({
        docClave: doc.id,
        titulo: doc.titulo,
        codigo: doc.codigo || null,
        categoria: 'Normativa',
        url: doc.url,
        hashFuente: hash,
        bloques,
      });
      reporte.push({ clave: doc.id, estado: 'indexado', bloques: bloques.length });
    } catch (err) {
      reporte.push({ clave: doc.id, estado: 'error', detalle: err.message });
    }
  }

  return reporte;
}

async function buscarFragmentosDocumentos(consulta, limite = 5) {
  const qBool = consultaBooleana(consulta);
  let rows = [];

  if (qBool) {
    try {
      const [ftRows] = await poolLectura.execute(
        `SELECT doc_clave AS docClave, titulo, codigo, categoria, url, bloque_num AS bloque, contenido,
                MATCH(titulo, contenido) AGAINST (? IN BOOLEAN MODE) AS relevancia
         FROM IA_Gemini_Documentos_Chunks
         WHERE MATCH(titulo, contenido) AGAINST (? IN BOOLEAN MODE)
         ORDER BY relevancia DESC
         LIMIT ${Math.min(10, Math.max(1, Number(limite) || 5))}`,
        [qBool, qBool]
      );
      rows = ftRows;
    } catch (err) {
      console.warn('[iaRag] FULLTEXT fallback a LIKE:', err.message);
    }
  }

  if (!rows.length && String(consulta || '').trim()) {
    const like = `%${String(consulta).trim().slice(0, 80)}%`;
    const [likeRows] = await poolLectura.execute(
      `SELECT doc_clave AS docClave, titulo, codigo, categoria, url, bloque_num AS bloque, contenido
       FROM IA_Gemini_Documentos_Chunks
       WHERE LOWER(titulo) LIKE LOWER(?) OR LOWER(contenido) LIKE LOWER(?)
       LIMIT ${Math.min(10, Math.max(1, Number(limite) || 5))}`,
      [like, like]
    );
    rows = likeRows;
  }

  return rows;
}

async function resumenDocumentosIndexados() {
  const [rows] = await poolLectura.execute(
    `SELECT doc_clave AS docClave, titulo, codigo, categoria, url,
            COUNT(*) AS bloques,
            DATE_FORMAT(MAX(actualizado_en), '%Y-%m-%d %H:%i') AS actualizadoEn
     FROM IA_Gemini_Documentos_Chunks
     GROUP BY doc_clave, titulo, codigo, categoria, url
     ORDER BY titulo ASC`
  );
  return rows;
}

module.exports = {
  indexarDocumentosCorporativos,
  buscarFragmentosDocumentos,
  resumenDocumentosIndexados,
};
