-- Cloud Docs: ordenar filas existentes de Config_Parametros.
-- Fecha: 2026-12-19
-- 1) Llena la Condicion vacía (24 filas de CloudDocs/LogySign y 4 de nomina/DescuentoNomina).
--    Solo toca filas con Condicion vacía o nula. No toca "Copia por documento" ni
--    "Documento preseleccionado por rol", donde la Condicion guarda prefijos o un rol y el código la usa.
-- 2) Renombra los dos conceptos de CloudDocs/Firmas a nombres claros. El código acepta los dos
--    nombres (src/services/clouddocsFirmas.js), así que no importa el orden de despliegue.
-- Se puede ejecutar más de una vez. Ejecutar cada bloque por separado en HiSQL.

-- Bloque 1: LogySign · Rol
UPDATE Config_Parametros SET Condicion = 'Rol'
WHERE Modulo = 'CloudDocs' AND Seccion = 'LogySign' AND (Condicion IS NULL OR TRIM(Condicion) = '')
  AND Concepto IN (
    'Roles en copia por Regional cuando la Operación no tiene responsables',
    'Roles que pueden eliminar registros firmados',
    'Roles que pueden eliminar registros pendientes',
    'Roles que pueden marcar No firma',
    'Roles que ven la columna y el filtro Causa',
    'Roles que ven los Documentos de Ingreso',
    'Roles que ven todos los registros',
    'Roles responsables de la Operación en copia'
  );

-- Bloque 2: LogySign · Numero
UPDATE Config_Parametros SET Condicion = 'Numero'
WHERE Modulo = 'CloudDocs' AND Seccion = 'LogySign' AND (Condicion IS NULL OR TRIM(Condicion) = '')
  AND Concepto IN (
    'Días de vigencia del enlace de firma',
    'Días de vigencia del enlace de la Autorización de Descuento del contrato',
    'Días entre recordatorios automáticos',
    'Máximo de recordatorios automáticos',
    'Tamaño máximo del documento adjunto (MB)'
  );

-- Bloque 3: LogySign · Booleano
UPDATE Config_Parametros SET Condicion = 'Booleano'
WHERE Modulo = 'CloudDocs' AND Seccion = 'LogySign' AND (Condicion IS NULL OR TRIM(Condicion) = '')
  AND Concepto IN (
    'Adjuntar el documento al correo de solicitud de firma'
  );

-- Bloque 4: LogySign · Lista
UPDATE Config_Parametros SET Condicion = 'Lista'
WHERE Modulo = 'CloudDocs' AND Seccion = 'LogySign' AND (Condicion IS NULL OR TRIM(Condicion) = '')
  AND Concepto IN (
    'Documentos con Causa editable en Registros',
    'Documentos con citación a descargos',
    'Documentos con sanción programada',
    'Documentos que no copian a los responsables de la Operación',
    'Documentos que piden Causa',
    'Documentos que se envían con la Autorización de Descuento'
  );

-- Bloque 5: LogySign · Texto
UPDATE Config_Parametros SET Condicion = 'Texto'
WHERE Modulo = 'CloudDocs' AND Seccion = 'LogySign' AND (Condicion IS NULL OR TRIM(Condicion) = '')
  AND Concepto IN (
    'Clasificación de los Documentos de Ingreso',
    'Documento de soporte de No firma',
    'Horario de recordatorios automáticos',
    'Texto por defecto de la anotación No firma'
  );

-- Bloque 6: nomina/DescuentoNomina
UPDATE Config_Parametros SET Condicion = 'Rol'
WHERE Modulo = 'nomina' AND Seccion = 'DescuentoNomina' AND (Condicion IS NULL OR TRIM(Condicion) = '')
  AND Concepto IN (
    'Roles que pueden eliminar autorizaciones',
    'Roles que pueden generar soporte de No firma',
    'Roles que pueden regenerar el PDF de autorizaciones'
  );

-- Bloque 7
UPDATE Config_Parametros SET Condicion = 'Numero'
WHERE Modulo = 'nomina' AND Seccion = 'DescuentoNomina' AND (Condicion IS NULL OR TRIM(Condicion) = '')
  AND Concepto = 'Horas de vigencia del enlace de firma';

-- Bloque 8: Firmas · nombres claros
UPDATE Config_Parametros SET Concepto = 'Roles que gestionan el portal de firmas de trabajadores activos'
WHERE Modulo = 'CloudDocs' AND Seccion = 'Firmas' AND Concepto = 'Roles_Firmas_Trabajadores_Activos';

-- Bloque 9
UPDATE Config_Parametros SET Concepto = 'Roles que gestionan el portal de firmas de trabajadores retirados'
WHERE Modulo = 'CloudDocs' AND Seccion = 'Firmas' AND Concepto = 'Roles_Firmas_Trabajadores_Retirados';
