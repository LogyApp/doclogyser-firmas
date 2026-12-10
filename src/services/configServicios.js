const pool = require('./db');

// ── Ajustes de los formularios de Recibo y Servicio por Operación (Config_Servicios) ──
// migraciones/2026-10-27_config_servicios.sql. Si una operación no tiene filas, los formularios
// funcionan como siempre. Para cada campo gana la fila más específica:
// Operación + Modalidad → Operación → Modalidad → fila por defecto (operación vacía).

// Campos que se pueden ajustar. tipo 'lista' = se escoge de un catálogo (datos_habilitados);
// 'busqueda' = se busca en un maestro grande (sin datos_habilitados ni valor por defecto);
// 'archivo' = adjunto; 'texto' = valor libre. bodyKey = nombre del campo en el formulario/API.
// tipoDato: el campo de texto puede ser Texto, Número o Lista según la operación (Config_Servicios.tipo_dato).
// Lista: se escoge entre las opciones que se escriben en datos_habilitados (separadas por coma).
const CAMPOS = {
  Recibo: [
    // Modalidad: modalidades permitidas en la operación y la que llega escogida (fila sin modalidad)
    { columna: 'Modalidad', etiqueta: 'Modalidad', tipo: 'lista', catalogo: 'modalidad', bodyKey: 'modalidad' },
    { columna: 'Cliente a Facturar', etiqueta: 'Cliente a Facturar', tipo: 'lista', catalogo: 'clienteCredito', bodyKey: 'clienteAFacturar' },
    // Categoria (Dynamic_Recibos.Categoria) = Id de Config_Categoria_Serv; se muestra la columna Categoria
    { columna: 'Categoria', etiqueta: 'Categoría', tipo: 'lista', catalogo: 'categoria', bodyKey: 'categoria' },
    { columna: 'Telefono', etiqueta: 'Teléfono', tipo: 'texto', bodyKey: 'telefono' },
    { columna: 'Email', etiqueta: 'Email', tipo: 'texto', bodyKey: 'email' },
    { columna: 'Observaciones', etiqueta: 'Observaciones', tipo: 'texto', bodyKey: 'observaciones' },
  ],
  Servicio: [
    { columna: 'Area', etiqueta: 'Área', tipo: 'lista', catalogo: 'area', bodyKey: 'area' },
    { columna: 'Actividad', etiqueta: 'Actividad', tipo: 'lista', catalogo: 'actividad', bodyKey: 'actividad' },
    // defectoBusqueda: admite valor por defecto (ID del maestro), escogido con un buscador
    { columna: 'Transportadora', etiqueta: 'Transportadora', tipo: 'busqueda', catalogo: 'transportadora', defectoBusqueda: true, bodyKey: 'transportadora' },
    { columna: 'Vehiculo', etiqueta: 'Vehículo', tipo: 'lista', catalogo: 'vehiculo', bodyKey: 'vehiculo' },
    { columna: 'Proveedor', etiqueta: 'Proveedor', tipo: 'busqueda', catalogo: 'proveedor', defectoBusqueda: true, bodyKey: 'proveedor' },
    { columna: 'PL1', etiqueta: 'Placa', tipo: 'busqueda', bodyKey: 'pl1' },
    { columna: 'Remolque', etiqueta: 'Remolque', tipo: 'texto', bodyKey: 'remolque' },
    { columna: 'Unidad', etiqueta: 'Unidad', tipo: 'lista', catalogo: 'unidad', bodyKey: 'unidad' },
    { columna: 'Cantidad', etiqueta: 'Cantidad', tipo: 'texto', bodyKey: 'cantidad' },
    { columna: 'Valor Unitario', etiqueta: 'Valor Unitario', tipo: 'texto', bodyKey: 'valorUnitario' },
    { columna: 'Origen', etiqueta: 'Origen', tipo: 'texto', tipoDato: true, bodyKey: 'origen' },
    { columna: 'Destino', etiqueta: 'Destino', tipo: 'texto', tipoDato: true, bodyKey: 'destino' },
    { columna: 'Manifiesto', etiqueta: 'Manifiesto', tipo: 'texto', bodyKey: 'manifiesto' },
    { columna: 'Etapa', etiqueta: 'Etapa', tipo: 'texto', tipoDato: true, bodyKey: 'etapa' },
    { columna: 'Muelle', etiqueta: 'Muelle', tipo: 'texto', tipoDato: true, bodyKey: 'muelle' },
    { columna: 'Hora Inicio', etiqueta: 'Hora Inicio', tipo: 'texto', bodyKey: 'horaInicio' },
    { columna: 'Duración', etiqueta: 'Duración', tipo: 'lista', catalogo: 'duracion', bodyKey: 'duracion' },
    { columna: 'Grupo Dtjo', etiqueta: 'Grupo Dtjo', tipo: 'lista', catalogo: 'grupoDtjo', bodyKey: 'grupoDtjo' },
    { columna: 'Auxiliares', etiqueta: 'Auxiliares', tipo: 'busqueda', bodyKey: 'auxiliares' },
    { columna: 'Notas', etiqueta: 'Notas', tipo: 'texto', bodyKey: 'notas' },
    { columna: 'Foto Documento', etiqueta: 'Foto Documento', tipo: 'archivo', bodyKey: 'fotoDocumento' },
    { columna: 'Foto Evidencia', etiqueta: 'Foto Evidencia', tipo: 'archivo', bodyKey: 'fotoEvidencia' },
    // Se muestra según la Forma de Pago (Transferencia): aquí solo cuenta "Editable en verde"
    { columna: 'Foto Transferencia', etiqueta: 'Foto Transferencia', tipo: 'archivo', bodyKey: 'fotoTransferencia', soloEditableValidado: true },
    { columna: 'Telefono', etiqueta: 'Teléfono', tipo: 'texto', bodyKey: 'telefono' },
    { columna: 'Observaciones', etiqueta: 'Observaciones', tipo: 'texto', bodyKey: 'observaciones' },
  ],
};

