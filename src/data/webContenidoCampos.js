'use strict';

// ── Información editable de la página web pública (logyser.com) ─────────────
// Se guarda en Config_Parametros con Modulo = 'web' y se edita en Configuración > Parámetros.
//   Seccion   → pestaña de la web donde se ve (General = barra superior y pie de todas las páginas)
//   Concepto  → nombre del dato (no cambiarlo: la web lo busca por Sección + Concepto)
//   Condicion → tipo de dato (lo pone el sistema)
//   Parametro → el texto que se muestra
// Migración: migraciones/2026-12-22_web_parametros.sql. Lectura pública: /web-logyser/publico.js
//
// Tipos (Condicion):
//   Texto    → una línea (máx. `max`, por defecto 160)
//   Párrafo  → varias líneas (máx. `max`, por defecto 1200); los saltos de línea se respetan
//   Teléfono → números, espacios, +, -, ( ); el enlace "llamar" usa solo los dígitos
//   Correo   → un solo correo; el enlace "escribir" usa este correo
//   Número   → entero entre 0 y 1.000.000 (cifras con animación en la web)
//   Enlace   → dirección https:// (botones que abren otra página)
//
// `clave` es el nombre que usa la web (data-c, data-c-tel, data-c-mail, data-c-num, data-c-href
// en js/contenido.js de logyser-web). `defecto` es el texto que ya tiene la web: si la fila no
// existe o queda vacía, la web conserva ese texto.
// Para agregar un dato: añadirlo aquí, insertarlo con una migración y marcar el elemento en la web.

const MODULO = 'web';

const TIPOS = {
  texto: 'Texto',
  parrafo: 'Párrafo',
  telefono: 'Teléfono',
  correo: 'Correo',
  numero: 'Número',
  enlace: 'Enlace',
};

const VALORES = [
  ['Solidaridad', 'Cooperamos y nos apoyamos mutuamente, generando confianza a la empresa, a los compañeros y al cliente.'],
  ['Mejora Continua', 'Aceptamos críticas constructivas y aprendemos de nuestros errores para crecer constantemente.'],
  ['Honestidad', 'Con sinceridad y transparencia, somos cumplidos con nuestra palabra proyectando credibilidad.'],
  ['Comunicación', 'Somos más productivos al interactuar de manera asertiva, escuchando y expresando nuestras ideas con claridad.'],
  ['Respeto', 'Escuchamos, entendemos y valoramos al otro, creando un ambiente de cordialidad en nuestras relaciones.'],
  ['Responsabilidad', 'Cumplimos con nuestras obligaciones asumiendo con integridad las consecuencias de nuestras decisiones.'],
];

const VENTAJAS = [
  'Departamento de seguridad y reducción de riesgos',
  'Sistema digitalizado de seguimiento operativo e indicadores en tiempo real',
  'Alta capacidad de respuesta a picos de demanda',
  'Cumplimiento de Acuerdos de Nivel de Servicio (ANS)',
  'Valor agregado en cada proceso logístico',
  'Cumplimiento riguroso de obligaciones laborales, tributarias y financieras',
];

