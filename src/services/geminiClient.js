'use strict';

// ── Cliente oficial de Gemini en Google Cloud Vertex AI (@google/genai) ──────
// En Cloud Run autentica automáticamente con la Service Account del servicio (ADC).
// En local usa GOOGLE_APPLICATION_CREDENTIALS o GCS_KEYFILE.

const fs = require('fs');
const path = require('path');
const { GoogleGenAI } = require('@google/genai');
const { GoogleAuth } = require('google-auth-library');

// Tarifas aproximadas USD por millón de tokens (referencia para presupuesto interno)
const TARIFAS_USD_POR_MILLON = {
  'gemini-3-flash-preview': { in: 0.15, out: 0.60 },
  'gemini-3.1-flash-lite':  { in: 0.075, out: 0.30 },
  'gemini-3.1-pro-preview': { in: 1.25, out: 10.00 },
  'gemini-2.5-flash':       { in: 0.15, out: 0.60 },
  'gemini-2.5-flash-lite':  { in: 0.075, out: 0.30 },
  'gemini-2.5-pro':         { in: 1.25, out: 10.00 },
};

const clientesPorRegion = new Map();

let projectIdCache = '';

function resolverProjectId() {
  if (projectIdCache) return projectIdCache;
  if (process.env.VERTEX_PROJECT_ID) return (projectIdCache = process.env.VERTEX_PROJECT_ID.trim());
  if (process.env.GOOGLE_CLOUD_PROJECT) return (projectIdCache = process.env.GOOGLE_CLOUD_PROJECT.trim());
  if (process.env.GCLOUD_PROJECT) return (projectIdCache = process.env.GCLOUD_PROJECT.trim());

  const keyPath = process.env.VERTEX_KEYFILE || process.env.GCS_KEYFILE || process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (keyPath) {
    try {
      const resolved = path.resolve(keyPath);
      if (fs.existsSync(resolved)) {
        const json = JSON.parse(fs.readFileSync(resolved, 'utf8'));
        if (json.project_id) return (projectIdCache = String(json.project_id).trim());
      }
    } catch (err) {
      console.warn('[geminiClient] No se pudo leer project_id del keyfile:', err.message);
    }
  }
  if (process.env.DOCAI_PROJECT_ID) return (projectIdCache = process.env.DOCAI_PROJECT_ID.trim());
  return '';
}

async function resolverProjectIdAsync() {
  const local = resolverProjectId();
  if (local) return local;
  try {
    const auth = new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/cloud-platform' });
    const detected = await auth.getProjectId();
    if (detected) {
      projectIdCache = String(detected).trim();
      return projectIdCache;
    }
  } catch (err) {
    console.warn('[geminiClient] No se pudo autodetectar project_id vía ADC/Metadata:', err.message);
  }
  return '';
}

async function obtenerClienteVertex(location = 'global') {
  const region = String(location || 'global').trim() || 'global';
  if (clientesPorRegion.has(region)) return clientesPorRegion.get(region);

  const project = await resolverProjectIdAsync();
  if (!project) {
    throw new Error(
      'No se pudo determinar el Project ID de Google Cloud para Vertex AI (define VERTEX_PROJECT_ID o GOOGLE_CLOUD_PROJECT).'
    );
  }

  // Mismo patrón que storage.js y documentClassifier.js:
  // En local prioriza VERTEX_KEYFILE o GCS_KEYFILE; en Cloud Run (sin keyfile) usa ADC.
  const authOptions = {};
  const keyfile = process.env.VERTEX_KEYFILE || process.env.GCS_KEYFILE;
  if (keyfile) {
    authOptions.keyFilename = path.resolve(keyfile);
  }

  const client = new GoogleGenAI({
    vertexai: true,
    project,
    location: region,
    googleAuthOptions: Object.keys(authOptions).length ? authOptions : undefined,
  });

  clientesPorRegion.set(region, client);
  return client;
}

function estimarCostoUsd(modelo, tokensEntrada = 0, tokensSalida = 0) {
  const key = Object.keys(TARIFAS_USD_POR_MILLON).find((k) =>
    String(modelo || '').toLowerCase().startsWith(k)
  );
  const tarifa = key ? TARIFAS_USD_POR_MILLON[key] : { in: 0.15, out: 0.60 };
  const costo = (Number(tokensEntrada) / 1_000_000) * tarifa.in + (Number(tokensSalida) / 1_000_000) * tarifa.out;
  return Number(costo.toFixed(6));
}

/**
 * Invoca Gemini (Vertex AI) con soporte de Function Calling.
 */
