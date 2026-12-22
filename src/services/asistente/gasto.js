// Tope de gasto mensual del asistente.
// El gasto se calcula con los tokens guardados en IA_Mensajes del mes (hora de Colombia) y los precios
// de Config_Parametros. Al 80 % se avisa por correo (una vez por mes) a los roles de
// "Alerta de gasto - Para:"; al 100 % el asistente se pausa hasta el mes siguiente (la plataforma sigue).
const { poolLectura, poolRegistro } = require('./db');
const config = require('./config');

const PRECIO_ENTRADA_DEFECTO = 0.30;
const PRECIO_SALIDA_DEFECTO = 2.50;

function mesBogota() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit' }).format(new Date());
}

async function precio(concepto, defecto) {
  const n = parseFloat(String(await config.parametro('Limites', concepto)).replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : defecto;
}

async function estadoGasto() {
  const mes = mesBogota(); // AAAA-MM
  const [[fila]] = await poolRegistro().execute(
    `SELECT COALESCE(SUM(tokens_entrada), 0) AS entrada, COALESCE(SUM(tokens_salida), 0) AS salida
     FROM IA_Mensajes WHERE rol = 'asistente' AND creado >= ? AND creado < DATE_ADD(?, INTERVAL 1 MONTH)`,
    [`${mes}-01`, `${mes}-01`]
  );
  // Llamadas que no son respuestas del chat (actualizar perfiles): IA_Consumo. Si la tabla aún no
  // existe (migración sin ejecutar) se cuenta solo el chat, como antes.
  try {
    const [[extra]] = await poolRegistro().execute(
      `SELECT COALESCE(SUM(tokens_entrada), 0) AS entrada, COALESCE(SUM(tokens_salida), 0) AS salida
       FROM IA_Consumo WHERE creado >= ? AND creado < DATE_ADD(?, INTERVAL 1 MONTH)`,
      [`${mes}-01`, `${mes}-01`]
    );
    fila.entrada = Number(fila.entrada) + Number(extra.entrada);
    fila.salida = Number(fila.salida) + Number(extra.salida);
  } catch (e) {
    if (!['ER_NO_SUCH_TABLE', 'ER_TABLEACCESS_DENIED_ERROR'].includes(e.code)) throw e;
  }
  const usd = (Number(fila.entrada) / 1e6) * await precio('Precio USD por millón de tokens de entrada', PRECIO_ENTRADA_DEFECTO)
    + (Number(fila.salida) / 1e6) * await precio('Precio USD por millón de tokens de salida', PRECIO_SALIDA_DEFECTO);
  const tope = await config.numero('Limites', 'Tope mensual USD');
  const porcentaje = tope > 0 ? (usd / tope) * 100 : 100;
  return { mes, usd: Math.round(usd * 100) / 100, tope, porcentaje: Math.round(porcentaje * 10) / 10, pausado: porcentaje >= 100 };
}

// Registra la alerta una sola vez por mes y nivel. Devuelve true si es la primera vez.
async function marcarAlerta(clave) {
  const [res] = await poolRegistro().execute('INSERT IGNORE INTO IA_Alertas (clave) VALUES (?)', [clave]);
  return res.affectedRows === 1;
}

async function destinatariosAlerta() {
  const roles = config.lista(await config.parametro('Gobierno', 'Alerta de gasto - Para:'));
  if (!roles.length) return [];
  const [rows] = await poolLectura().execute(
    `SELECT Email FROM Maestro_Usuarios WHERE Rol IN (${roles.map(() => '?').join(',')}) AND Email LIKE '%@%'`, roles
  );
  return [...new Set(rows.map((r) => String(r.Email).trim()).filter(Boolean))];
}

// Se llama después de cada respuesta. `enviarCorreo({ para, asunto, html })` se inyecta para poder probarlo.
async function revisarAlertas(enviarCorreo) {
  const estado = await estadoGasto();
  const niveles = [];
  if (estado.porcentaje >= 80) niveles.push(80);
  if (estado.porcentaje >= 100) niveles.push(100);
  for (const nivel of niveles) {
    if (!(await marcarAlerta(`gasto-${nivel}-${estado.mes}`))) continue;
    const para = await destinatariosAlerta();
    if (!para.length) continue;
    const asunto = nivel >= 100
      ? `Asistente IA pausado: se alcanzó el tope mensual de USD ${estado.tope}`
      : `Asistente IA: el gasto del mes va en ${estado.porcentaje} % del tope`;
    const html = `<p>El gasto estimado del asistente IA en ${estado.mes} es de <strong>USD ${estado.usd}</strong>
      de un tope de USD ${estado.tope} (${estado.porcentaje} %).</p>
      <p>${nivel >= 100
    ? 'El asistente quedó <strong>pausado</strong> hasta el próximo mes. La plataforma sigue funcionando normalmente. Para reanudarlo antes, suba el parámetro "Tope mensual USD" en Config_Parametros (asistente / Limites).'
    : 'Al llegar al 100 % el asistente se pausará hasta el próximo mes.'}</p>`;
    await enviarCorreo({ para, asunto, html });
  }
  return estado;
}

module.exports = { estadoGasto, revisarAlertas, mesBogota };