const SECCIONES = Object.keys(CAMPOS);
const MODALIDADES = ['RECAUDO', 'CREDITO'];
const TIPOS_DATO = ['Texto', 'Número', 'Lista'];

function normalizar(valor) {
  return String(valor == null ? '' : valor).normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
}

function lista(texto) {
  return String(texto || '').split(',').map((s) => s.trim()).filter(Boolean);
}

function campoDe(seccion, columna) {
  return (CAMPOS[seccion] || []).find((c) => normalizar(c.columna) === normalizar(columna)) || null;
}

function vacio(valor) {
  return valor === undefined || valor === null || String(valor).trim() === '';
}

function esNumero(valor) {
  return /^-?\d+([.,]\d+)?$/.test(String(valor).trim());
}

// Datos del recibo por los que se puede condicionar un campo ("mostrar solo si"), como el Show_If
// de AppSheet ([IdRecibo].[Cliente a Facturar]="COLTANQUES"). clave = dato en el contexto.
// Actividad: condición del servicio (Show_If [Actividad]=102 de AppSheet), solo campos del Servicio de
// una operación. No se resuelve aquí sino al escoger la actividad: el campo lleva condicionActividad y el
// formulario y aplicarConfig deciden con la actividad del servicio. "no es" = aparece con las demás.
const CONDICIONES = {
  'Cliente a Facturar': { clave: 'clienteAFacturar', catalogo: 'clienteCredito' },
  'Actividad': { clave: 'actividad', catalogo: 'actividad', porServicio: true },
  'Actividad no es': { clave: 'actividad', catalogo: 'actividad', porServicio: true, negar: true },
};

// { valores: [IDs], negar } de una fila con condición por Actividad, o null
function condicionActividadDe(fila) {
  const condicion = CONDICIONES[String(fila.condicion_campo || '').trim()];
  if (!condicion || !condicion.porServicio) return null;
  const valores = lista(fila.condicion_valores);
  return valores.length ? { valores, negar: !!condicion.negar } : null;
}

