'use strict';

// ── Campos editables de la página web pública (logyser.com) ─────────────────
// Solo información (contacto, horario, misión, valores, cifras…), nunca botones ni código.
// `defecto` es el texto que ya tiene la web: si un campo nunca se ha editado, la web
// muestra ese texto y el panel lo presenta como valor inicial.
//
// Tipos:
//   texto    → una línea (máx. `max`, por defecto 160)
//   parrafo  → varias líneas (máx. `max`, por defecto 1200); los saltos de línea se respetan
//   telefono → números, espacios, +, -, ( ) ; el enlace "llamar" usa solo los dígitos
//   correo   → un correo válido; el enlace "escribir" usa este correo
//   numero   → entero entre 0 y 1.000.000 (cifras con animación en la web)
//
// Para agregar un campo nuevo: añadirlo aquí y marcar el elemento en la web con
// data-c / data-c-tel / data-c-mail / data-c-num="<clave>" (ver js/contenido.js de logyser-web).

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

const SECCIONES = [
  {
    id: 'contacto',
    titulo: 'Contacto',
    descripcion: 'Se muestra en la barra superior, el pie de página, la página de Contacto y las preguntas frecuentes.',
    campos: [
      { clave: 'contacto.telefono', etiqueta: 'Teléfono principal', tipo: 'telefono', defecto: '604 431 0093', ayuda: 'Escríbalo como quiere que se vea. El botón para llamar usa solo los números.' },
      { clave: 'contacto.correo', etiqueta: 'Correo general (Gerencia)', tipo: 'correo', defecto: 'gerencia@logyser.com' },
      { clave: 'contacto.correo_th', etiqueta: 'Correo de Talento Humano', tipo: 'correo', defecto: 'directora.th@logyser.com' },
      { clave: 'contacto.direccion', etiqueta: 'Dirección (pie de página)', tipo: 'parrafo', max: 200, defecto: 'Diagonal 74B # 33A 51\nMedellín, Antioquia', ayuda: 'Puede usar dos líneas: dirección y ciudad.' },
    ],
  },
  {
    id: 'horario',
    titulo: 'Horario de atención',
    descripcion: 'Barra superior de todas las páginas y recuadro de horario en Contacto.',
    campos: [
      { clave: 'horario.semana', etiqueta: 'Lunes a viernes', tipo: 'texto', max: 60, defecto: '7:30 AM – 5:00 PM' },
      { clave: 'horario.sabado', etiqueta: 'Sábados', tipo: 'texto', max: 60, defecto: '8:00 AM – 11:30 AM' },
      { clave: 'horario.domingo', etiqueta: 'Domingos y festivos', tipo: 'texto', max: 60, defecto: 'Cerrado' },
    ],
  },
  {
    id: 'sobre',
    titulo: 'Sobre nosotros',
    descripcion: 'Página "Sobre Log&ser".',
    campos: [
      { clave: 'sobre.intro', etiqueta: 'Presentación (debajo del título)', tipo: 'parrafo', max: 400, defecto: 'Somos una empresa de transporte de mercancías con más de 15 años de experiencia en el sector logístico, aliados estratégicos de las grandes empresas de Colombia.' },
      { clave: 'sobre.mision', etiqueta: 'Misión', tipo: 'parrafo', defecto: 'Suministramos servicios de apoyo a la operación logística para empresas que requieran alcanzar alta eficiencia en los procesos de su cadena de abastecimiento; contamos con personal íntegro, permanentemente entrenado por un equipo profesional especializado en la operación, con el fin de lograr altos rendimientos y la calidad esperada por el cliente.' },
      { clave: 'sobre.vision', etiqueta: 'Visión', tipo: 'parrafo', defecto: 'En el año 2030 tendremos un amplio reconocimiento a nivel nacional en los sectores industrial, comercial y de servicios, distinguiéndonos como un operador de servicios logísticos que entrega alto valor a los clientes, mediante soluciones prácticas que se ajustan a sus necesidades. A partir de nuestra eficiencia, productividad y conocimiento del negocio, estaremos incursionando con nuestro modelo en otros países de Latinoamérica.' },
    ],
  },
  {
    id: 'valores',
    titulo: 'Valores corporativos',
    descripcion: 'Rueda de valores y tarjetas de "Sobre Log&ser". Son 6 valores fijos: puede cambiar el nombre y la descripción de cada uno.',
    campos: VALORES.flatMap(([titulo, texto], i) => [
      { clave: `valores.${i + 1}.titulo`, etiqueta: `Valor ${i + 1} — nombre`, tipo: 'texto', max: 40, defecto: titulo },
      { clave: `valores.${i + 1}.texto`, etiqueta: `Valor ${i + 1} — descripción`, tipo: 'parrafo', max: 300, defecto: texto },
    ]),
  },
  {
    id: 'ventajas',
    titulo: 'Ventajas competitivas',
    descripcion: 'Lista de "Sobre Log&ser". Son 6 ventajas fijas.',
    campos: VENTAJAS.map((texto, i) => ({ clave: `ventajas.${i + 1}`, etiqueta: `Ventaja ${i + 1}`, tipo: 'texto', max: 160, defecto: texto })),
  },
  {
    id: 'cifras',
    titulo: 'Cifras',
    descripcion: 'Números del inicio y de "Trabaja con nosotros". Escriba solo el número: el signo "+" lo pone la web.',
    campos: [
      { clave: 'cifras.empleados', etiqueta: 'Empleados / colaboradores', tipo: 'numero', defecto: '1200' },
      { clave: 'cifras.ciudades', etiqueta: 'Ciudades del país', tipo: 'numero', defecto: '32' },
      { clave: 'cifras.centros', etiqueta: 'Centros de distribución', tipo: 'numero', defecto: '8' },
      { clave: 'cifras.clientes', etiqueta: 'Clientes', tipo: 'numero', defecto: '120' },
    ],
  },
];

const CAMPOS = new Map();
for (const s of SECCIONES) for (const c of s.campos) CAMPOS.set(c.clave, { ...c, seccion: s.id });

module.exports = { SECCIONES, CAMPOS };
