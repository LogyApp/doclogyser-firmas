-- Cloud Docs: reglas que estaban fijas en el código pasan a Config_Parametros.
-- Fecha: 2026-12-19
-- Se puede ejecutar más de una vez. Los valores son los que tenía el código, así que no
-- cambian el comportamiento. Ejecutar cada bloque por separado en HiSQL.
-- Código: src/services/configClouddocsGeneral.js y configClouddocsTrabajadores.js

-- Bloque 1: Solicitudes · interruptor de correos
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'Solicitudes', 'Habilitar notificaciones de correo en Solicitudes', 'Booleano', '1',
       'Prende (1) o apaga (0) los correos de Cloud Docs › Solicitudes: el aviso de nueva solicitud de acceso a un documento restringido y la respuesta al solicitante. Si la fila no existe se envían (1).'
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'CloudDocs' AND Seccion = 'Solicitudes' AND Concepto = 'Habilitar notificaciones de correo en Solicitudes');

-- Bloque 2: Solicitudes · a quién llega el aviso de nueva solicitud
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'Solicitudes', 'Aviso de nueva solicitud de acceso - Para:', 'Rol', 'Archivo',
       'Roles (Email de Maestro_Usuarios) que reciben el correo cuando alguien pide ver un documento restringido. Quien solicita va en copia. Lista separada por coma. Si la fila no existe se usa Archivo; si se deja vacía no se envía el aviso.'
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'CloudDocs' AND Seccion = 'Solicitudes' AND Concepto = 'Aviso de nueva solicitud de acceso - Para:');

-- Bloque 3: Solicitudes · copia de la respuesta al solicitante
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'Solicitudes', 'Respuesta de solicitud de acceso - Copia:', 'Rol', 'Archivo, Sistema',
       'Roles (Email de Maestro_Usuarios) en copia del correo que responde una solicitud de acceso (Autorizado o Rechazado). El correo va al solicitante y quien gestiona también va en copia. Lista separada por coma. Si la fila no existe se usa Archivo, Sistema; si se deja vacía solo copia a quien gestiona.'
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'CloudDocs' AND Seccion = 'Solicitudes' AND Concepto = 'Respuesta de solicitud de acceso - Copia:');

-- Bloque 4: Duplicados · quién marca los tipos de documento que aceptan duplicados
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'Duplicados', 'Roles que pueden marcar tipos de documento que aceptan duplicados', 'Rol', 'Archivo, Sistema',
       'Roles que ven y pueden cambiar la casilla Duplicados de cada tipo de documento en la pestaña Documento (Config_Doc_Trabajador.duplicados). Lista separada por coma. Si la fila no existe se usa Archivo, Sistema; si se deja vacía nadie puede marcar.'
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'CloudDocs' AND Seccion = 'Duplicados' AND Concepto = 'Roles que pueden marcar tipos de documento que aceptan duplicados');

-- Bloque 5: Permisos · quién guarda los permisos por rol
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'Permisos', 'Roles que pueden guardar los permisos por rol', 'Rol', 'Archivo, Sistema',
       'Roles que pueden guardar en la pestaña Permisos qué documentos ve cada rol (Config_Rol). Para ver la pestaña el rol debe estar además en Maestro_Menu (clouddocs / Permisos). Lista separada por coma. Si la fila no existe se usa Archivo, Sistema; si se deja vacía nadie puede guardar.'
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'CloudDocs' AND Seccion = 'Permisos' AND Concepto = 'Roles que pueden guardar los permisos por rol');

-- Bloque 6: Trabajadores · operaciones que ven todo
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'Trabajadores', 'Operaciones que ven todo sin filtro', 'Lista', 'Administración',
       'Usuarios cuya Operación (Maestro_Usuarios) está en esta lista ven todas las operaciones en Cloud Docs, sin importar su nivel de Acceso en Maestro_Menu. Lista separada por coma, sin distinguir tildes. Si la fila no existe se usa Administración; si se deja vacía solo cuenta el Acceso del menú.'
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'CloudDocs' AND Seccion = 'Trabajadores' AND Concepto = 'Operaciones que ven todo sin filtro');

-- Bloque 7: Trabajadores · tamaño máximo al cargar
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'Trabajadores', 'Tamaño máximo del archivo al cargar (MB)', 'Numero', '',
       'Peso máximo, en MB, de un archivo cargado desde el formulario de Cloud Docs. Si se pasa, no se guarda y se muestra un aviso. Vacío o 0 = sin límite (como antes).'
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'CloudDocs' AND Seccion = 'Trabajadores' AND Concepto = 'Tamaño máximo del archivo al cargar (MB)');

-- Bloque 8: Renovación de documentos · máximo de trabajadores
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'RenovacionDocs', 'Máximo de trabajadores por renovación', 'Numero', '500',
       'Cantidad máxima de trabajadores que se pueden incluir en una misma renovación de documentos. Vacío o no válido = 500. Tope 5000.'
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'CloudDocs' AND Seccion = 'RenovacionDocs' AND Concepto = 'Máximo de trabajadores por renovación');

-- Bloque 9: General · máximo de registros de listados
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'General', 'Máximo de registros en Validar carpetas, Solicitudes y Duplicados', 'Numero', '1000',
       'Cantidad máxima de filas que se cargan en las pestañas Validar carpetas, Solicitudes y Duplicados de Cloud Docs. Vacío o no válido = 1000. Tope 20000.'
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'CloudDocs' AND Seccion = 'General' AND Concepto = 'Máximo de registros en Validar carpetas, Solicitudes y Duplicados');

-- Bloque 10: General · máximo de filas al exportar
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'General', 'Máximo de filas en la exportación a Excel', 'Numero', '10000',
       'Cantidad máxima de filas que salen en el Excel de Cloud Docs (Trabajador, Documento, Todo y Doc. Retiros). No aplica a la hoja de Duplicados, que sigue en 5000. Vacío o no válido = 10000. Tope 100000.'
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'CloudDocs' AND Seccion = 'General' AND Concepto = 'Máximo de filas en la exportación a Excel');