// ¿El campo aparece con esta actividad? Sin condición por Actividad, siempre.
function cumpleCondicionActividad(c, actividad) {
  const cond = c && c.condicionActividad;
  if (!cond) return true;
  const esta = !vacio(actividad) && cond.valores.includes(String(actividad).trim());
  return cond.negar ? !esta : esta;
}

// Etiqueta según la Actividad (Config_Servicios.etiqueta_por_actividad, solo campos del servicio):
// JSON [{ actividades: ['26'], etiqueta: 'Cantidad Inicial' }, ...] con IDs de Config_Actividad.
// Devuelve las reglas válidas; un texto dañado se toma como sin reglas.
function leerEtiquetasActividad(texto) {
  if (vacio(texto)) return [];
  try {
    const reglas = JSON.parse(texto);
    if (!Array.isArray(reglas)) return [];
    return reglas
      .map((r) => ({
        actividades: (Array.isArray(r && r.actividades) ? r.actividades : []).map((a) => String(a).trim()).filter((a) => /^\d+$/.test(a)),
        etiqueta: String((r && r.etiqueta) || '').trim().slice(0, 100),
      }))
      .filter((r) => r.actividades.length && r.etiqueta);
  } catch (e) {
    return [];
  }
}

// Valor por defecto según un dato (Config_Servicios.defecto_condicional, solo campos del servicio):
// JSON { segun: 'Actividad' | 'Categoria' | 'Cliente a Facturar', reglas: [{ valores: [IDs], defecto, productoMaquila }] }.
// Actividad = la del servicio (se aplica al escogerla); Categoria = la del recibo (Id de Config_Categoria_Serv);
// Cliente a Facturar = el del recibo (nombre de Maestro_Clientes_Credito, recibos CREDITO).
// productoMaquila: el valor es el Producto de Maestro_Productos_Maquila cuyo Código es el Manifiesto.
// Devuelve null si no hay reglas válidas (un texto dañado se toma como sin reglas).
const SEGUN_DEFECTO = ['Actividad', 'Categoria', 'Cliente a Facturar'];
// Según un dato del recibo: clave en el contexto de resolverConfig
const SEGUN_DEFECTO_RECIBO = { 'Categoria': 'categoria', 'Cliente a Facturar': 'clienteAFacturar' };
function leerDefectoCondicional(texto) {
  if (vacio(texto)) return null;
  try {
    const d = JSON.parse(texto);
    if (!d || !SEGUN_DEFECTO.includes(d.segun) || !Array.isArray(d.reglas)) return null;
    const reglas = d.reglas
      .map((r) => ({
        valores: (Array.isArray(r && r.valores) ? r.valores : []).map((v) => String(v).trim()).filter(Boolean),
        defecto: String((r && r.defecto) || '').trim().slice(0, 255),
        productoMaquila: !!(r && r.productoMaquila) && d.segun === 'Actividad',
      }))
      .map((r) => (r.productoMaquila ? { ...r, defecto: '' } : r))
      .filter((r) => r.valores.length && (r.defecto || r.productoMaquila));
    return reglas.length ? { segun: d.segun, reglas } : null;
  } catch (e) {
    return null;
  }
}

// ¿La fila aplica para este recibo? Sin condición siempre aplica.
function cumpleCondicion(fila, contexto) {
  const condicion = CONDICIONES[String(fila.condicion_campo || '').trim()];
  if (!condicion || condicion.porServicio) return true; // la de Actividad se decide con el servicio
  const valores = lista(fila.condicion_valores);
  if (!valores.length) return true;
  const actual = normalizar((contexto || {})[condicion.clave]);
  return !!actual && valores.some((v) => normalizar(v) === actual);
}

