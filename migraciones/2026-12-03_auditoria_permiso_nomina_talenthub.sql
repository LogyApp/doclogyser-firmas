-- Auditoría de cambios: el rol Nomina también ve la pestaña Talent Hub (datos del trabajador), porque desde la
-- fase 4 los retiros y traslados que hace Nómina se registran ahí (sección "Retiros (Nómina)", "Traslados (Nómina)").
-- Decisión de William, 2026-12-03. Ya se ejecutó en la base ese día; este archivo deja el registro.
-- Se puede ejecutar más de una vez (solo agrega Nomina si no está).
UPDATE Config_Parametros
   SET Parametro = CONCAT(Parametro, ', Nomina')
 WHERE Modulo = 'configuracion' AND Seccion = 'Auditoria' AND Concepto = 'Ver auditoría: talenthub'
   AND FIND_IN_SET('nomina', LOWER(REPLACE(Parametro, ' ', ''))) = 0;
