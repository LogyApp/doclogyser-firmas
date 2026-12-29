-- ============================================================================
-- Contabilidad › Caja Chica › Proveedores
-- Agrega parámetro en Config_Parametros para controlar qué roles pueden
-- editar y eliminar proveedores desde la subpestaña Proveedores de Caja Chica.
-- Idempotente: puede ejecutarse más de una vez sin duplicar filas.
-- ============================================================================

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT
  'contabilidad',
  'Caja Operativa',
  'Roles que pueden editar y eliminar proveedores',
  'Rol',
  'Sistema, Contabilidad',
  'Roles (separados por coma) autorizados para editar y eliminar proveedores en Contabilidad › Caja Chica › Proveedores. Si se deja vacía, ningún rol podrá editar ni eliminar proveedores.'
FROM DUAL
WHERE NOT EXISTS (
  SELECT 1
  FROM Config_Parametros
  WHERE Modulo = 'contabilidad'
    AND Seccion = 'Caja Operativa'
    AND Concepto = 'Roles que pueden editar y eliminar proveedores'
);