// Reglas de cada campo para una Operación y Modalidad, según el rol de quien llena el formulario:
// { [columna]: { etiqueta, visible, obligatorio, habilitados: [], defecto, paraRol, numerico, editableValidado } }
// visible ya considera el rol (si el campo es para otros roles, no aparece) y la condición
// ("mostrar solo si"): si el recibo no la cumple, el campo no aparece, no es obligatorio y no toma
// valor por defecto. contexto: datos del recibo, ej. { clienteAFacturar }.
async function resolverConfig({ seccion, operacion, modalidad, rol, contexto = {} }) {
  let filas = [];
  try {
    // La fila por defecto (todas las operaciones) queda con operacion NULL: la llave foránea a
    // Maestro_Operaciones no admite '' y un trigger convierte el vacío en NULL al guardar.
    [filas] = await pool.execute(
      'SELECT * FROM Config_Servicios WHERE seccion = ? AND (operacion IS NULL OR operacion IN (?, \'\'))',
      [seccion, operacion || '']
    );
  } catch (err) {
    console.error('[configServicios] No se pudo leer Config_Servicios; formularios sin ajustes:', err.message);
    return {};
  }
  const mod = String(modalidad || '').toUpperCase();
  const prioridad = (f) => (f.operacion ? 2 : 0) + (f.modalidad ? 1 : 0);
  const elegidas = {};
  filas
    .filter((f) => !f.modalidad || String(f.modalidad).toUpperCase() === mod)
    .forEach((f) => {
      const campo = campoDe(seccion, f.columna_origen);
      if (!campo) return;
      const actual = elegidas[campo.columna];
      if (!actual || prioridad(f) > prioridad(actual)) elegidas[campo.columna] = f;
    });

  const rolNorm = normalizar(rol);
  const config = {};
  Object.entries(elegidas).forEach(([columna, f]) => {
    const campo = campoDe(seccion, columna);
    const roles = lista(f.rol);
    const paraRol = !roles.length || roles.some((r) => normalizar(r) === rolNorm);
    const aplica = cumpleCondicion(f, contexto);
    const esLista = !!campo.tipoDato && normalizar(f.tipo_dato) === 'lista'; // Origen, Destino, Etapa y Muelle con opciones
    const soloVerde = !!campo.soloEditableValidado; // no se oculta ni se vuelve obligatorio
    // Valor por defecto según la Categoría o el Cliente a Facturar del recibo (gana sobre el valor por
    // defecto) o según la Actividad
    const condicional = seccion === 'Servicio' && f.operacion ? leerDefectoCondicional(f.defecto_condicional) : null;
    const datoRecibo = condicional && SEGUN_DEFECTO_RECIBO[condicional.segun] ? contexto[SEGUN_DEFECTO_RECIBO[condicional.segun]] : null;
    const reglaCategoria = !vacio(datoRecibo)
      ? condicional.reglas.find((r) => r.valores.some((v) => normalizar(v) === normalizar(datoRecibo))) : null;
    config[columna] = {
      etiqueta: String(f.etiqueta_columna || '').trim() || campo.etiqueta,
      // Con estas actividades el formulario de servicio cambia la etiqueta (las demás usan "etiqueta")
      etiquetasActividad: seccion === 'Servicio' && f.operacion ? leerEtiquetasActividad(f.etiqueta_por_actividad) : [],
      visible: (soloVerde || Number(f.visible) === 1) && paraRol && aplica,
      obligatorio: !soloVerde && Number(f.obligatorio) === 1 && aplica,
      habilitados: (campo.tipo === 'lista' || esLista) ? lista(f.datos_habilitados) : [],
      lista: esLista,
      defecto: aplica && (campo.tipo === 'lista' || campo.tipo === 'texto' || campo.defectoBusqueda)
        ? (reglaCategoria ? reglaCategoria.defecto : String(f.valor_defecto || '').trim()) : '',
      // Con estas actividades el formulario de servicio llena el campo (al crear y mientras no lo cambien a mano)
      defectosActividad: aplica && condicional && condicional.segun === 'Actividad' ? condicional.reglas : [],
      // Aparece solo con (o sin) estas actividades: { valores, negar }
      condicionActividad: seccion === 'Servicio' && f.operacion && campo.columna !== 'Actividad' ? condicionActividadDe(f) : null,
      paraRol,
      orden: f.orden == null ? null : Number(f.orden), // posición en el formulario (1 = primero)
      numerico: !!campo.tipoDato && normalizar(f.tipo_dato) === 'numero', // Origen, Destino, Etapa y Muelle: solo números
      editableValidado: Number(f.editable_validado) === 1, // se puede cambiar con el servicio en verde
      tipo: campo.tipo,
      bodyKey: campo.bodyKey,
    };
  });
  // Transportadora y Proveedor por defecto: el formulario muestra el nombre, no el ID
  for (const [columna, c] of Object.entries(config)) {
    const campo = campoDe(seccion, columna);
    if (campo.defectoBusqueda && c.defecto) {
      const [o] = await opcionesCatalogo(campo.catalogo, '', { id: c.defecto }).catch(() => []);
      c.defectoTexto = o ? o.texto : c.defecto;
    }
  }
  return config;
}

