const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const pool = require('./db');

const SECRET = process.env.JWT_SECRET;
const EXPIRY_HOURS = 48;

// `horas` es opcional: si no se envía (o no es un número válido) se usa EXPIRY_HOURS.
async function generarToken(tabla, campoFk, idValor, columnaToken = 'token_firma', columnaExpira = 'token_expira', horas) {
  const jti = crypto.randomBytes(32).toString('hex');
  const vigencia = Number(horas) > 0 ? Number(horas) : EXPIRY_HOURS;
  const expiraEn = new Date(Date.now() + vigencia * 3600 * 1000);

  const token = jwt.sign({ jti, id: idValor }, SECRET, { expiresIn: `${vigencia}h` });

  await pool.execute(
    `UPDATE \`${tabla}\` SET \`${columnaToken}\` = ?, \`${columnaExpira}\` = ? WHERE \`${campoFk}\` = ?`,
    [jti, expiraEn, idValor]
  );

  return token;
}

async function validarToken(token, tabla, campoFk, idValor, columnaToken = 'token_firma', columnaExpira = 'token_expira') {
  let payload;
  try {
    payload = jwt.verify(token, SECRET);
  } catch {
    return { valido: false, motivo: 'jwt_invalido' };
  }

  const [rows] = await pool.execute(
    `SELECT \`${columnaToken}\`, \`${columnaExpira}\` FROM \`${tabla}\` WHERE \`${campoFk}\` = ?`,
    [idValor]
  );

  if (!rows.length) return { valido: false, motivo: 'no_encontrado' };

  const fila = rows[0];

  if (fila[columnaToken] !== payload.jti) return { valido: false, motivo: 'token_no_coincide' };

  if (new Date(fila[columnaExpira]) < new Date()) return { valido: false, motivo: 'expirado' };

  return { valido: true };
}

async function generarTokenAR(idVinculacion) {
  const jti = crypto.randomBytes(32).toString('hex');
  const expiraEn = new Date(Date.now() + EXPIRY_HOURS * 3600 * 1000);
  const token = jwt.sign({ jti, id: idVinculacion }, SECRET, { expiresIn: `${EXPIRY_HOURS}h` });
  await pool.execute(
    'UPDATE `Maestro_Vinculación` SET token_firma_ar = ?, token_firma_ar_expira = ? WHERE `Id Vinculación` = ?',
    [jti, expiraEn, idVinculacion]
  );
  return token;
}

async function validarTokenAR(token, idVinculacion) {
  let payload;
  try {
    payload = jwt.verify(token, SECRET);
  } catch {
    return { valido: false, motivo: 'jwt_invalido' };
  }
  const [rows] = await pool.execute(
    'SELECT token_firma_ar, token_firma_ar_expira FROM `Maestro_Vinculación` WHERE `Id Vinculación` = ?',
    [idVinculacion]
  );
  if (!rows.length) return { valido: false, motivo: 'no_encontrado' };
  const fila = rows[0];
  if (fila.token_firma_ar !== payload.jti) return { valido: false, motivo: 'token_no_coincide' };
  if (new Date(fila.token_firma_ar_expira) < new Date()) return { valido: false, motivo: 'expirado' };
  return { valido: true };
}

const PZ_HOURS = 120;

async function generarTokenPZ(idPz, columnaToken, columnaExpira) {
  const jti = crypto.randomBytes(32).toString('hex');
  const expiraEn = new Date(Date.now() + PZ_HOURS * 3600 * 1000);
  const token = jwt.sign({ jti, id: idPz }, SECRET, { expiresIn: `${PZ_HOURS}h` });
  await pool.execute(
    `UPDATE \`Maestro_pazysalvo\` SET \`${columnaToken}\` = ?, \`${columnaExpira}\` = ? WHERE id = ?`,
    [jti, expiraEn, idPz]
  );
  return token;
}

async function validarTokenPZ(token, idPz, columnaToken, columnaExpira) {
  let payload;
  try {
    payload = jwt.verify(token, SECRET);
  } catch {
    return { valido: false, motivo: 'jwt_invalido' };
  }
  const [rows] = await pool.execute(
    `SELECT \`${columnaToken}\`, \`${columnaExpira}\` FROM \`Maestro_pazysalvo\` WHERE id = ?`,
    [idPz]
  );
  if (!rows.length) return { valido: false, motivo: 'no_encontrado' };
  const fila = rows[0];
  if (fila[columnaToken] !== payload.jti) return { valido: false, motivo: 'token_no_coincide' };
  if (new Date(fila[columnaExpira]) < new Date()) return { valido: false, motivo: 'expirado' };
  return { valido: true };
}

