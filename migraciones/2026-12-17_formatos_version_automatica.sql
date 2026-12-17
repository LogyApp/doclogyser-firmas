-- Cloud Docs › Formatos: la versión y la fecha del formato cambian solas cuando cambia el documento
-- (texto o código HTML). Al guardar se muestra una ventana de confirmación con la versión nueva.
-- Con el flujo de aprobación, la versión se propone al elaborar y la fecha queda en la de aprobación.
-- Se puede ejecutar más de una vez.

UPDATE Config_Parametros
   SET Parametro = '1',
       Descripcion = '1 = cuando cambia el texto o el código del formato, la versión sube sola (03 → 04) y la fecha queda en la de hoy, o en la de aprobación si se exige aprobación. Antes de guardar se muestra una ventana para confirmarlo. 0 = la versión y la fecha solo cambian a mano.'
 WHERE Modulo = 'CloudDocs' AND Seccion = 'Formatos' AND Concepto = 'Subir la versión del formato al cambiar el texto';

SELECT Concepto, Parametro FROM Config_Parametros
 WHERE Modulo = 'CloudDocs' AND Seccion = 'Formatos' AND Concepto = 'Subir la versión del formato al cambiar el texto';