// Aplica las reglas a los datos que llegan a la API (body con los bodyKey del formulario).
// - crear: los campos vacíos con valor por defecto lo toman (también los que el rol no ve).
// - obligatorio: el campo visible no puede quedar vacío (en edición cuenta el valor guardado).
// - datos_habilitados: el valor debe estar en la lista; en edición se acepta el valor que ya
//   tenía guardado aunque hoy no esté habilitado (temporadas).
// anteriores: valores guardados por bodyKey (edición). archivos: { bodyKey: true } si hay adjunto.
// config: reglas ya resueltas (para no consultarlas de nuevo en cada fila de la carga masiva).
// soloPresentes: solo se revisan los campos que trae body (la carga masiva no tiene todos).
// Devuelve null si todo está bien o el mensaje de error.
async function aplicarConfig({ seccion, operacion, modalidad, rol, body, anteriores = null, archivos = {}, crear = true, prefijo = '', config = null, soloPresentes = false, contexto = {} }) {
  if (!config) config = await resolverConfig({ seccion, operacion, modalidad, rol, contexto });
  // La Actividad va primero: de ella dependen los valores por defecto según la actividad
  if (crear && config.Actividad && config.Actividad.defecto && vacio(body.actividad)
    && !(soloPresentes && !Object.prototype.hasOwnProperty.call(body, 'actividad'))) {
    body.actividad = config.Actividad.defecto;
  }
  const actividadServicio = !vacio(body.actividad) ? body.actividad : (anteriores ? anteriores.actividad : '');
  for (const [columna, c] of Object.entries(config)) {
    const key = c.bodyKey;
    if (soloPresentes && !Object.prototype.hasOwnProperty.call(body, key)) continue;
    const anterior = anteriores ? anteriores[key] : undefined;
    // Con una actividad para la que el campo no aparece: no es obligatorio ni toma valor por defecto
    if (!cumpleCondicionActividad(c, actividadServicio)) continue;
    if (crear && vacio(body[key]) && c.defectosActividad && c.defectosActividad.length && !vacio(body.actividad)) {
      const regla = c.defectosActividad.find((r) => r.valores.includes(String(body.actividad).trim()));
      if (regla && regla.productoMaquila && !vacio(body.manifiesto)) {
        body[key] = await productoMaquila(body.manifiesto);
      } else if (regla && regla.defecto) {
        body[key] = regla.defecto;
      }
    }
    if (crear && c.defecto && vacio(body[key])) body[key] = c.defecto;

    if (c.tipo === 'archivo') {
      if (c.visible && c.obligatorio && !archivos[key] && vacio(anterior)) {
        return `${prefijo}"${c.etiqueta}" es obligatorio en la operación ${operacion}.`;
      }
      continue;
    }

    const valor = (body[key] !== undefined) ? body[key] : anterior;
    if (c.visible && c.obligatorio && vacio(valor)) {
      return `${prefijo}"${c.etiqueta}" es obligatorio en la operación ${operacion}.`;
    }
    if (c.numerico && !vacio(body[key]) && !esNumero(body[key]) && normalizar(body[key]) !== normalizar(anterior)) {
      return `${prefijo}"${c.etiqueta}" debe ser un número en la operación ${operacion}.`;
    }
    if (c.habilitados.length && !vacio(valor)) {
      const permitido = c.habilitados.some((h) => normalizar(h) === normalizar(valor));
      const igualAnterior = !vacio(anterior) && normalizar(anterior) === normalizar(valor);
      if (!permitido && !igualAnterior) {
        return `${prefijo}El valor "${valor}" no está habilitado en "${c.etiqueta}" para la operación ${operacion}.`;
      }
    }
  }
  return null;
}

