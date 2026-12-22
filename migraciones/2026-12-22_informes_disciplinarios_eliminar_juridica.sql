-- Nómina > Informes Disciplinarios:
-- 1) "Roles que pueden eliminar informes disciplinarios" -> solo Sistema.
-- 2) Nuevo parámetro "Roles que pueden anular informes disciplinarios" -> Sistema, Juridica.
-- Idempotente: se puede ejecutar más de una vez.

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'nomina', 'Informes Disciplinarios', 'Roles que pueden eliminar informes disciplinarios', 'Rol', 'Sistema', 'Roles (separados por coma) que pueden eliminar definitivamente informes disciplinarios con confirmación del radicado y registro en auditoría. Vacío: nadie puede eliminar.' FROM DUAL
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
  WHERE Modulo = 'nomina' AND Seccion = 'Informes Disciplinarios'
    AND Concepto = 'Roles que pueden eliminar informes disciplinarios'
);

UPDATE Config_Parametros
SET Parametro = 'Sistema'
WHERE Modulo = 'nomina' AND Seccion = 'Informes Disciplinarios'
  AND Concepto = 'Roles que pueden eliminar informes disciplinarios';

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'nomina', 'Informes Disciplinarios', 'Roles que pueden anular informes disciplinarios', 'Rol', 'Sistema, Juridica', 'Roles (separados por coma) que pueden anular informes disciplinarios registrados con confirmación del radicado y motivo obligatorio (el informe queda visible en estado Anulado y registrado en auditoría). Vacío: nadie puede anular.' FROM DUAL
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
  WHERE Modulo = 'nomina' AND Seccion = 'Informes Disciplinarios'
    AND Concepto = 'Roles que pueden anular informes disciplinarios'
);