async function generarTokenCT(idVinculacion) {
  const jti = crypto.randomBytes(32).toString('hex');
  const expiraEn = new Date(Date.now() + EXPIRY_HOURS * 3600 * 1000);
  const token = jwt.sign({ jti, id: idVinculacion }, SECRET, { expiresIn: `${EXPIRY_HOURS}h` });
  await pool.execute(
    'UPDATE `Maestro_Vinculación` SET token_firma_ct = ?, token_firma_ct_expira = ? WHERE `Id Vinculación` = ?',
    [jti, expiraEn, idVinculacion]
  );
  return token;
}

async function validarTokenCT(token, idVinculacion) {
  let payload;
  try {
    payload = jwt.verify(token, SECRET);
  } catch {
    return { valido: false, motivo: 'jwt_invalido' };
  }
  const [rows] = await pool.execute(
    'SELECT token_firma_ct, token_firma_ct_expira FROM `Maestro_Vinculación` WHERE `Id Vinculación` = ?',
    [idVinculacion]
  );
  if (!rows.length) return { valido: false, motivo: 'no_encontrado' };
  const fila = rows[0];
  if (fila.token_firma_ct !== payload.jti) return { valido: false, motivo: 'token_no_coincide' };
  if (new Date(fila.token_firma_ct_expira) < new Date()) return { valido: false, motivo: 'expirado' };
  return { valido: true };
}

async function generarTokenEMOE(idVinculacion) {
  const jti = crypto.randomBytes(32).toString('hex');
  const expiraEn = new Date(Date.now() + EXPIRY_HOURS * 3600 * 1000);
  const token = jwt.sign({ jti, id: idVinculacion }, SECRET, { expiresIn: `${EXPIRY_HOURS}h` });
  await pool.execute(
    'UPDATE `Maestro_Vinculación` SET token_firma_emoe = ?, token_firma_emoe_expira = ? WHERE `Id Vinculación` = ?',
    [jti, expiraEn, idVinculacion]
  );
  return token;
}

async function validarTokenEMOE(token, idVinculacion) {
  let payload;
  try {
    payload = jwt.verify(token, SECRET);
  } catch {
    return { valido: false, motivo: 'jwt_invalido' };
  }
  const [rows] = await pool.execute(
    'SELECT token_firma_emoe, token_firma_emoe_expira FROM `Maestro_Vinculación` WHERE `Id Vinculación` = ?',
    [idVinculacion]
  );
  if (!rows.length) return { valido: false, motivo: 'no_encontrado' };
  const fila = rows[0];
  if (fila.token_firma_emoe !== payload.jti) return { valido: false, motivo: 'token_no_coincide' };
  if (new Date(fila.token_firma_emoe_expira) < new Date()) return { valido: false, motivo: 'expirado' };
  return { valido: true };
}

async function generarTokenCRS(idVinculacion) {
  const jti = crypto.randomBytes(32).toString('hex');
  const expiraEn = new Date(Date.now() + EXPIRY_HOURS * 3600 * 1000);
  const token = jwt.sign({ jti, id: idVinculacion }, SECRET, { expiresIn: `${EXPIRY_HOURS}h` });
  await pool.execute(
    'UPDATE `Maestro_Vinculación` SET token_firma_crs = ?, token_firma_crs_expira = ? WHERE `Id Vinculación` = ?',
    [jti, expiraEn, idVinculacion]
  );
  return token;
}

async function validarTokenCRS(token, idVinculacion) {
  let payload;
  try {
    payload = jwt.verify(token, SECRET);
  } catch {
    return { valido: false, motivo: 'jwt_invalido' };
  }
  const [rows] = await pool.execute(
    'SELECT token_firma_crs, token_firma_crs_expira FROM `Maestro_Vinculación` WHERE `Id Vinculación` = ?',
    [idVinculacion]
  );
  if (!rows.length) return { valido: false, motivo: 'no_encontrado' };
  const fila = rows[0];
  if (fila.token_firma_crs !== payload.jti) return { valido: false, motivo: 'token_no_coincide' };
  if (new Date(fila.token_firma_crs_expira) < new Date()) return { valido: false, motivo: 'expirado' };
  return { valido: true };
}

// ── Token EVR (Evaluación de Retiro) — 120 horas, igual que PZ ────────────
async function generarTokenEVR(idEvaluacion) {
  const jti      = crypto.randomBytes(32).toString('hex');
  const expiraEn = new Date(Date.now() + PZ_HOURS * 3600 * 1000);
  const token    = jwt.sign({ jti, id: idEvaluacion }, SECRET, { expiresIn: `${PZ_HOURS}h` });
  await pool.execute(
    'UPDATE Maestro_evaluacionretiro SET token_acceso = ?, token_acceso_expira = ? WHERE id_evaluacion = ?',
    [jti, expiraEn, idEvaluacion]
  );
  return token;
}

