SET NAMES utf8mb4;
-- Información editable de la página web pública logyser.com, en Config_Parametros.
-- Fecha: 2026-12-22
-- Modulo = 'web'; Seccion = pestaña de la web donde se ve (General = barra superior y pie de todas
-- las páginas); Concepto = nombre del dato; Condicion = tipo; Parametro = texto que se muestra
-- (el mismo que la web tiene hoy). Se edita en Configuración > Parámetros filtrando el módulo "web".
-- Código: src/data/webContenidoCampos.js (catálogo; este archivo se generó desde él),
--         src/services/webContenidoService.js, src/routes/webcontenido.js (GET /web-logyser/publico.js),
--         logyser-web: js/contenido.js.
-- Se puede ejecutar más de una vez: solo inserta las filas que no existen (no cambia valores ya editados).

-- ── General ─────────────────────────────────────────────
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'General', 'Teléfono principal', 'Teléfono', '604 431 0093',
       'Teléfono de la barra superior, el pie de página y Contacto en todas las páginas de logyser.com. Escríbalo como quiere que se vea; el botón para llamar usa solo los números. Vacío: la web deja el teléfono que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'General' AND Concepto = 'Teléfono principal');
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'General', 'Correo general (Gerencia)', 'Correo', 'gerencia@logyser.com',
       'Correo de la barra superior, el pie de página, Contacto y preguntas frecuentes de logyser.com. Un solo correo. Vacío: la web deja el correo que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'General' AND Concepto = 'Correo general (Gerencia)');
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'General', 'Dirección', 'Párrafo', 'Diagonal 74B # 33A 51\nMedellín, Antioquia',
       'Dirección del pie de página y de Contacto en logyser.com. Puede usar dos líneas: dirección y ciudad. Vacío: la web deja la dirección que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'General' AND Concepto = 'Dirección');
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'General', 'Horario lunes a viernes', 'Texto', '7:30 AM – 5:00 PM',
       'Horario de atención de lunes a viernes, en la barra superior de todas las páginas y en Contacto de logyser.com. Vacío: la web deja el horario que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'General' AND Concepto = 'Horario lunes a viernes');
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'General', 'Horario sábados', 'Texto', '8:00 AM – 11:30 AM',
       'Horario de atención de los sábados, en la barra superior de todas las páginas y en Contacto de logyser.com. Vacío: la web deja el horario que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'General' AND Concepto = 'Horario sábados');
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'General', 'Enlace botón Soy empleado', 'Enlace', 'https://digital.logyser.com/empleado',
       'Página que abre el botón "Soy empleado" de la barra superior y del menú en celular de logyser.com. Debe empezar por https://. Vacío: la web deja el enlace que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'General' AND Concepto = 'Enlace botón Soy empleado');

-- ── Inicio ─────────────────────────────────────────────
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'Inicio', 'Cifra empleados', 'Número', '1200',
       'Número de colaboradores que se muestra en Inicio y en Trabaja con nosotros de logyser.com. Solo el número: el signo + lo pone la web. Vacío: la web deja la cifra que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'Inicio' AND Concepto = 'Cifra empleados');
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'Inicio', 'Cifra ciudades', 'Número', '32',
       'Número de ciudades del país con presencia, en Inicio y en Trabaja con nosotros de logyser.com. Solo el número. Vacío: la web deja la cifra que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'Inicio' AND Concepto = 'Cifra ciudades');
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'Inicio', 'Cifra centros de distribución', 'Número', '8',
       'Número de centros de distribución que se muestra en Inicio de logyser.com. Solo el número. Vacío: la web deja la cifra que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'Inicio' AND Concepto = 'Cifra centros de distribución');
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'Inicio', 'Cifra clientes', 'Número', '120',
       'Número de clientes que se muestra en Inicio de logyser.com. Solo el número. Vacío: la web deja la cifra que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'Inicio' AND Concepto = 'Cifra clientes');

