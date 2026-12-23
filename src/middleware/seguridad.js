'use strict';

// ── Refuerzos generales de seguridad (fase 5) ──
// 1. Cabeceras de seguridad para todas las respuestas.
// 2. Límite de peticiones por IP (en memoria, por instancia de Cloud Run).
// 3. Límites comunes para las cargas de archivos (multer).

// 1. Cabeceras. No se usa Content-Security-Policy completa porque las páginas tienen
// scripts en línea y librerías de CDN; solo se limita quién puede mostrar el ERP en un
// iframe: el mismo sitio y los dominios de logyser.com.
function cabecerasSeguridad(req, res, next) {
  res.removeHeader('X-Powered-By');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'self' https://*.logyser.com https://logyser.com");
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(self), payment=()');
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  next();
}

// 2. Límite por IP. Usa req.ip: con app.set('trust proxy', 1) es la IP real que entrega
// el balanceador de Cloud Run (el primer valor de X-Forwarded-For lo puede inventar el cliente).
const ventanas = new Map();
function limitarPorIp(clave, maxPeticiones, ventanaMs, mensaje) {
  return (req, res, next) => {
    const ip = req.ip || 'desconocida';
    const k = `${clave}:${ip}`;
    const ahora = Date.now();
    const lista = (ventanas.get(k) || []).filter((ts) => ahora - ts < ventanaMs);
    if (lista.length >= maxPeticiones) {
      const texto = mensaje || 'Demasiados intentos desde tu conexión. Espera unos minutos e intenta de nuevo.';
      res.setHeader('Retry-After', String(Math.ceil(ventanaMs / 1000)));
      if (req.method === 'GET' && !(req.headers.accept || '').includes('application/json')) {
        return res.status(429).send(`<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Espera un momento</title></head><body style="font-family:Inter,Arial,sans-serif;text-align:center;padding:3rem"><p>${texto}</p></body></html>`);
      }
      return res.status(429).json({ ok: false, error: texto });
    }
    lista.push(ahora);
    ventanas.set(k, lista);
    if (ventanas.size > 5000) {
      for (const [key, arr] of ventanas) {
        if (!arr.some((ts) => ahora - ts < ventanaMs)) ventanas.delete(key);
      }
    }
    return next();
  };
}

// 3. Cargas de archivos: tamaño máximo (Cloud Run no acepta peticiones de más de 32 MB),
// cantidad de archivos y extensiones que nunca deben subirse (programas y scripts).
const MB = 1024 * 1024;
const EXTENSIONES_BLOQUEADAS = /\.(exe|bat|cmd|com|msi|scr|ps1|vbs|js|mjs|jar|sh|php|html?)$/i;
function opcionesSubida({ maxMB = 30, maxArchivos = 30 } = {}) {
  return {
    limits: { fileSize: maxMB * MB, files: maxArchivos },
    fileFilter: (req, file, cb) => {
      if (EXTENSIONES_BLOQUEADAS.test(file.originalname || '')) {
        const err = new Error('Ese tipo de archivo no se permite.');
        err.code = 'TIPO_ARCHIVO_NO_PERMITIDO';
        return cb(err);
      }
      return cb(null, true);
    },
  };
}

// Respuesta clara cuando multer rechaza un archivo (en vez de un error 500).
function manejarErroresSubida(err, req, res, next) {
  if (!err) return next();
  const multerErr = err.name === 'MulterError';
  if (!multerErr && err.code !== 'TIPO_ARCHIVO_NO_PERMITIDO') return next(err);
  const mensajes = {
    LIMIT_FILE_SIZE: 'El archivo es demasiado grande.',
    LIMIT_FILE_COUNT: 'Son demasiados archivos en un solo envío.',
    TIPO_ARCHIVO_NO_PERMITIDO: 'Ese tipo de archivo no se permite.',
  };
  const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
  return res.status(status).json({ ok: false, success: false, error: mensajes[err.code] || 'No se pudo recibir el archivo.' });
}

module.exports = { cabecerasSeguridad, limitarPorIp, opcionesSubida, manejarErroresSubida };