// Pestañas de la web (Seccion). Las páginas de servicios (Carga y descarga, Maquila, Otras
// soluciones) solo usan datos de General.
const SECCIONES = [
  {
    seccion: 'General',
    campos: [
      { clave: 'contacto.telefono', concepto: 'Teléfono principal', tipo: 'telefono', defecto: '604 431 0093',
        descripcion: 'Teléfono de la barra superior, el pie de página y Contacto en todas las páginas de logyser.com. Escríbalo como quiere que se vea; el botón para llamar usa solo los números. Vacío: la web deja el teléfono que trae.' },
      { clave: 'contacto.correo', concepto: 'Correo general (Gerencia)', tipo: 'correo', defecto: 'gerencia@logyser.com',
        descripcion: 'Correo de la barra superior, el pie de página, Contacto y preguntas frecuentes de logyser.com. Un solo correo. Vacío: la web deja el correo que trae.' },
      { clave: 'contacto.direccion', concepto: 'Dirección', tipo: 'parrafo', max: 200, defecto: 'Diagonal 74B # 33A 51\nMedellín, Antioquia',
        descripcion: 'Dirección del pie de página y de Contacto en logyser.com. Puede usar dos líneas: dirección y ciudad. Vacío: la web deja la dirección que trae.' },
      { clave: 'horario.semana', concepto: 'Horario lunes a viernes', tipo: 'texto', max: 60, defecto: '7:30 AM – 5:00 PM',
        descripcion: 'Horario de atención de lunes a viernes, en la barra superior de todas las páginas y en Contacto de logyser.com. Vacío: la web deja el horario que trae.' },
      { clave: 'horario.sabado', concepto: 'Horario sábados', tipo: 'texto', max: 60, defecto: '8:00 AM – 11:30 AM',
        descripcion: 'Horario de atención de los sábados, en la barra superior de todas las páginas y en Contacto de logyser.com. Vacío: la web deja el horario que trae.' },
      { clave: 'enlace.portal_empleados', concepto: 'Enlace botón Soy empleado', tipo: 'enlace', defecto: 'https://digital.logyser.com/empleado',
        descripcion: 'Página que abre el botón "Soy empleado" de la barra superior y del menú en celular de logyser.com. Debe empezar por https://. Vacío: la web deja el enlace que trae.' },
    ],
  },
  {
    seccion: 'Inicio',
    campos: [
      { clave: 'cifras.empleados', concepto: 'Cifra empleados', tipo: 'numero', defecto: '1200',
        descripcion: 'Número de colaboradores que se muestra en Inicio y en Trabaja con nosotros de logyser.com. Solo el número: el signo + lo pone la web. Vacío: la web deja la cifra que trae.' },
      { clave: 'cifras.ciudades', concepto: 'Cifra ciudades', tipo: 'numero', defecto: '32',
        descripcion: 'Número de ciudades del país con presencia, en Inicio y en Trabaja con nosotros de logyser.com. Solo el número. Vacío: la web deja la cifra que trae.' },
      { clave: 'cifras.centros', concepto: 'Cifra centros de distribución', tipo: 'numero', defecto: '8',
        descripcion: 'Número de centros de distribución que se muestra en Inicio de logyser.com. Solo el número. Vacío: la web deja la cifra que trae.' },
      { clave: 'cifras.clientes', concepto: 'Cifra clientes', tipo: 'numero', defecto: '120',
        descripcion: 'Número de clientes que se muestra en Inicio de logyser.com. Solo el número. Vacío: la web deja la cifra que trae.' },
    ],
  },
  {
    seccion: 'Sobre Logyser',
    campos: [
      { clave: 'sobre.intro', concepto: 'Presentación', tipo: 'parrafo', max: 400,
        defecto: 'Somos una empresa de transporte de mercancías con más de 15 años de experiencia en el sector logístico, aliados estratégicos de las grandes empresas de Colombia.',
        descripcion: 'Texto debajo del título de la página Sobre Log&ser de logyser.com. Vacío: la web deja el texto que trae.' },
      { clave: 'sobre.mision', concepto: 'Misión', tipo: 'parrafo',
        defecto: 'Suministramos servicios de apoyo a la operación logística para empresas que requieran alcanzar alta eficiencia en los procesos de su cadena de abastecimiento; contamos con personal íntegro, permanentemente entrenado por un equipo profesional especializado en la operación, con el fin de lograr altos rendimientos y la calidad esperada por el cliente.',
        descripcion: 'Misión de la empresa en la página Sobre Log&ser de logyser.com. Vacío: la web deja el texto que trae.' },
      { clave: 'sobre.vision', concepto: 'Visión', tipo: 'parrafo',
        defecto: 'En el año 2030 tendremos un amplio reconocimiento a nivel nacional en los sectores industrial, comercial y de servicios, distinguiéndonos como un operador de servicios logísticos que entrega alto valor a los clientes, mediante soluciones prácticas que se ajustan a sus necesidades. A partir de nuestra eficiencia, productividad y conocimiento del negocio, estaremos incursionando con nuestro modelo en otros países de Latinoamérica.',
        descripcion: 'Visión de la empresa en la página Sobre Log&ser de logyser.com. Vacío: la web deja el texto que trae.' },
      ...VALORES.flatMap(([titulo, texto], i) => [
        { clave: `valores.${i + 1}.titulo`, concepto: `Valor ${i + 1} - nombre`, tipo: 'texto', max: 40, defecto: titulo,
          descripcion: `Nombre del valor corporativo ${i + 1} de 6 en la rueda y las tarjetas de Sobre Log&ser de logyser.com. Vacío: la web deja el nombre que trae.` },
        { clave: `valores.${i + 1}.texto`, concepto: `Valor ${i + 1} - descripción`, tipo: 'parrafo', max: 300, defecto: texto,
          descripcion: `Descripción del valor corporativo ${i + 1} de 6 en Sobre Log&ser de logyser.com. Vacío: la web deja el texto que trae.` },
      ]),
      ...VENTAJAS.map((texto, i) => (
        { clave: `ventajas.${i + 1}`, concepto: `Ventaja competitiva ${i + 1}`, tipo: 'texto', max: 160, defecto: texto,
          descripcion: `Ventaja competitiva ${i + 1} de 6 en la lista de Sobre Log&ser de logyser.com. Vacío: la web deja el texto que trae.` }
      )),
    ],
  },
  {
    seccion: 'Contacto',
    campos: [
      { clave: 'contacto.correo_th', concepto: 'Correo de Talento Humano', tipo: 'correo', defecto: 'directora.th@logyser.com',
        descripcion: 'Correo de Talento Humano que se muestra en la página Contacto de logyser.com. Un solo correo. Vacío: la web deja el correo que trae.' },
      { clave: 'horario.domingo', concepto: 'Horario domingos y festivos', tipo: 'texto', max: 60, defecto: 'Cerrado',
        descripcion: 'Horario de domingos y festivos en el recuadro de horario de la página Contacto de logyser.com. Vacío: la web deja el texto que trae.' },
    ],
  },
  {
    seccion: 'Trabaja con nosotros',
    campos: [
      { clave: 'enlace.hoja_vida', concepto: 'Enlace botón hoja de vida', tipo: 'enlace', defecto: 'https://curriculum.logyser.com',
        descripcion: 'Página que abren los botones para registrar la hoja de vida en Trabaja con nosotros de logyser.com. Debe empezar por https://. Vacío: la web deja el enlace que trae.' },
    ],
  },
];

const normalizar = (s) =>
  String(s == null ? '' : s)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

const llave = (seccion, concepto) => `${normalizar(seccion)}|${normalizar(concepto)}`;

const CAMPOS = new Map(); // clave → campo
const POR_LLAVE = new Map(); // "seccion|concepto" normalizados → campo
for (const s of SECCIONES) {
  for (const c of s.campos) {
    const campo = { ...c, seccion: s.seccion, condicion: TIPOS[c.tipo] };
    CAMPOS.set(c.clave, campo);
    POR_LLAVE.set(llave(s.seccion, c.concepto), campo);
  }
}

module.exports = { MODULO, TIPOS, SECCIONES, CAMPOS, POR_LLAVE, normalizar, llave };
