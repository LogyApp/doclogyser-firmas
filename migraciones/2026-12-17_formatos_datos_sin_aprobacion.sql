-- Cloud Docs › Formatos: los datos de la pestaña Datos (código, versión, fecha, estado, clasificación y
-- descripción) se guardan de una vez, sin revisión ni aprobación. Solo el contenido del documento
-- (textos y código HTML) pasa por el flujo y sube la versión. Si en el mismo guardado cambia el
-- documento, la versión y la fecha escritas a mano viajan con esa propuesta (src/services/formatosPlantillas.js).
-- Se puede ejecutar más de una vez.

UPDATE Config_Parametros
   SET Parametro = 'clasificacion, observaciones, codigo_formato, version_formato, fecha_version, activo',
       Descripcion = 'Campos de la pestaña Datos que se guardan de una vez aunque se exija revisión y aprobación: clasificacion, observaciones (descripción), codigo_formato, version_formato, fecha_version, activo. El contenido del documento (textos y código HTML) siempre pasa por el flujo. Quién puede editar cada campo se define en Campos editables de los formatos.'
 WHERE Modulo = 'CloudDocs' AND Seccion = 'Formatos' AND Concepto = 'Campos de los formatos que se guardan sin aprobación';

SELECT Concepto, Parametro FROM Config_Parametros
 WHERE Modulo = 'CloudDocs' AND Seccion = 'Formatos' AND Concepto = 'Campos de los formatos que se guardan sin aprobación';
