-- Recuperar clave con el correo personal (2026-12-21). Se puede ejecutar más de una vez.
-- Si el usuario no tiene correo en Maestro_Usuarios, el enlace para restablecer la clave se envía al
-- correo personal del colaborador en Maestro_Segmentación (buscado por su cédula).
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'configuracion', 'Autenticacion', 'Recuperar clave con el correo personal si el usuario no tiene correo', 'Booleano', '1',
       '1 = si el usuario no tiene correo en Maestro_Usuarios, el enlace para restablecer la clave se envía al correo personal del colaborador en Maestro_Segmentación. 0 = sin correo no se envía nada y debe pedir apoyo al administrador. Vacía o sin fila: 1.'
FROM DUAL
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
  WHERE Modulo = 'configuracion' AND Seccion = 'Autenticacion'
    AND Concepto = 'Recuperar clave con el correo personal si el usuario no tiene correo'
);