async function generarConGemini({
  region = 'global',
  modelo = 'gemini-3-flash-preview',
  systemInstruction = '',
  contents = [],
  functionDeclarations = [],
  temperatura = 0.2,
  maxOutputTokens = 2048,
}) {
  const ai = await obtenerClienteVertex(region);
  const config = {
    temperature: temperatura,
    maxOutputTokens,
  };
  if (systemInstruction) {
    config.systemInstruction = systemInstruction;
  }
  if (functionDeclarations && functionDeclarations.length) {
    config.tools = [{ functionDeclarations }];
  }

  let response;
  let ultimoError;
  for (let intento = 1; intento <= 2; intento++) {
    try {
      response = await ai.models.generateContent({
        model: modelo,
        contents,
        config,
      });
      break;
    } catch (err) {
      ultimoError = err;
      const msg = String(err?.message || '') + ' ' + String(err?.cause?.code || '');
      const esTransitorio = /fetch failed|ENOTFOUND|ECONNRESET|ETIMEDOUT|EAI_AGAIN|503|429/i.test(msg);
      if (intento < 2 && esTransitorio) {
        console.warn(`[geminiClient] Error transitorio de red (${msg.trim()}), reintentando en 800ms...`);
        await new Promise((r) => setTimeout(r, 800));
        continue;
      }
      throw err;
    }
  }
  if (!response) throw ultimoError;

  const usage = response.usageMetadata || {};
  const tokensEntrada = Number(usage.promptTokenCount || 0);
  const tokensSalida = Number(usage.candidatesTokenCount || 0);
  const functionCalls = Array.isArray(response.functionCalls) ? response.functionCalls : [];
  const text = typeof response.text === 'string' ? response.text : '';
  const candidateContent =
    response.candidates && response.candidates[0] && response.candidates[0].content
      ? response.candidates[0].content
      : null;

  return {
    text,
    functionCalls,
    candidateContent,
    tokensEntrada,
    tokensSalida,
    costoEstimadoUsd: estimarCostoUsd(modelo, tokensEntrada, tokensSalida),
  };
}

/**
 * Invoca Gemini (Vertex AI) en modo streaming (generateContentStream).
 * Emite texto progresivo mediante `onDelta(fragmento)` cuando el turno no pide herramientas.
 */
async function generarConGeminiStream({
  region = 'global',
  modelo = 'gemini-3-flash-preview',
  systemInstruction = '',
  contents = [],
  functionDeclarations = [],
  temperatura = 0.2,
  maxOutputTokens = 2048,
  onDelta = null,
}) {
  const ai = await obtenerClienteVertex(region);
  const config = {
    temperature: temperatura,
    maxOutputTokens,
  };
  if (systemInstruction) config.systemInstruction = systemInstruction;
  if (functionDeclarations && functionDeclarations.length) {
    config.tools = [{ functionDeclarations }];
  }

  let stream;
  for (let intento = 1; intento <= 2; intento++) {
    try {
      stream = await ai.models.generateContentStream({
        model: modelo,
        contents,
        config,
      });
      break;
    } catch (err) {
      const msg = String(err?.message || '') + ' ' + String(err?.cause?.code || '');
      const esTransitorio = /fetch failed|ENOTFOUND|ECONNRESET|ETIMEDOUT|EAI_AGAIN|503|429/i.test(msg);
      if (intento < 2 && esTransitorio) {
        console.warn(`[geminiClient] Error transitorio en stream (${msg.trim()}), reintentando en 800ms...`);
        await new Promise((r) => setTimeout(r, 800));
        continue;
      }
      throw err;
    }
  }

  let textAcum = '';
  const functionCalls = [];
  const candidateParts = [];
  let tokensEntrada = 0;
  let tokensSalida = 0;

  for await (const chunk of stream) {
    if (chunk.usageMetadata) {
      if (chunk.usageMetadata.promptTokenCount != null) tokensEntrada = Number(chunk.usageMetadata.promptTokenCount);
      if (chunk.usageMetadata.candidatesTokenCount != null) tokensSalida = Number(chunk.usageMetadata.candidatesTokenCount);
    }
    const candParts = chunk.candidates?.[0]?.content?.parts;
    if (Array.isArray(candParts) && candParts.length) {
      for (const p of candParts) {
        candidateParts.push(p);
        if (p.functionCall) {
          functionCalls.push(p.functionCall);
        } else if (typeof p.text === 'string' && p.text && !p.thought) {
          textAcum += p.text;
          if (typeof onDelta === 'function' && !functionCalls.length) {
            onDelta(p.text);
          }
        }
      }
    } else if (Array.isArray(chunk.functionCalls) && chunk.functionCalls.length) {
      functionCalls.push(...chunk.functionCalls);
    } else if (typeof chunk.text === 'string' && chunk.text) {
      textAcum += chunk.text;
      if (typeof onDelta === 'function' && !functionCalls.length) {
        onDelta(chunk.text);
      }
    }
  }

  return {
    text: textAcum,
    functionCalls,
    candidateContent: candidateParts.length ? { role: 'model', parts: candidateParts } : null,
    tokensEntrada,
    tokensSalida,
    costoEstimadoUsd: estimarCostoUsd(modelo, tokensEntrada, tokensSalida),
  };
}

module.exports = {
  resolverProjectId,
  obtenerClienteVertex,
  estimarCostoUsd,
  generarConGemini,
  generarConGeminiStream,
};