// Producto de Maestro_Productos_Maquila con ese Código ('' si no existe)
async function productoMaquila(codigo) {
  if (vacio(codigo)) return '';
  try {
    const [r] = await pool.execute('SELECT Producto FROM Maestro_Productos_Maquila WHERE `Código` = ? LIMIT 1', [String(codigo).trim()]);
    return r.length ? String(r[0].Producto || '') : '';
  } catch (e) {
    console.error('[configServicios] No se pudo leer Maestro_Productos_Maquila:', e.message);
    return '';
  }
}

// ¿El campo se muestra aunque la modalidad normalmente no lo use? (Manifiesto y Teléfono del
// servicio son de CREDITO, pero una operación puede habilitarlos en RECAUDO).
function visibleEnConfig(config, columna) {
  return !!(config[columna] && config[columna].visible);
}

// Opciones de un catálogo para la pestaña Ajustes Servicios: [{ valor, texto }]
// Transportadora y Proveedor son maestros grandes: se buscan por texto (q) o por ID (id), máximo 50.
async function opcionesCatalogo(catalogo, operacion, { q = '', id = '' } = {}) {
  const op = String(operacion || '').trim();
  const maestros = {
    transportadora: { tabla: 'Maestro_Transportadora', columna: 'Transportadora' },
    proveedor: { tabla: 'Maestro_Proveedor', columna: 'Proveedor' },
  };
  if (maestros[catalogo]) {
    const { tabla, columna } = maestros[catalogo];
    const texto = String(q || '').trim();
    const [r] = id
      ? await pool.execute(`SELECT ID AS valor, \`${columna}\` AS texto FROM ${tabla} WHERE ID = ? LIMIT 1`, [String(id)])
      : await pool.execute(
        `SELECT ID AS valor, \`${columna}\` AS texto FROM ${tabla} WHERE \`${columna}\` COLLATE utf8mb4_unicode_ci LIKE ?
          ORDER BY (\`${columna}\` COLLATE utf8mb4_unicode_ci LIKE ?) DESC, \`${columna}\` ASC LIMIT 50`,
        [`%${texto}%`, `${texto}%`]
      );
    return r.map((x) => ({ valor: String(x.valor), texto: String(x.texto || '') }));
  }
  switch (catalogo) {
    case 'area': {
      // Solo las áreas operativas (las mismas que muestra el formulario de servicio)
      const [r] = await pool.execute(
        `SELECT ID AS valor, AREA AS texto FROM Config_Area WHERE OPERATIVO = 'V' ${op ? 'AND `OPERACIÓN` = ?' : ''} ORDER BY AREA`,
        op ? [op] : []
      );
      return r.map((x) => ({ valor: String(x.valor), texto: `${x.valor} · ${x.texto}` }));
    }
    case 'actividad': {
      const [r] = await pool.execute(
        `SELECT ID AS valor, Actividad AS texto FROM Config_Actividad ${op ? 'WHERE `Operación` = ?' : ''} ORDER BY Actividad`,
        op ? [op] : []
      );
      return r.map((x) => ({ valor: String(x.valor), texto: `${x.valor} · ${x.texto}` }));
    }
    case 'categoria': {
      // Config_Categoria_Serv de la operación: se guarda el Id y se muestra la Categoría con su
      // Cliente a Facturar (una operación puede tener la misma categoría para dos clientes)
      const [r] = await pool.execute(
        `SELECT Id AS valor, Categoria AS texto, \`CLIENTE A FACTURAR\` AS cliente FROM Config_Categoria_Serv
          ${op ? 'WHERE `Operación` = ?' : ''} ORDER BY Categoria, \`CLIENTE A FACTURAR\``,
        op ? [op] : []
      );
      return r.map((x) => ({ valor: String(x.valor), texto: `${x.texto}${x.cliente ? ` · ${x.cliente}` : ''}` }));
    }
    case 'vehiculo': {
      const [r] = await pool.execute('SELECT Vehiculo AS valor FROM Config_Vehiculo ORDER BY Vehiculo');
      return r.map((x) => ({ valor: x.valor, texto: x.valor }));
    }
    case 'unidad': {
      const [r] = await pool.execute('SELECT Unidad AS valor FROM Config_Unidad ORDER BY Unidad');
      return r.map((x) => ({ valor: x.valor, texto: x.valor }));
    }
    case 'duracion': {
      const [r] = await pool.execute('SELECT `Duración` AS valor FROM `Config_Duración` ORDER BY Tiempo');
      return r.map((x) => ({ valor: x.valor, texto: x.valor }));
    }
    case 'clienteCredito': {
      const [r] = await pool.execute('SELECT DISTINCT `Cliente a Facturar` AS valor FROM Maestro_Clientes_Credito WHERE `Cliente a Facturar` IS NOT NULL ORDER BY `Cliente a Facturar`');
      return r.map((x) => ({ valor: x.valor, texto: x.valor }));
    }
    case 'modalidad':
      return MODALIDADES.map((m) => ({ valor: m, texto: m }));
    case 'grupoDtjo':
      return [{ valor: 'GRUPAL', texto: 'GRUPAL' }, { valor: 'INDIVIDUAL', texto: 'INDIVIDUAL' }];
    default:
      return [];
  }
}

