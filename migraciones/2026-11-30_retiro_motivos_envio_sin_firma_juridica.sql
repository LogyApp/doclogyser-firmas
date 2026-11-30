-- ════════════════════════════════════════════════════════════════════════════
-- Retiros: los motivos que gestiona Jurídica en LogySign (Config_condicion_retiros.GestionaJuridica = 1)
-- también envían la documentación al correo del trabajador sin pedirle firma (con sello y constancia
-- de comunicación, doc. 100), igual que Renuncia.
-- Fecha: 2026-11-30
-- Solo actualiza el valor de una fila existente de Config_Parametros. Se puede ejecutar más de una vez.
-- ════════════════════════════════════════════════════════════════════════════

UPDATE Config_Parametros
   SET Parametro = 'Renuncia, Mutuo Acuerdo, Terminación con Justa Causa, Terminación Sin Justa Causa, Terminación del contrato, Terminación en Periodo de Prueba, Terminación por Pensión, Terminación Obra o Labor'
 WHERE Modulo = 'nomina' AND Seccion = 'Retiros'
   AND Concepto = 'Motivos con envío de documentos sin firma del trabajador';