-- ── Sobre Logyser ─────────────────────────────────────────────
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'Sobre Logyser', 'Presentación', 'Párrafo', 'Somos una empresa de transporte de mercancías con más de 15 años de experiencia en el sector logístico, aliados estratégicos de las grandes empresas de Colombia.',
       'Texto debajo del título de la página Sobre Log&ser de logyser.com. Vacío: la web deja el texto que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'Sobre Logyser' AND Concepto = 'Presentación');
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'Sobre Logyser', 'Misión', 'Párrafo', 'Suministramos servicios de apoyo a la operación logística para empresas que requieran alcanzar alta eficiencia en los procesos de su cadena de abastecimiento; contamos con personal íntegro, permanentemente entrenado por un equipo profesional especializado en la operación, con el fin de lograr altos rendimientos y la calidad esperada por el cliente.',
       'Misión de la empresa en la página Sobre Log&ser de logyser.com. Vacío: la web deja el texto que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'Sobre Logyser' AND Concepto = 'Misión');
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'Sobre Logyser', 'Visión', 'Párrafo', 'En el año 2030 tendremos un amplio reconocimiento a nivel nacional en los sectores industrial, comercial y de servicios, distinguiéndonos como un operador de servicios logísticos que entrega alto valor a los clientes, mediante soluciones prácticas que se ajustan a sus necesidades. A partir de nuestra eficiencia, productividad y conocimiento del negocio, estaremos incursionando con nuestro modelo en otros países de Latinoamérica.',
       'Visión de la empresa en la página Sobre Log&ser de logyser.com. Vacío: la web deja el texto que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'Sobre Logyser' AND Concepto = 'Visión');
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'Sobre Logyser', 'Valor 1 - nombre', 'Texto', 'Solidaridad',
       'Nombre del valor corporativo 1 de 6 en la rueda y las tarjetas de Sobre Log&ser de logyser.com. Vacío: la web deja el nombre que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'Sobre Logyser' AND Concepto = 'Valor 1 - nombre');
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'Sobre Logyser', 'Valor 1 - descripción', 'Párrafo', 'Cooperamos y nos apoyamos mutuamente, generando confianza a la empresa, a los compañeros y al cliente.',
       'Descripción del valor corporativo 1 de 6 en Sobre Log&ser de logyser.com. Vacío: la web deja el texto que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'Sobre Logyser' AND Concepto = 'Valor 1 - descripción');
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'Sobre Logyser', 'Valor 2 - nombre', 'Texto', 'Mejora Continua',
       'Nombre del valor corporativo 2 de 6 en la rueda y las tarjetas de Sobre Log&ser de logyser.com. Vacío: la web deja el nombre que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'Sobre Logyser' AND Concepto = 'Valor 2 - nombre');
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'Sobre Logyser', 'Valor 2 - descripción', 'Párrafo', 'Aceptamos críticas constructivas y aprendemos de nuestros errores para crecer constantemente.',
       'Descripción del valor corporativo 2 de 6 en Sobre Log&ser de logyser.com. Vacío: la web deja el texto que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'Sobre Logyser' AND Concepto = 'Valor 2 - descripción');
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'Sobre Logyser', 'Valor 3 - nombre', 'Texto', 'Honestidad',
       'Nombre del valor corporativo 3 de 6 en la rueda y las tarjetas de Sobre Log&ser de logyser.com. Vacío: la web deja el nombre que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'Sobre Logyser' AND Concepto = 'Valor 3 - nombre');
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'Sobre Logyser', 'Valor 3 - descripción', 'Párrafo', 'Con sinceridad y transparencia, somos cumplidos con nuestra palabra proyectando credibilidad.',
       'Descripción del valor corporativo 3 de 6 en Sobre Log&ser de logyser.com. Vacío: la web deja el texto que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'Sobre Logyser' AND Concepto = 'Valor 3 - descripción');
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'Sobre Logyser', 'Valor 4 - nombre', 'Texto', 'Comunicación',
       'Nombre del valor corporativo 4 de 6 en la rueda y las tarjetas de Sobre Log&ser de logyser.com. Vacío: la web deja el nombre que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'Sobre Logyser' AND Concepto = 'Valor 4 - nombre');
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'Sobre Logyser', 'Valor 4 - descripción', 'Párrafo', 'Somos más productivos al interactuar de manera asertiva, escuchando y expresando nuestras ideas con claridad.',
       'Descripción del valor corporativo 4 de 6 en Sobre Log&ser de logyser.com. Vacío: la web deja el texto que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'Sobre Logyser' AND Concepto = 'Valor 4 - descripción');
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'Sobre Logyser', 'Valor 5 - nombre', 'Texto', 'Respeto',
       'Nombre del valor corporativo 5 de 6 en la rueda y las tarjetas de Sobre Log&ser de logyser.com. Vacío: la web deja el nombre que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'Sobre Logyser' AND Concepto = 'Valor 5 - nombre');
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'Sobre Logyser', 'Valor 5 - descripción', 'Párrafo', 'Escuchamos, entendemos y valoramos al otro, creando un ambiente de cordialidad en nuestras relaciones.',
       'Descripción del valor corporativo 5 de 6 en Sobre Log&ser de logyser.com. Vacío: la web deja el texto que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'Sobre Logyser' AND Concepto = 'Valor 5 - descripción');
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'Sobre Logyser', 'Valor 6 - nombre', 'Texto', 'Responsabilidad',
       'Nombre del valor corporativo 6 de 6 en la rueda y las tarjetas de Sobre Log&ser de logyser.com. Vacío: la web deja el nombre que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'Sobre Logyser' AND Concepto = 'Valor 6 - nombre');
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'Sobre Logyser', 'Valor 6 - descripción', 'Párrafo', 'Cumplimos con nuestras obligaciones asumiendo con integridad las consecuencias de nuestras decisiones.',
       'Descripción del valor corporativo 6 de 6 en Sobre Log&ser de logyser.com. Vacío: la web deja el texto que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'Sobre Logyser' AND Concepto = 'Valor 6 - descripción');
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'Sobre Logyser', 'Ventaja competitiva 1', 'Texto', 'Departamento de seguridad y reducción de riesgos',
       'Ventaja competitiva 1 de 6 en la lista de Sobre Log&ser de logyser.com. Vacío: la web deja el texto que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'Sobre Logyser' AND Concepto = 'Ventaja competitiva 1');
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'Sobre Logyser', 'Ventaja competitiva 2', 'Texto', 'Sistema digitalizado de seguimiento operativo e indicadores en tiempo real',
       'Ventaja competitiva 2 de 6 en la lista de Sobre Log&ser de logyser.com. Vacío: la web deja el texto que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'Sobre Logyser' AND Concepto = 'Ventaja competitiva 2');
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'Sobre Logyser', 'Ventaja competitiva 3', 'Texto', 'Alta capacidad de respuesta a picos de demanda',
       'Ventaja competitiva 3 de 6 en la lista de Sobre Log&ser de logyser.com. Vacío: la web deja el texto que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'Sobre Logyser' AND Concepto = 'Ventaja competitiva 3');
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'Sobre Logyser', 'Ventaja competitiva 4', 'Texto', 'Cumplimiento de Acuerdos de Nivel de Servicio (ANS)',
       'Ventaja competitiva 4 de 6 en la lista de Sobre Log&ser de logyser.com. Vacío: la web deja el texto que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'Sobre Logyser' AND Concepto = 'Ventaja competitiva 4');
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'Sobre Logyser', 'Ventaja competitiva 5', 'Texto', 'Valor agregado en cada proceso logístico',
       'Ventaja competitiva 5 de 6 en la lista de Sobre Log&ser de logyser.com. Vacío: la web deja el texto que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'Sobre Logyser' AND Concepto = 'Ventaja competitiva 5');
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'Sobre Logyser', 'Ventaja competitiva 6', 'Texto', 'Cumplimiento riguroso de obligaciones laborales, tributarias y financieras',
       'Ventaja competitiva 6 de 6 en la lista de Sobre Log&ser de logyser.com. Vacío: la web deja el texto que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'Sobre Logyser' AND Concepto = 'Ventaja competitiva 6');

-- ── Contacto ─────────────────────────────────────────────
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'Contacto', 'Correo de Talento Humano', 'Correo', 'directora.th@logyser.com',
       'Correo de Talento Humano que se muestra en la página Contacto de logyser.com. Un solo correo. Vacío: la web deja el correo que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'Contacto' AND Concepto = 'Correo de Talento Humano');
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'Contacto', 'Horario domingos y festivos', 'Texto', 'Cerrado',
       'Horario de domingos y festivos en el recuadro de horario de la página Contacto de logyser.com. Vacío: la web deja el texto que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'Contacto' AND Concepto = 'Horario domingos y festivos');

-- ── Trabaja con nosotros ─────────────────────────────────────────────
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'web', 'Trabaja con nosotros', 'Enlace botón hoja de vida', 'Enlace', 'https://curriculum.logyser.com',
       'Página que abren los botones para registrar la hoja de vida en Trabaja con nosotros de logyser.com. Debe empezar por https://. Vacío: la web deja el enlace que trae.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'web' AND Seccion = 'Trabaja con nosotros' AND Concepto = 'Enlace botón hoja de vida');

-- Total: 34 filas.
