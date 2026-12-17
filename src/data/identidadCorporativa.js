'use strict';

// ── Datos corporativos estructurados de LOG&SER S.A.S. ──────────────────────
// Extraídos de los documentos oficiales vigentes (GE-D-006 V02, GE-D-012 V04,
// GE-D-013 V01, GE-D-012 V02 Integrada, Misión/Visión V01, Valores V01).
// No contiene rutas locales; la fuente local se configura únicamente en .env (LOCAL_DOCS_PATH).

const IDENTIDAD = {
  empresa: 'LOGYSER S.A.S.',
  marca: 'LOG&SER',
  eslogan: 'Apoyo Logístico y Operativo',
  mision: {
    titulo: 'Misión',
    version: 'Versión 1',
    fechaEmision: '29/09/2022',
    texto:
      'Suministramos servicios de apoyo a la operación logística para empresas que requieran alcanzar alta eficiencia en los procesos de su cadena de abastecimiento; contamos con personal íntegro, permanentemente entrenado por un equipo profesional especializado en la operación, con el fin de lograr altos rendimientos y la calidad esperada por el cliente.',
    pilares: [
      'Alta eficiencia en la cadena de abastecimiento',
      'Personal íntegro y permanentemente entrenado',
      'Equipo profesional especializado en la operación',
      'Altos rendimientos y calidad esperada por el cliente',
    ],
  },
  vision: {
    titulo: 'Visión 2030',
    version: 'Versión 1',
    fechaEmision: '29/09/2022',
    horizonte: '2030',
    texto:
      'En el año 2030 tendremos un amplio reconocimiento a nivel nacional en los sectores industrial, comercial y de servicios, distinguiéndonos como un operador de servicios logísticos que entrega alto valor a los clientes, mediante soluciones prácticas que se ajustan a sus necesidades. A partir de nuestra eficiencia, productividad y conocimiento del negocio, estaremos incursionando con nuestro modelo en otros países de Latinoamérica.',
    pilares: [
      'Reconocimiento nacional en sectores industrial, comercial y de servicios',
      'Soluciones prácticas ajustadas a cada cliente',
      'Eficiencia, productividad y conocimiento del negocio',
      'Expansión del modelo hacia Latinoamérica',
    ],
  },
  valores: [
    {
      id: 'solidaridad',
      nombre: 'Solidaridad',
      lema: 'Un solo equipo hacia la excelencia',
      descripcion:
        'Cooperamos y nos apoyamos unos a otros, somos un solo equipo que trabaja para dar lo mejor, generando confianza a la empresa, a los compañeros y al cliente. Nos fijamos metas elevadas buscando la excelencia y esto solo se logra mediante el esfuerzo coordinado de todos.',
      practicaDiaria: 'Apoyar al compañero en picos de operación y coordinar esfuerzos por la meta común.',
    },
    {
      id: 'honestidad',
      nombre: 'Honestidad',
      lema: 'Palabra firme, transparencia y lealtad',
      descripcion:
        'Con sinceridad y transparencia, somos firmes en el cumplimiento de nuestra palabra proyectando credibilidad y confianza. Actuamos con lealtad, fidelidad y rectitud frente a los compromisos adquiridos.',
      practicaDiaria: 'Reportar novedades con transparencia y honrar cada compromiso con el equipo y el cliente.',
    },
    {
      id: 'responsabilidad',
      nombre: 'Responsabilidad',
      lema: 'Integridad en cada decisión y acción',
      descripcion:
        'Cumplimos con nuestras obligaciones, asumiendo con integridad las consecuencias de nuestras decisiones, acciones y omisiones.',
      practicaDiaria: 'Cumplir los procesos en tiempo y forma, haciéndonos cargo de los resultados.',
    },
    {
      id: 'respeto',
      nombre: 'Respeto',
      lema: 'Escucha activa y cordialidad',
      descripcion:
        'Escuchamos, entendemos y valoramos al otro; a partir de allí, creamos un ambiente de cordialidad en nuestras relaciones interpersonales y laborales.',
      practicaDiaria: 'Tratar con dignidad y escucha a compañeros, líderes, clientes y visitantes.',
    },
    {
      id: 'comunicacion',
      nombre: 'Comunicación',
      lema: 'Interacción asertiva y propósitos comunes',
      descripcion:
        'Somos más productivos cuando interactuamos de manera asertiva con los demás. Si nos tomamos el tiempo de escuchar, recibir ideas y además expresamos claramente las nuestras, tendremos éxito en los propósitos comunes.',
      practicaDiaria: 'Compartir información clara, oportuna y sin suposiciones entre operación y áreas de apoyo.',
    },
    {
      id: 'mejora-continua',
      nombre: 'Mejora Continua',
      lema: 'Aprender, perfeccionar y superar expectativas',
      descripcion:
        'Cuando existe una falla o un punto débil, tenemos la capacidad de aceptar las críticas sin tomar actitudes negativas; si aprendemos de nuestros errores, cada vez lo haremos mejor. Realizamos nuestro trabajo buscando la excelencia, nos esforzamos con entusiasmo por superar las expectativas de nuestros clientes.',
      practicaDiaria: 'Transformar cada oportunidad de mejora en una acción concreta que eleve el servicio.',
    },
  ],
};

