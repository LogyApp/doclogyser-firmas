const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

test.after(async () => {
  try {
    const pool = require('../src/services/db');
    await pool.end();
  } catch { /* ignore */ }
  // Cerrar Chrome compartido si Puppeteer fue invocado en las pruebas
  try {
    const renderer = require('../src/services/renderer');
    if (typeof renderer.cerrarNavegador === 'function') await renderer.cerrarNavegador();
  } catch { /* ignore */ }
  setTimeout(() => process.exit(0), 150).unref();
});

test('migración 2026-12-01_logyser_educativo.sql crea tablas Edu_*, Maestro_Menu, Config_Parametros con Descripcion y plantilla Doc 97', () => {
  const sql = fs.readFileSync(path.join(ROOT, 'migraciones', '2026-12-01_logyser_educativo.sql'), 'utf8');

  for (const tabla of ['Edu_Cursos', 'Edu_Modulos', 'Edu_Lecciones', 'Edu_Preguntas', 'Edu_Inscripciones', 'Edu_Progreso_Lecciones']) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS ${tabla}`, 'i'));
  }

  assert.match(sql, /INSERT INTO Maestro_Menu/i);
  assert.match(sql, /'LogyserEducativo'/);
  assert.match(sql, /CoorSelección, Directorth, Calidad, Sistema/);

  assert.match(sql, /INSERT INTO Config_Parametros \(Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion\)/i);
  assert.match(sql, /'Roles superadministradores'/);
  assert.match(sql, /'Mapeo rol a area'/);
  assert.match(sql, /'Rol firmante institucional'/);

  assert.match(sql, /INSERT INTO Maestro_Plantillas/i);
  assert.match(sql, /'certificado_capacitacion',\s*97/);
  assert.ok(fs.existsSync(path.join(ROOT, 'migraciones', 'plantillas', 'certificado_capacitacion.html')));
});

test('configEducativo resuelve superadministradores (CoorSelección, Directorth, Calidad, Sistema) y áreas por rol', async () => {
  require('dotenv').config({ path: path.join(ROOT, '.env') });
  const { obtenerConfigEducativoParaRol } = require('../src/services/configEducativo');

  for (const rolSuper of ['CoorSelección', 'Directorth', 'Calidad', 'Sistema']) {
    const cfg = await obtenerConfigEducativoParaRol(rolSuper);
    assert.equal(cfg.esSuperAdmin, true, `${rolSuper} debe ser superadministrador`);
    assert.equal(cfg.diasMaxProgramacion, 15);
  }

  const sst = await obtenerConfigEducativoParaRol('LiderSst');
  assert.equal(sst.esSuperAdmin, false);
  assert.equal(sst.areaAsignada, 'SST');

  const jur = await obtenerConfigEducativoParaRol('Juridica');
  assert.equal(jur.esSuperAdmin, false);
  assert.equal(jur.areaAsignada, 'Jurídica');

  const nom = await obtenerConfigEducativoParaRol('Nomina');
  assert.equal(nom.esSuperAdmin, false);
  assert.equal(nom.areaAsignada, 'Nómina');
});

test('cursoAplicaATrabajador evalúa TODOS, SEGMENTADO, MANUAL, completados y fecha_programacion', () => {
  const { cursoAplicaATrabajador } = require('../src/services/educativoService');
  const trabajador = {
    cargo: 'AUXILIAR LOGISTICO',
    operacion: 'Pepsico Guarne',
    regional: 'ANTIOQUIA',
    grupoNomina: 'Operativo',
  };

  assert.equal(
    cursoAplicaATrabajador({ estado: 'PUBLICADO', alcance_tipo: 'TODOS' }, trabajador, null),
    true
  );
  assert.equal(
    cursoAplicaATrabajador({ estado: 'BORRADOR', alcance_tipo: 'TODOS' }, trabajador, null),
    false
  );
  assert.equal(
    cursoAplicaATrabajador({
      estado: 'PUBLICADO',
      alcance_tipo: 'SEGMENTADO',
      alcance_filtro: { cargos: ['Auxiliar Logístico'], regionales: ['Antioquia'] },
    }, trabajador, null),
    true
  );
  assert.equal(
    cursoAplicaATrabajador({
      estado: 'PUBLICADO',
      alcance_tipo: 'SEGMENTADO',
      alcance_filtro: { cargos: ['DIRECTOR TALENTO HUMANO'] },
    }, trabajador, null),
    false
  );
  assert.equal(
    cursoAplicaATrabajador({ estado: 'PUBLICADO', alcance_tipo: 'MANUAL' }, trabajador, null),
    false
  );
  assert.equal(
    cursoAplicaATrabajador({ estado: 'PUBLICADO', alcance_tipo: 'MANUAL' }, trabajador, { asignacion_manual: 1 }),
    true
  );
  assert.equal(
    cursoAplicaATrabajador({ estado: 'ARCHIVADO', alcance_tipo: 'MANUAL' }, trabajador, { estado: 'COMPLETADO' }),
    true
  );
  // Fecha de programación futura oculta el curso hasta su fecha
  assert.equal(
    cursoAplicaATrabajador({ estado: 'PUBLICADO', alcance_tipo: 'TODOS', fecha_programacion: '2099-12-31' }, trabajador, null),
    false
  );
  assert.equal(
    cursoAplicaATrabajador({ estado: 'PUBLICADO', alcance_tipo: 'TODOS', fecha_programacion: '2025-01-01' }, trabajador, null),
    true
  );
});

test('buscarTrabajadoresActivos permite búsqueda en minúsculas (collation utf8mb4_bin) y devuelve nombres limpios', async () => {
  require('dotenv').config({ path: path.join(ROOT, '.env') });
  const { buscarTrabajadoresActivos } = require('../src/services/educativoService');
  const res = await buscarTrabajadoresActivos('jose');
  assert.ok(Array.isArray(res) && res.length > 0, 'Debe encontrar colaboradores activos buscando en minúsculas');
  assert.doesNotMatch(res[0].nombre, /\*\*/, 'El nombre no debe incluir el prefijo CÉDULA **');
});

test('certificadoEducativo genera HTML limpio y Buffer PDF válido (%PDF-)', async () => {
  require('dotenv').config({ path: path.join(ROOT, '.env') });
  const { construirHtmlCertificado, generarPreviewCertificadoPDF, TIPO_DOC_CAPACITACIONES } = require('../src/services/certificadoEducativo');
  assert.equal(TIPO_DOC_CAPACITACIONES, 97);

  const cursoPrueba = {
    id: 1,
    titulo: 'Inducción Corporativa Logyser',
    categoria: 'Inducción',
    area_propietaria: 'Talento Humano',
    duracion_horas: 0.75,
    duracion_minutos: 45,
    responsable_nombre: '1017197170 ** Jose Agudelo',
    responsable_cargo: 'Coordinador de Selección',
  };

  const html = await construirHtmlCertificado({
    curso: cursoPrueba,
    trabajador: {
      nombre: 'CARLOS PEREZ',
      identificacion: '1017000001',
      cargo: 'AUXILIAR LOGISTICO',
    },
    fechaAprobacion: new Date('2026-12-01T12:00:00-05:00'),
    puntaje: 95,
    codigoCertificado: 'LGY-CAP-1-20261201-ABCD',
  });

  assert.match(html, /CARLOS PEREZ/);
  assert.match(html, /Inducción Corporativa Logyser/);
  assert.match(html, /LGY-CAP-1-20261201-ABCD/);
  assert.match(html, /<div>Capacitaciones<\/div>/);
  assert.doesNotMatch(html, /Documento Tipo 97 · Capacitaciones/);
  assert.match(html, /45 minutos/);
  assert.match(html, /Jose Agudelo/);
  assert.doesNotMatch(html, /1017197170 \*\*/);

  const buf = await generarPreviewCertificadoPDF(cursoPrueba);
  assert.equal(Buffer.isBuffer(buf), true, 'Debe devolver un Node Buffer (no Uint8Array crudo)');
  assert.equal(buf.slice(0, 5).toString('ascii'), '%PDF-');
});

test('integración TalentHub (Logyser Educativo) y Portal Empleado sin referencias visibles a Doc 97', () => {
  const thHtml = fs.readFileSync(path.join(ROOT, 'src', 'views', 'talenthub', 'index.html'), 'utf8');
  const thRoute = fs.readFileSync(path.join(ROOT, 'src', 'routes', 'talenthub.js'), 'utf8');
  const empHtml = fs.readFileSync(path.join(ROOT, 'src', 'views', 'empleado', 'index.html'), 'utf8');
  const empRoute = fs.readFileSync(path.join(ROOT, 'src', 'routes', 'empleado.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'logyser-educativo.css'), 'utf8');
  const empJs = fs.readFileSync(path.join(ROOT, 'public', 'js', 'empleado-capacitaciones.js'), 'utf8');
  const adminJs = fs.readFileSync(path.join(ROOT, 'public', 'js', 'talenthub-educativo.js'), 'utf8');

  assert.match(thHtml, /tabContentLogyserEducativo/);
  assert.match(thHtml, /inicializarLogyserEducativo/);
  assert.match(thHtml, /talenthub-educativo\.js/);
  assert.match(thRoute, /router\.use\('\/api\/educativo'/);
  assert.match(thRoute, /Edu_Inscripciones/);

  assert.match(empHtml, /data-tab="capacitaciones"/);
  assert.match(empHtml, /id="pane-capacitaciones"/);
  assert.match(empHtml, /empleado-capacitaciones\.js/);
  assert.match(empRoute, /router\.use\('\/api\/capacitaciones'/);
  assert.match(empRoute, /'capacitaciones'/);

  // Estado verde al completar lección estilo Udemy + PowerPoint + Switcher móvil
  assert.match(css, /\.edu-lesson-row\.is-done/);
  assert.match(css, /\.edu-mobile-switcher/);
  assert.match(empJs, /empCapCompletarYAvanzar/);
  assert.match(empJs, /resolverUrlEmbebida/);
  assert.match(empJs, /view\.officeapps\.live\.com\/op\/embed\.aspx/);
  assert.match(empJs, /empCapMobileVista/);

  // Reglas de UI: sin referencias visibles a Doc 97, segmentado por defecto, responsable solo lectura, programación y facetas 4 vías
  assert.doesNotMatch(adminJs, /Doc\.\s*97|Documento Tipo 97|TH-F-097/i);
  assert.doesNotMatch(empJs, /Doc\.\s*97|Documento Tipo 97/i);
  assert.match(adminJs, /alcance_tipo:\s*'SEGMENTADO'/);
  assert.match(adminJs, /readonly disabled/);
  assert.match(adminJs, /fecha_programacion/);
  assert.match(adminJs, /calcularFacetasAudiencia/);
  assert.match(adminJs, /eduToggleAudienciaPreview/);
});

test('obtenerCatalogosAdmin devuelve audienciaMatriz y obtenerAudienciaPreview filtra en 4 vías correctamente', async () => {
  require('dotenv').config({ path: path.join(ROOT, '.env') });
  const { obtenerConfigEducativoParaRol } = require('../src/services/configEducativo');
  const { obtenerCatalogosAdmin, obtenerAudienciaPreview } = require('../src/services/educativoService');

  const cfg = await obtenerConfigEducativoParaRol('Sistema');
  const catalogos = await obtenerCatalogosAdmin(cfg);
  assert.ok(Array.isArray(catalogos.audienciaMatriz) && catalogos.audienciaMatriz.length > 0, 'audienciaMatriz debe contener combinaciones activas');
  const muestra = catalogos.audienciaMatriz.find(m => m.cargo && m.regional && m.operacion);
  assert.ok(muestra, 'Debe existir al menos una combinación completa (cargo/regional/operacion)');
  assert.ok(muestra.total > 0);

  // Filtrar por el cargo de la muestra debe devolver colaboradores de ese cargo
  const porCargo = await obtenerAudienciaPreview('SEGMENTADO', { cargos: [muestra.cargo] });
  assert.ok(porCargo.total >= muestra.total);
  assert.equal(porCargo.colaboradores.length, porCargo.total);
  assert.ok(porCargo.colaboradores.every(c => c.cargo.trim().toLowerCase() === muestra.cargo.trim().toLowerCase()));

  // Filtrar simultáneamente por cargo + regional + operacion
  const combinado = await obtenerAudienciaPreview('SEGMENTADO', {
    cargos: [muestra.cargo],
    regionales: [muestra.regional],
    operaciones: [muestra.operacion],
  });
  assert.ok(combinado.total >= muestra.total);
  assert.ok(combinado.colaboradores.every(c =>
    c.cargo.trim().toLowerCase() === muestra.cargo.trim().toLowerCase() &&
    c.regional.trim().toLowerCase() === muestra.regional.trim().toLowerCase() &&
    c.operacion.trim().toLowerCase() === muestra.operacion.trim().toLowerCase()
  ));

  // MANUAL sin cédulas devuelve 0 colaboradores
  const manualVacio = await obtenerAudienciaPreview('MANUAL', {}, []);
  assert.equal(manualVacio.total, 0);
});

test('notificacionEducativo: lotes BCC, parámetros en Config_Parametros, HTML corporativo y vista previa segura', async () => {
  require('dotenv').config({ path: path.join(ROOT, '.env') });
  const { obtenerConfigEducativoParaRol } = require('../src/services/configEducativo');
  const { dividirEnLotes, construirHtmlCorreoCurso, previsualizarNotificacionCurso } = require('../src/services/notificacionEducativo');

  // Migración de notificaciones presente e idempotente con Descripcion
  const sql = fs.readFileSync(path.join(ROOT, 'migraciones', '2026-12-02_logyser_educativo_notificaciones.sql'), 'utf8');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS Edu_Notificaciones_Log/i);
  assert.match(sql, /'Habilitar notificaciones de correo en Logyser Educativo'/);
  assert.match(sql, /https:\/\/digital\.logyser\.com\/empleado/);

  // Parámetros resueltos desde BD
  const cfg = await obtenerConfigEducativoParaRol('CoorSelección');
  assert.equal(cfg.notificacionesHabilitadas, true);
  assert.equal(cfg.tamanoLoteBcc, 40);
  assert.equal(cfg.limiteDiarioDestinatarios, 2000);
  assert.equal(cfg.horasEnfriamientoReenvio, 24);
  assert.equal(cfg.pausaEntreLotesSeg, 5);
  assert.equal(cfg.urlPortalEmpleado, 'https://digital.logyser.com/empleado');

  // División en lotes BCC (928 correos en lotes de 40 = 24 lotes)
  const correosMock = Array.from({ length: 928 }, (_, i) => `user${i}@example.com`);
  const lotes = dividirEnLotes(correosMock, 40);
  assert.equal(lotes.length, 24);
  assert.equal(lotes[0].length, 40);
  assert.equal(lotes[23].length, 8);

  // HTML corporativo con logo azul #1B2A5E y URL digital.logyser.com/empleado
  const html = construirHtmlCorreoCurso({
    curso: {
      titulo: 'Gestión de Emociones en el CEDI',
      categoria: 'Curso',
      area_propietaria: 'Talento Humano',
      duracion_minutos: 55,
      obligatorio: 1,
      emite_certificado: 1,
    },
    urlPortal: cfg.urlPortalEmpleado,
    notaAdicional: 'Plazo máximo: viernes 6 p.m.',
  });
  assert.match(html, /#1B2A5E/);
  assert.match(html, /cid:logo-logyser-header/);
  assert.match(html, /https:\/\/digital\.logyser\.com\/empleado/);
  assert.match(html, /Plazo máximo: viernes 6 p\.m\./);
  assert.doesNotMatch(html, /Doc\.\s*97|Documento Tipo 97/i);

  // Vista previa en BD para el borrador #1 (bloquea correctamente por estar en BORRADOR, sin enviar correos)
  const preview = await previsualizarNotificacionCurso(1, cfg, 'PENDIENTES');
  assert.equal(preview.curso.estado, 'BORRADOR');
  assert.equal(preview.puedeEnviar, false);
  assert.match(preview.motivoBloqueo, /PUBLICADOS/i);
  assert.equal(preview.tamanoLote, 40);
  assert.equal(preview.limiteDiario, 2000);
});

test('integración Logyser Educativo -> Registro de Participación (SST y TalentHub, agrupado por Operación, solo quitar y sin evaluación de eficacia)', async () => {
  require('dotenv').config({ path: path.join(ROOT, '.env') });
  const { obtenerConfigEducativoParaRol, rolGestionaRegistroEducativo } = require('../src/services/configEducativo');
  const {
    moduloDestinoParticipacion,
    construirTextosParticipacion,
    agruparColaboradoresPorOperacion,
  } = require('../src/services/participacionEducativo');

  // Migración presente e idempotente
  const sql = fs.readFileSync(path.join(ROOT, 'migraciones', '2026-12-07_logyser_educativo_participacion.sql'), 'utf8');
  assert.match(sql, /edu_curso_id/);
  assert.match(sql, /generar_registro_participacion/);
  assert.match(sql, /Plantilla tema registro participacion educativo/);
  assert.match(sql, /Plantilla objetivo registro participacion educativo/);

  // Destino según Área Propietaria
  assert.equal(moduloDestinoParticipacion('SST'), 'sst');
  assert.equal(moduloDestinoParticipacion('sst'), 'sst');
  assert.equal(moduloDestinoParticipacion('Talento Humano'), 'talenthub');
  assert.equal(moduloDestinoParticipacion('Nómina'), 'talenthub');
  assert.equal(moduloDestinoParticipacion('Facturación'), 'talenthub');

  // Agrupación estricta por Operación (1 grupo por operación incluso con 1 persona)
  const grupos = agruparColaboradoresPorOperacion([
    { identificacion: '1', operacion: 'Pepsico Guarne', regional: 'ANTIOQUIA' },
    { identificacion: '2', operacion: 'Pepsico Guarne', regional: 'ANTIOQUIA' },
    { identificacion: '3', operacion: 'Cedi Vegas', regional: 'ANTIOQUIA' },
  ]);
  assert.equal(grupos.length, 2);
  assert.equal(grupos.find((g) => g.operacion === 'Cedi Vegas').colaboradores.length, 1);
  assert.equal(grupos.find((g) => g.operacion === 'Pepsico Guarne').colaboradores.length, 2);

  // Textos desde Config_Parametros y roles autorizados por módulo
  const cfg = await obtenerConfigEducativoParaRol('CoorSelección');
  const textos = construirTextosParticipacion({
    titulo: 'Manejo Seguro de Cargas',
    fecha_programacion: '2099-12-20',
  }, cfg);
  assert.match(textos.tema, /Manejo Seguro de Cargas/);
  assert.match(textos.objetivo, /Manejo Seguro de Cargas/);
  assert.match(textos.objetivo, /20\/12\/2099/);

  assert.equal(await rolGestionaRegistroEducativo('AuxSst', 'sst'), true);
  assert.equal(await rolGestionaRegistroEducativo('Coordinador', 'sst'), false);
  assert.equal(await rolGestionaRegistroEducativo('Coordinador', 'talenthub'), true);
  assert.equal(await rolGestionaRegistroEducativo('Auxiliar', 'talenthub'), true);

  // Verificación de blindaje en participacion.js, form.html y vistas
  const partJs = fs.readFileSync(path.join(ROOT, 'src', 'routes', 'participacion.js'), 'utf8');
  const formHtml = fs.readFileSync(path.join(ROOT, 'src', 'views', 'formparticipacion', 'form.html'), 'utf8');
  const thHtml = fs.readFileSync(path.join(ROOT, 'src', 'views', 'talenthub', 'index.html'), 'utf8');
  const sstHtml = fs.readFileSync(path.join(ROOT, 'src', 'views', 'sst', 'index.html'), 'utf8');
  const eduAdminJs = fs.readFileSync(path.join(ROOT, 'public', 'js', 'talenthub-educativo.js'), 'utf8');

  assert.match(partJs, /soloQuitarAsistentes:\s*esEducativo/);
  assert.match(partJs, /solo puedes quitar participantes, no adicionar nuevos/);
  assert.match(partJs, /WHEN a\.edu_curso_id IS NOT NULL THEN 'COMPLETADO'/);
  assert.match(partJs, /no requieren evaluación de eficacia/);
  assert.match(formHtml, /renderListaSoloQuitarEdu/);
  assert.match(thHtml, /it\.formacion_eficaz != null \|\| it\.edu_curso_id/);
  assert.match(sstHtml, /Logyser Educativo/);
  assert.match(eduAdminJs, /renderBloqueGenerarParticipacion/);
});

test('formato EVALUACION en Logyser Educativo: plantilla vertical, adaptación por área, respuestas verdes/rojas, firma y PDF válido', async () => {
  require('dotenv').config({ path: path.join(ROOT, '.env') });
  const { obtenerDeclaracionEvaluacion } = require('../src/services/configEducativo');
  const {
    NOMBRE_PLANTILLA_EVAL,
    construirHtmlEvaluacion,
    generarPreviewCertificadoPDF,
  } = require('../src/services/certificadoEducativo');

  assert.equal(NOMBRE_PLANTILLA_EVAL, 'evaluacion_capacitacion_educativo');
  assert.ok(fs.existsSync(path.join(ROOT, 'migraciones', 'plantillas', 'evaluacion_capacitacion_educativo.html')));

  const sql = fs.readFileSync(path.join(ROOT, 'migraciones', '2026-12-07_logyser_educativo_formato_evaluacion.sql'), 'utf8');
  assert.match(sql, /formato_documento/);
  assert.match(sql, /respuestas_evaluacion/);
  assert.match(sql, /firma_trabajador_url/);
  assert.match(sql, /Declaracion evaluacion educativa SST/);
  assert.match(sql, /Declaracion evaluacion educativa General/);

  const declSst = await obtenerDeclaracionEvaluacion('SST');
  const declNom = await obtenerDeclaracionEvaluacion('Nómina');
  assert.match(declSst, /Seguridad y Salud en el Trabajo/i);
  assert.match(declNom, /capacitación/i);
  assert.notEqual(declSst, declNom);

  const respuestasDemo = [
    {
      orden: 1,
      enunciado: '¿Qué elemento es obligatorio en zona de cargue?',
      opciones: ['Casco y botas de seguridad', 'Sandalias'],
      respuesta_correcta: 0,
      seleccionada: 0,
      correcta: true,
    },
    {
      orden: 2,
      enunciado: '¿A quién reportas una condición insegura?',
      opciones: ['A nadie', 'Al jefe inmediato o SST'],
      respuesta_correcta: 1,
      seleccionada: 0,
      correcta: false,
    },
    {
      orden: 3,
      enunciado: '¿Cuál es el objetivo del autocuidado?',
      opciones: ['Prevenir incidentes y accidentes', 'Acelerar sin revisar'],
      respuesta_correcta: 0,
      seleccionada: 0,
      correcta: true,
    },
    {
      orden: 4,
      enunciado: '¿Cuándo debes usar EPP?',
      opciones: ['Solo en auditorías', 'Durante toda la labor operativa'],
      respuesta_correcta: 1,
      seleccionada: 1,
      correcta: true,
    },
  ];

  const htmlSst = await construirHtmlEvaluacion({
    curso: {
      id: 99,
      titulo: 'Trabajo Seguro en Alturas',
      descripcion: 'Prevenir caídas en labores sobre 2 metros.',
      categoria: 'Capacitación',
      area_propietaria: 'SST',
      nota_minima: 75,
      formato_documento: 'EVALUACION',
      responsable_nombre: 'Líder SST',
      responsable_cargo: 'Coordinador SST',
    },
    trabajador: {
      nombre: 'MARIA GOMEZ',
      identificacion: '1017000099',
      cargo: 'OPERARIO LOGISTICO',
      operacion: 'Pepsico Guarne',
      regional: 'ANTIOQUIA',
    },
    fechaAprobacion: new Date('2026-12-07T14:30:00-05:00'),
    aciertos: 3,
    totalPreguntas: 4,
    puntajePct: 75,
    codigoCertificado: 'LGY-CAP-99-20261207-TEST',
    respuestas: respuestasDemo,
    firmaTrabajadorBase64: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    fechaFirmaTrabajador: new Date('2026-12-07T14:32:00-05:00'),
  });

  assert.match(htmlSst, /EVALUACIÓN DE CAPACITACIÓN SST/);
  assert.match(htmlSst, /SISTEMA DE GESTIÓN DE SEGURIDAD Y SALUD EN EL TRABAJO/);
  assert.match(htmlSst, /is-correct-selected/);
  assert.match(htmlSst, /is-wrong-selected/);
  assert.match(htmlSst, /is-correct-answer/);
  assert.match(htmlSst, /3 \/ 4 \(75%\)/);
  assert.match(htmlSst, /APROBADO/);
  assert.match(htmlSst, /Firmado:/);
  assert.doesNotMatch(htmlSst, /Doc\.\s*97|Documento Tipo 97/i);

  const htmlNom = await construirHtmlEvaluacion({
    curso: {
      id: 100,
      titulo: 'Novedades de Nómina 2026',
      categoria: 'Curso',
      area_propietaria: 'Nómina',
      nota_minima: 75,
      formato_documento: 'EVALUACION',
    },
    trabajador: {
      nombre: 'JUAN LOPEZ',
      identificacion: '1017000100',
      cargo: 'AUXILIAR ADMINISTRATIVO',
      operacion: 'Administración',
      regional: 'ANTIOQUIA',
    },
    fechaAprobacion: new Date('2026-12-07T14:30:00-05:00'),
    aciertos: 4,
    totalPreguntas: 4,
    puntajePct: 100,
    codigoCertificado: 'LGY-CAP-100-20261207-NOM1',
    respuestas: respuestasDemo,
  });

  assert.match(htmlNom, /EVALUACIÓN DE CAPACITACIÓN<\/div>/);
  assert.match(htmlNom, /ÁREA DE NÓMINA/);
  assert.doesNotMatch(htmlNom, /EVALUACIÓN DE CAPACITACIÓN SST/);
  assert.match(htmlNom, /EDU-EVAL/);

  // Preview PDF real con Puppeteer
  const bufEval = await generarPreviewCertificadoPDF({
    id: 99,
    titulo: 'Trabajo Seguro en Alturas',
    categoria: 'Capacitación',
    area_propietaria: 'SST',
    nota_minima: 75,
    formato_documento: 'EVALUACION',
    preguntas: respuestasDemo,
  });
  assert.equal(Buffer.isBuffer(bufEval), true);
  assert.equal(bufEval.slice(0, 5).toString('ascii'), '%PDF-');

  // Marcadores de UI y rutas
  const eduAdminJs = fs.readFileSync(path.join(ROOT, 'public', 'js', 'talenthub-educativo.js'), 'utf8');
  const empJs = fs.readFileSync(path.join(ROOT, 'public', 'js', 'empleado-capacitaciones.js'), 'utf8');
  const routeJs = fs.readFileSync(path.join(ROOT, 'src', 'routes', 'educativo.js'), 'utf8');

  assert.match(eduAdminJs, /4\. Documento \/ Certificado/);
  assert.match(eduAdminJs, /eduSeleccionarFormatoDoc/);
  assert.match(empJs, /empCapConfirmarFirma/);
  assert.match(empJs, /empCapIrFirma/);
  assert.match(routeJs, /\/cursos\/:id\/firma-previa/);
  assert.match(routeJs, /\/cursos\/:id\/firmar-documento/);
});