async function validarTokenEVR(token, idEvaluacion) {
  let payload;
  try { payload = jwt.verify(token, SECRET); } catch { return { valido: false, motivo: 'jwt_invalido' }; }
  const [rows] = await pool.execute(
    'SELECT token_acceso, token_acceso_expira, completada FROM Maestro_evaluacionretiro WHERE id_evaluacion = ?',
    [idEvaluacion]
  );
  if (!rows.length) return { valido: false, motivo: 'no_encontrado' };
  const fila = rows[0];
  if (fila.token_acceso !== payload.jti) return { valido: false, motivo: 'token_no_coincide' };
  if (new Date(fila.token_acceso_expira) < new Date()) return { valido: false, motivo: 'expirado' };
  if (fila.completada) return { valido: false, motivo: 'ya_completada' };
  return { valido: true };
}

// ── Token Autorización de Cesantías por Retiro ───────────────────────────
// Vigencia en Config_Parametros (nomina / Cesantias / "Días de vigencia del enlace de autorización
// de cesantías por retiro"). Si la fila no existe o está vacía: 5 días (120 horas, como antes).
const CONCEPTO_DIAS_AUT_CESANTIAS = 'Días de vigencia del enlace de autorización de cesantías por retiro';
async function diasVigenciaAutCesantias() {
  try {
    const [rows] = await pool.execute(
      "SELECT Parametro FROM Config_Parametros WHERE Modulo = 'nomina' AND Seccion = 'Cesantias' AND Concepto = ? LIMIT 1",
      [CONCEPTO_DIAS_AUT_CESANTIAS]
    );
    const dias = parseFloat(String(rows[0]?.Parametro || '').replace(',', '.'));
    if (dias > 0) return dias;
  } catch (err) {
    console.warn('[diasVigenciaAutCesantias]', err.message);
  }
  return PZ_HOURS / 24;
}

async function generarTokenAutCesantias(idVinculacion) {
  const horas    = Math.round((await diasVigenciaAutCesantias()) * 24);
  const jti      = crypto.randomBytes(32).toString('hex');
  const expiraEn = new Date(Date.now() + horas * 3600 * 1000);
  const token    = jwt.sign({ jti, id: idVinculacion }, SECRET, { expiresIn: `${horas}h` });
  await pool.execute(
    'UPDATE `Maestro_Vinculación` SET token_aut_cesantias = ?, token_aut_cesantias_expira = ? WHERE `Id Vinculación` = ?',
    [jti, expiraEn, idVinculacion]
  );
  return token;
}

async function validarTokenAutCesantias(token, idVinculacion) {
  let payload;
  try { payload = jwt.verify(token, SECRET); } catch { return { valido: false, motivo: 'jwt_invalido' }; }
  const [rows] = await pool.execute(
    'SELECT token_aut_cesantias, token_aut_cesantias_expira FROM `Maestro_Vinculación` WHERE `Id Vinculación` = ?',
    [idVinculacion]
  );
  if (!rows.length) return { valido: false, motivo: 'no_encontrado' };
  const fila = rows[0];
  if (fila.token_aut_cesantias !== payload.jti) return { valido: false, motivo: 'token_no_coincide' };
  if (new Date(fila.token_aut_cesantias_expira) < new Date()) return { valido: false, motivo: 'expirado' };
  return { valido: true };
}

// Enlace para enviar o reenviar al trabajador: reutiliza el vigente si le queda al menos la mitad de
// la vigencia configurada; si le queda menos (o venció), crea uno nuevo con el tiempo completo
// (el anterior deja de funcionar).
async function tokenAutCesantiasParaEnvio(idVinculacion, jti, expira) {
  if (jti && expira) {
    const msRestante = new Date(expira).getTime() - Date.now();
    const msMitad = (await diasVigenciaAutCesantias()) * 12 * 3600 * 1000;
    if (msRestante >= msMitad) {
      const t = reconstruirToken(jti, idVinculacion, expira);
      if (t) return t;
    }
  }
  return generarTokenAutCesantias(idVinculacion);
}

function reconstruirToken(jti, idVinculacion, expira) {
  if (!jti || !expira) return null;
  const msRestante = new Date(expira).getTime() - Date.now();
  if (msRestante <= 0) return null;
  return jwt.sign({ jti, id: idVinculacion }, SECRET, { expiresIn: Math.floor(msRestante / 1000) });
}

module.exports = {
  generarToken, validarToken,
  generarTokenAR, validarTokenAR,
  generarTokenPZ, validarTokenPZ,
  generarTokenCT, validarTokenCT,
  generarTokenEMOE, validarTokenEMOE,
  generarTokenCRS, validarTokenCRS,
  generarTokenEVR, validarTokenEVR,
  generarTokenAutCesantias, validarTokenAutCesantias,
  tokenAutCesantiasParaEnvio, diasVigenciaAutCesantias,
  reconstruirToken
};