const POLITICAS = [
  {
    id: 'calidad',
    codigo: 'GE-D-012',
    version: 'Versión 04',
    fecha: '10/12/2026',
    titulo: 'Política de Calidad',
    categoria: 'Calidad · ISO 9001:2015',
    resumen:
      'Compromiso con la eficiencia en la cadena de abastecimiento, relaciones perdurables con los clientes, mejora continua del SGC y excelencia operativa.',
    introduccion:
      'Somos una compañía que suministra servicios a grandes superficies y empresas del sector manufacturero, comercial y de retail, que requieren apoyo logístico para lograr eficiencia en su cadena de abastecimiento. El éxito de nuestro trabajo está en convertirnos en aliados estratégicos del cliente, estableciendo relaciones perdurables que propendan por la sostenibilidad de las partes.',
    compromisos: [
      'Implementar y mantener el Sistema de Gestión de Calidad.',
      'Mejorar continuamente nuestro Sistema de Gestión de Calidad.',
      'Cumplir con los requisitos legales, reglamentarios, de los clientes y otros requisitos aplicables a nuestro Sistema de Gestión de Calidad.',
      'Promover la participación, el compromiso y la comunicación del equipo para fortalecer la calidad y la satisfacción del cliente.',
    ],
    objetivos: [
      {
        titulo: 'Satisfacción y servicio al cliente',
        detalle: 'Fortalecer la calidad y oportunidad del servicio logístico para mantener altos niveles de satisfacción del cliente y minimizar las quejas y novedades operativas.',
      },
      {
        titulo: 'Eficiencia y control de averías',
        detalle: 'Reducir de forma continua las averías operativas y su impacto económico mediante el control riguroso en el manejo de mercancías.',
      },
      {
        titulo: 'Gestión de riesgos y mejora continua',
        detalle: 'Gestionar proactivamente los riesgos operativos y asegurar el cierre oportuno de las acciones de mejora para fortalecer la eficacia del sistema.',
      },
      {
        titulo: 'Competencia y estabilidad del equipo',
        detalle: 'Desarrollar las competencias del personal y promover la estabilidad operativa para garantizar la continuidad del servicio.',
      },
      {
        titulo: 'Cumplimiento y sostenibilidad',
        detalle: 'Asegurar el cumplimiento de los requisitos legales, del cliente y aplicables a la operación, promoviendo prácticas responsables y sostenibles.',
      },
    ],
    liderazgo: {
      titulo: 'Declaración de Liderazgo y Compromiso del SGC',
      intro: 'La Alta Dirección de LOGYSER declara su compromiso con el establecimiento, implementación y mejora continua del Sistema de Gestión de Calidad conforme a la norma ISO 9001:2015:',
      puntos: [
        'Asegurar la disponibilidad de los recursos necesarios.',
        'Promover el enfoque al cliente y el cumplimiento de los requisitos aplicables.',
        'Integrar el Sistema de Gestión de Calidad en los procesos estratégicos del negocio.',
        'Impulsar una cultura organizacional orientada a la calidad y a la mejora continua.',
      ],
    },
    alcance:
      'Esta política tiene alcance sobre todos sus centros de trabajo y todos sus trabajadores, independiente de su forma de contratación o vinculación, incluyendo los contratistas y subcontratistas.',
    aprobacion: {
      elaboro: 'Esteban Velásquez — Coordinador de Calidad',
      reviso: 'Esteban Velásquez — Coordinador de Calidad',
      aprobo: 'Guicela Bohorquez — Representante legal',
    },
    controlCambios: [
      { version: '01', fecha: '01/12/2023', descripcion: 'Documento inicial.' },
      { version: '02', fecha: '01/07/2026', descripcion: 'Integración de la Declaración de Liderazgo y Compromiso del SGC y política ambiental.' },
      { version: '03', fecha: '03/09/2026', descripcion: 'Actualización de Objetivos de Calidad alineados a la nueva estrategia organizacional.' },
      { version: '04', fecha: '10/12/2026', descripcion: 'Separación de la Política de Calidad de SST y Ambiental para facilitar gestión, divulgación y control documental.' },
    ],
  },
  {
    id: 'ambiental',
    codigo: 'GE-D-013',
    version: 'Versión 01',
    fecha: '10/06/2026',
    titulo: 'Política Ambiental',
    categoria: 'Sostenibilidad · Medio Ambiente',
    resumen:
      'Responsabilidad ambiental, prevención de la contaminación, uso eficiente de recursos y respaldo a los programas ambientales de nuestros clientes.',
    introduccion:
      'LOGYSER S.A.S. es una compañía dedicada al suministro y administración de personal para actividades operativas de cargue, descargue, logística y manejo de mercancías en grandes superficies y empresas del sector manufacturero, comercial y de retail. Reconocemos la importancia de la protección del medio ambiente y el desarrollo sostenible en cada una de nuestras operaciones.',
    compromisos: [
      'Cumplir con la legislación ambiental aplicable y con los demás requisitos legales, contractuales o del cliente que la organización suscriba.',
      'Promover prácticas ambientalmente responsables y la prevención de la contaminación en las actividades administrativas y operativas de la compañía.',
      'Fomentar el uso eficiente y racional de los recursos (energía, agua, papel e insumos) y la adecuada gestión de residuos.',
      'Apoyar el cumplimiento de las políticas, programas y controles ambientales establecidos por nuestros clientes en los diferentes centros de trabajo.',
      'Mejorar continuamente nuestro desempeño ambiental mediante la sensibilización y participación activa de nuestros colaboradores.',
    ],
    objetivos: [
      {
        titulo: 'Cumplimiento legal y del cliente',
        detalle: 'Asegurar el cumplimiento de la normatividad ambiental vigente y de los lineamientos ambientales exigidos por nuestros clientes en los centros de operación.',
      },
      {
        titulo: 'Uso eficiente de recursos',
        detalle: 'Promover el consumo responsable y la optimización de recursos como energía, agua, papel e insumos en los procesos administrativos y operativos.',
      },
      {
        titulo: 'Gestión adecuada de residuos',
        detalle: 'Fomentar la correcta separación en la fuente y disposición responsable de los residuos generados en nuestras actividades, apoyando los programas ambientales de cada sede.',
      },
      {
        titulo: 'Cultura y sensibilización ambiental',
        detalle: 'Fortalecer la conciencia ambiental de trabajadores, contratistas y partes interesadas mediante jornadas de capacitación, inducción y divulgación continua.',
      },
    ],
    alcance:
      'Esta política tiene alcance sobre todos los centros de trabajo de LOGYSER S.A.S. y aplica a todos sus trabajadores, independientemente de su forma de contratación o vinculación, incluyendo contratistas y subcontratistas.',
    aprobacion: {
      elaboro: 'Esteban Velásquez — Coordinador de Calidad',
      reviso: 'Esteban Velásquez — Coordinador de Calidad',
      aprobo: 'Guicela Bohorquez — Representante legal',
    },
    controlCambios: [
      { version: '01', fecha: '10/06/2026', descripcion: 'Documento inicial.' },
    ],
  },
  {
    id: 'integrada-sst',
    codigo: 'GE-D-012',
    version: 'Versión 02',
    fecha: '01/07/2026',
    titulo: 'Política Integrada y SST',
    categoria: 'SGSST · Calidad · Ambiental',
    resumen:
      'Condiciones de trabajo seguras y saludables, prevención de lesiones y deterioro de la salud, eliminación de peligros y participación de los trabajadores.',
    introduccion:
      'Compromiso integral de LOGYSER S.A.S. con la Seguridad y Salud en el Trabajo (SGSST), la Calidad y el Medio Ambiente, asegurando condiciones laborales seguras, saludables y la consulta activa de los trabajadores.',
    compromisos: [
      'Implementar los sistemas de Gestión de Calidad y de Seguridad y Salud en el Trabajo.',
      'Suministrar condiciones de trabajo seguras y saludables para la prevención de lesiones y deterioro de la salud relacionados con el trabajo.',
      'Mejorar continuamente nuestro sistema integrado de gestión.',
      'Cumplir con los requisitos legales y otros requisitos relacionados con el sistema integrado; eliminar los peligros y reducir los riesgos para la SST.',
      'Promover la consulta y la participación de los trabajadores y de sus representantes.',
    ],
    objetivos: [
      {
        titulo: 'Identificación de peligros y control de riesgos (SST)',
        detalle: 'Identificar los peligros, evaluar y valorar los riesgos y establecer los respectivos controles en todas las operaciones.',
      },
      {
        titulo: 'Protección de la seguridad y salud (SGSST)',
        detalle: 'Proteger la seguridad y salud de todos los trabajadores mediante la mejora continua del Sistema de Gestión de Seguridad y Salud en el Trabajo.',
      },
      {
        titulo: 'Cumplimiento legal en riesgos laborales',
        detalle: 'Cumplir la normatividad nacional vigente aplicable en materia de riesgos laborales.',
      },
      {
        titulo: 'Transformación digital y gestión documental',
        detalle: 'Promover la adecuada gestión documental mediante la transformación digital de nuestros procesos y minimizar el impacto ambiental administrativo.',
      },
    ],
    alcance:
      'Aplica a todos los centros de trabajo y todos los trabajadores de LOGYSER S.A.S., independiente de su forma de contratación o vinculación, incluyendo contratistas y subcontratistas.',
    aprobacion: {
      elaboro: 'Esteban Velásquez — Coordinador de Calidad',
      reviso: 'Tzitzitlini Gomez — Directora de Calidad',
      aprobo: 'Guicela Bohorquez (Gerente Comercial / Rep. Legal) · Carlos Humberto Gómez (Gerente Operaciones) · Félix Vega Florido (Gerente Financiero)',
    },
    controlCambios: [
      { version: '01', fecha: '01/12/2023', descripcion: 'Documento inicial.' },
      { version: '02', fecha: '01/07/2026', descripcion: 'Integración de la Declaración de Liderazgo SGC y la política ambiental.' },
    ],
  },
];

