-- Alerta de "bajadas de valor" sobre la Auditoría de cambios (reemplaza la vista vieja Auditoria_Servicios).
-- Ejecutar DESPUÉS de migraciones/2026-12-02_retirar_logueo_servicios.sql (que borra la vista vieja).
--
-- La vista conserva el nombre Auditoria_Servicios y las columnas que tenía, para que el Excel que la lee con
-- Power Query siga funcionando. Agrega "Dato Anterior", "Nombre Usuario" y "Motivo".
-- Diferencias con la vista vieja:
--   - Lee de Auditoria_Cambios (desde el 2026-12-02), no de Dynamic_Logueo_Servicios.
--   - Muestra cada bajada (una fila por cambio), no solo el último valor de cada servicio.
--   - IdLogueo es el id de Auditoria_Cambios; Usuario es el ID del usuario (igual que antes).
-- La pantalla /auditoria tiene el mismo filtro ("Solo bajadas de valor", src/services/auditoria.js).
-- Se puede ejecutar más de una vez.

-- ── 1. Formas de pago que no cuentan como bajada (antes estaban fijas en la vista: 3 y 7) ─────────────
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'configuracion', 'Auditoria', 'Bajadas de valor: formas de pago excluidas', 'Forma de pago', '3, 7',
       'IDs de Config_Forma_Pago que no cuentan como bajada de valor en la Auditoría de cambios y en la vista Auditoria_Servicios (3 = crédito, 7 = anulado crédito). Vacío: cuentan todas.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros WHERE Modulo = 'configuracion' AND Seccion = 'Auditoria'
    AND Concepto = 'Bajadas de valor: formas de pago excluidas'
);

-- ── 2. Vista para el Excel (Power Query): bajadas de los últimos 2 meses, desde el día 1 ──────────────
CREATE OR REPLACE VIEW Auditoria_Servicios AS
SELECT
  b.id                              AS `IdLogueo`,
  'Orange'                          AS `Estado`,
  DR.`Operación`                    AS `Operación`,
  DS.IdRecibo                       AS `IdRecibo`,
  DR.`Consecutivo Recibo`           AS `Recibo`,
  b.IdServicio                      AS `IdServicio`,
  b.Campo                           AS `Campo`,
  b.Dato                            AS `Dato`,
  b.DatoAnterior                    AS `Dato Anterior`,
  b.fecha                           AS `Fecha Registro`,
  b.usuario_id                      AS `Usuario`,
  b.usuario_nombre                  AS `Nombre Usuario`,
  CONCAT(MONTH(DS.`Hora Inicio`), '. ',
    ELT(MONTH(DS.`Hora Inicio`), 'Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio',
        'Agosto','Septiembre','Octubre','Noviembre','Diciembre'),
    IF(DAYOFMONTH(DS.`Hora Inicio`) > 15, ' Q2', ' Q1')) AS `Quincena`,
  b.motivo                          AS `Motivo`
FROM (
  SELECT a.id, a.registro_id AS IdServicio, 'Valor Unitario' AS Campo,
         JSON_UNQUOTE(JSON_EXTRACT(a.cambios, '$."Valor Unitario".despues')) AS Dato,
         JSON_UNQUOTE(JSON_EXTRACT(a.cambios, '$."Valor Unitario".antes'))   AS DatoAnterior,
         a.fecha, a.usuario_id, a.usuario_nombre, a.motivo
    FROM Auditoria_Cambios a
   WHERE a.tabla = 'Dynamic_Servicios' AND a.accion = 'EDITAR'
     AND JSON_TYPE(JSON_EXTRACT(a.cambios, '$."Valor Unitario".antes'))   IN ('STRING','INTEGER','DOUBLE','DECIMAL')
     AND JSON_TYPE(JSON_EXTRACT(a.cambios, '$."Valor Unitario".despues')) IN ('STRING','INTEGER','DOUBLE','DECIMAL')
  UNION ALL
  SELECT a.id, a.registro_id, 'Cantidad',
         JSON_UNQUOTE(JSON_EXTRACT(a.cambios, '$."Cantidad".despues')),
         JSON_UNQUOTE(JSON_EXTRACT(a.cambios, '$."Cantidad".antes')),
         a.fecha, a.usuario_id, a.usuario_nombre, a.motivo
    FROM Auditoria_Cambios a
   WHERE a.tabla = 'Dynamic_Servicios' AND a.accion = 'EDITAR'
     AND JSON_TYPE(JSON_EXTRACT(a.cambios, '$."Cantidad".antes'))   IN ('STRING','INTEGER','DOUBLE','DECIMAL')
     AND JSON_TYPE(JSON_EXTRACT(a.cambios, '$."Cantidad".despues')) IN ('STRING','INTEGER','DOUBLE','DECIMAL')
) b
JOIN Dynamic_Servicios DS ON DS.IdServicio = b.IdServicio
LEFT JOIN Dynamic_Recibos DR ON DR.IdRecibo = DS.IdRecibo
WHERE CAST(b.Dato AS DECIMAL(18,2)) < CAST(b.DatoAnterior AS DECIMAL(18,2))
  AND b.fecha >= DATE_FORMAT(CURDATE() - INTERVAL 2 MONTH, '%Y-%m-01')
  AND FIND_IN_SET(CAST(DS.`Forma De Pago` AS CHAR), REPLACE(COALESCE((
        SELECT cp.Parametro FROM Config_Parametros cp
         WHERE cp.Modulo = 'configuracion' AND cp.Seccion = 'Auditoria'
           AND cp.Concepto = 'Bajadas de valor: formas de pago excluidas' LIMIT 1), '3,7'), ' ', '')) = 0;