// Permisos de la pestaña Ajustes Servicios (Config_Parametros facturacion / Ajustes_Servicios).
// Quién ve la pestaña lo decide Maestro_Menu (Sección Ajustes_Servicios).
const P_EDITAR = 'Roles que pueden crear y editar ajustes de servicios';
const P_ELIMINAR = 'Roles que pueden eliminar ajustes de servicios';
const DEFAULTS_PERMISOS = { [P_EDITAR]: 'Facturación, Sistema', [P_ELIMINAR]: 'Sistema' };

async function permisosAjustesServicios(rol) {
  const mapa = { ...DEFAULTS_PERMISOS };
  try {
    const [rows] = await pool.execute(
      "SELECT Concepto, Parametro FROM Config_Parametros WHERE Modulo = 'facturacion' AND Seccion = 'Ajustes_Servicios'"
    );
    rows.forEach((r) => { mapa[r.Concepto] = r.Parametro == null ? '' : String(r.Parametro); });
  } catch (err) {
    console.error('[configServicios] No se pudieron leer los permisos de Ajustes Servicios:', err.message);
  }
  const rolNorm = normalizar(rol);
  const enLista = (texto) => !!rolNorm && lista(texto).some((r) => normalizar(r) === rolNorm);
  return { editar: enLista(mapa[P_EDITAR]), eliminar: enLista(mapa[P_ELIMINAR]) };
}

module.exports = {
  CAMPOS, SECCIONES, MODALIDADES, TIPOS_DATO,
  CONDICIONES, campoDe, esNumero, resolverConfig, aplicarConfig, visibleEnConfig, opcionesCatalogo, normalizar, lista,
  permisosAjustesServicios, leerEtiquetasActividad, leerDefectoCondicional, productoMaquila, SEGUN_DEFECTO, cumpleCondicionActividad,
};