const MAPA_PROCESOS = {
  codigo: 'GE-D-006',
  version: 'Versión 02',
  responsable: 'Esteban Velásquez',
  actualizacion: 'Inclusión del proceso de Gestión de la Tecnología de la Información',
  entrada: {
    titulo: 'Necesidades del Cliente',
    descripcion: 'Requisitos logísticos, acuerdos de nivel de servicio, cobertura operativa y expectativas de calidad.',
  },
  salida: {
    titulo: 'Satisfacción del Cliente',
    descripcion: 'Operación confiable, entrega oportuna, control de averías, relaciones perdurables y valor agregado.',
  },
  niveles: [
    {
      id: 'estrategicos',
      titulo: 'Procesos Estratégicos',
      subtitulo: 'Direccionamiento, sostenibilidad y gobierno corporativo',
      procesos: [
        {
          id: 'gestion-estrategica',
          nombre: 'Gestión Estratégica',
          descripcion: 'Define el rumbo de la organización (Misión, Visión 2030, políticas, objetivos e indicadores) y asegura los recursos para el crecimiento sostenible.',
          entregables: ['Planeación estratégica', 'Revisión por la dirección', 'Objetivos e indicadores corporativos'],
          modulos: [
            { nombre: 'Configuración', ruta: '/configuracion' },
            { nombre: 'Auditoría de cambios', ruta: '/auditoria' },
          ],
        },
      ],
    },
    {
      id: 'misionales',
      titulo: 'Procesos Misionales',
      subtitulo: 'Cadena de valor directa con nuestros clientes',
      procesos: [
        {
          id: 'gestion-comercial',
          nombre: 'Gestión Comercial',
          descripcion: 'Entiende las necesidades de grandes superficies y empresas industriales o de retail, estructura propuestas logísticas a la medida y construye alianzas de largo plazo.',
          entregables: ['Propuestas y tarifas', 'Acuerdos de servicio', 'Seguimiento a la satisfacción'],
          modulos: [
            { nombre: 'Facturación', ruta: '/facturacion' },
          ],
        },
        {
          id: 'gestion-operaciones',
          nombre: 'Gestión de Operaciones',
          descripcion: 'Ejecuta el apoyo logístico en los centros de trabajo (cargue, descargue, alistamiento y manejo de mercancías) con control de productividad, asistencia, seguridad y calidad.',
          entregables: ['Ejecución operativa diaria', 'Control de asistencia y producción', 'Gestión de SST en campo'],
          modulos: [
            { nombre: 'Nómina', ruta: '/nomina' },
            { nombre: 'Facturación', ruta: '/facturacion' },
            { nombre: 'SST', ruta: '/sst' },
          ],
        },
      ],
    },
    {
      id: 'apoyo',
      titulo: 'Procesos de Apoyo',
      subtitulo: 'Habilitadores del talento, los recursos, la calidad y la tecnología',
      procesos: [
        {
          id: 'talento-humano',
          nombre: 'Gestión Talento Humano',
          descripcion: 'Atrae, vincula, entrena, acompaña y administra al equipo humano de LOG&SER durante todo su ciclo laboral.',
          entregables: ['Selección y vinculación', 'Bienestar, formación y nómina', 'Expediente digital del trabajador'],
          modulos: [
            { nombre: 'TalentHub', ruta: '/talenthub' },
            { nombre: 'Cloud Docs', ruta: '/cloud-docs' },
            { nombre: 'Nómina', ruta: '/nomina' },
          ],
        },
        {
          id: 'compras-infraestructura',
          nombre: 'Compras e Infraestructura',
          descripcion: 'Suministra dotación, EPP, insumos, recursos financieros y soporte administrativo para garantizar la continuidad de cada operación.',
          entregables: ['Dotación e inventario', 'Contabilidad y tesorería', 'Caja operativa y reembolsos'],
          modulos: [
            { nombre: 'Inventario', ruta: '/inventario' },
            { nombre: 'Contabilidad', ruta: '/contabilidad' },
            { nombre: 'Caja Operativa', ruta: '/cajaoperativa' },
          ],
        },
        {
          id: 'medicion-mejora',
          nombre: 'Medición y Mejora Continua',
          descripcion: 'Monitorea el desempeño del SGC, SST y Ambiental, gestiona riesgos, auditorías internas y cierra acciones de mejora.',
          entregables: ['Indicadores de gestión', 'Auditorías y trazabilidad', 'Acciones correctivas y preventivas'],
          modulos: [
            { nombre: 'Auditoría de cambios', ruta: '/auditoria' },
            { nombre: 'SST', ruta: '/sst' },
          ],
        },
        {
          id: 'gestion-tecnologica',
          nombre: 'Gestión Tecnológica',
          descripcion: 'Impulsa la transformación digital de LOG&SER mediante el ERP LogyApp, automatización, seguridad de la información y soporte técnico.',
          entregables: ['Plataforma LogyApp', 'Soporte y Tickets TI', 'Seguridad y disponibilidad'],
          modulos: [
            { nombre: 'Configuración', ruta: '/configuracion' },
            { nombre: 'Tickets', ruta: '/home?vista=tickets' },
          ],
        },
      ],
    },
  ],
};

const DOCUMENTOS_NORMATIVOS = [
  {
    id: 'reglamento-interno',
    titulo: 'Reglamento Interno de Trabajo',
    codigo: 'RIT 2026',
    descripcion: 'Normas laborales, derechos, deberes y disposiciones vigentes en LOG&SER S.A.S.',
    url: 'https://storage.googleapis.com/logyser-recursos-corporativos/Doc-Logyser/RIT2026.pdf',
  },
  {
    id: 'manual-convivencia',
    titulo: 'Manual de Convivencia',
    codigo: 'MCL 2026',
    descripcion: 'Lineamientos de respeto, buen trato y sana convivencia laboral.',
    url: 'https://storage.googleapis.com/logyser-recursos-corporativos/Doc-Logyser/MCL2026.pdf',
  },
];

module.exports = {
  IDENTIDAD,
  POLITICAS,
  MAPA_PROCESOS,
  DOCUMENTOS_NORMATIVOS,
};
