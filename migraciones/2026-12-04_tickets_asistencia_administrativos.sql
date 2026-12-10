-- Migración: Subpestaña "Solicitudes Administrativos" en Nómina > Asistencia y Novedades
-- Fecha: 2026-12-04
-- Idempotente: INSERT ... WHERE NOT EXISTS y UPDATE con WHERE preciso.

-- 1. Roles autorizados para ver la subpestaña "Solicitudes Administrativos" y crear/editar/eliminar
--    registros de asistencia/novedades (en estado Yellow) de personal administrativo ÚNICAMENTE
--    vinculados a un ticket en estado "En Proceso".
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'nomina', 'Asistencia', 'Roles_Gestionar_Tickets_Administrativos', 'Rol',
       'subgerente, Sistema, Nomina',
       'Roles autorizados para ver la subpestaña Solicitudes Administrativos y gestionar (crear, editar o eliminar en estado Yellow) registros de personal con cargo administrativo únicamente cuando exista un ticket En Proceso para ese colaborador. Si se deja vacío, nadie ve esta subpestaña.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
  WHERE Modulo = 'nomina' AND Seccion = 'Asistencia' AND Concepto = 'Roles_Gestionar_Tickets_Administrativos'
);

-- 2. Módulos de Dynamic_Tickets que aparecen en la subpestaña "Solicitudes Administrativos".
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'nomina', 'Asistencia', 'Modulos_Ticket_Asistencia_Admin', 'Lista',
       'Asistencia, Biometrico',
       'Módulos de Dynamic_Tickets (separados por coma) que se muestran y habilitan gestión en la subpestaña Solicitudes Administrativos cuando el ticket relaciona trabajadores con cargo en Cargos_Excluidos_Asistencia. Si se deja vacío, se usa Asistencia y Biometrico.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
  WHERE Modulo = 'nomina' AND Seccion = 'Asistencia' AND Concepto = 'Modulos_Ticket_Asistencia_Admin'
);

-- 3. Retirar a subgerente de Roles_Exencion_Cargos_Asistencia para que no pueda registrar
--    asistencia manual a administrativos por fuera de un ticket.
UPDATE Config_Parametros
   SET Parametro = 'Nomina, Sistema'
 WHERE Modulo = 'nomina'
   AND Seccion = 'Asistencia'
   AND Concepto = 'Roles_Exencion_Cargos_Asistencia'
   AND LOWER(Parametro) LIKE '%subgerente%';
