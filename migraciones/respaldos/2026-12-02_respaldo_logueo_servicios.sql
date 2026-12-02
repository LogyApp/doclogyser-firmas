-- Respaldo de los objetos de la bitácora vieja de Facturación que se quitan en
-- migraciones/2026-12-02_retirar_logueo_servicios.sql (Fase 2 de la Auditoría de cambios).
-- Para volver a crearlos: ejecutar este archivo en un cliente que soporte DELIMITER (Workbench, HeidiSQL, mysql CLI),
-- después de recrear la tabla Dynamic_Logueo_Servicios (misma estructura que Dynamic_Logueo_Servicios_Hist).
USE `Desplegables`;

-- ── Vistas (las usaba AppSheet) ─────────────────────────────────────────────
CREATE OR REPLACE VIEW `Logueo_Servicios` AS
select `DLS`.`IdLogueo` AS `IdLogueo`,(case when (`DLS`.`Estado` = 'Nuevo') then 'Green' when (`DLS`.`Estado` = 'Modificado') then 'Orange' else '' end) AS `Estado`,`DR`.`Operación` AS `Operación`,`DLS`.`Recibo` AS `IdRecibo`,`DR`.`Consecutivo Recibo` AS `Recibo`,`DLS`.`Servicio` AS `IdServicio`,(case when (`DLS`.`Columna` = 'PL1') then 'Placa' else `DLS`.`Columna` end) AS `Campo`,(case when (`DLS`.`Columna` = 'PL1') then `MP`.`Placa` when (`DLS`.`Columna` = 'Transportadora') then `MT`.`Transportadora` else `DLS`.`Dato` end) AS `Dato`,`DLS`.`Fecha_Registro` AS `Fecha Registro`,`DLS`.`Usuario` AS `Usuario`,`DLS`.`Quincena` AS `Quincena` from (((`Desplegables`.`Dynamic_Logueo_Servicios` `DLS` left join `Desplegables`.`Dynamic_Recibos` `DR` on((`DLS`.`Recibo` = `DR`.`IdRecibo`))) left join `Desplegables`.`Maestro_Placas` `MP` on(((`DLS`.`Dato` = `MP`.`ID`) and (`DLS`.`Columna` = 'PL1')))) left join `Desplegables`.`Maestro_Transportadora` `MT` on(((`DLS`.`Dato` = `MT`.`ID`) and (`DLS`.`Columna` = 'Transportadora')))) where ((`DLS`.`Fecha_Registro` >= date_format((curdate() - interval 2 month),'%Y-%m-01')) and (`DLS`.`Dato` <> 'NA'));

-- Alertaba cuando la Cantidad o el Valor Unitario de un servicio bajaba respecto al valor anterior
CREATE OR REPLACE VIEW `Auditoria_Servicios` AS
select `DLS`.`IdLogueo` AS `IdLogueo`,(case when (`DLS`.`Estado` = 'Nuevo') then 'Green' when (`DLS`.`Estado` = 'Modificado') then 'Orange' else '' end) AS `Estado`,`DR`.`Operación` AS `Operación`,`DLS`.`Recibo` AS `IdRecibo`,`DR`.`Consecutivo Recibo` AS `Recibo`,`DLS`.`Servicio` AS `IdServicio`,`DLS`.`Columna` AS `Campo`,`DLS`.`Dato` AS `Dato`,`DLS`.`Fecha_Registro` AS `Fecha Registro`,`DLS`.`Usuario` AS `Usuario`,`DLS`.`Quincena` AS `Quincena` from ((((select `Desplegables`.`Dynamic_Logueo_Servicios`.`Servicio` AS `Servicio`,`Desplegables`.`Dynamic_Logueo_Servicios`.`Columna` AS `Columna`,max(`Desplegables`.`Dynamic_Logueo_Servicios`.`Fecha_Registro`) AS `max_fecha` from `Desplegables`.`Dynamic_Logueo_Servicios` where (`Desplegables`.`Dynamic_Logueo_Servicios`.`Columna` in ('Cantidad','Valor Unitario')) group by `Desplegables`.`Dynamic_Logueo_Servicios`.`Servicio`,`Desplegables`.`Dynamic_Logueo_Servicios`.`Columna` having (count(0) > 1)) `ultimos` join `Desplegables`.`Dynamic_Logueo_Servicios` `DLS` on(((`DLS`.`Servicio` = `ultimos`.`Servicio`) and (`DLS`.`Columna` = `ultimos`.`Columna`) and (`DLS`.`Fecha_Registro` = `ultimos`.`max_fecha`)))) left join `Desplegables`.`Dynamic_Recibos` `DR` on((`DLS`.`Recibo` = `DR`.`IdRecibo`))) left join `Desplegables`.`Dynamic_Servicios` `DS` on((`DLS`.`Servicio` = `DS`.`IdServicio`))) where ((cast(`DLS`.`Dato` as unsigned) < (select max(cast(`DLS2`.`Dato` as unsigned)) from `Desplegables`.`Dynamic_Logueo_Servicios` `DLS2` where ((`DLS2`.`Servicio` = `DLS`.`Servicio`) and (`DLS2`.`Columna` = `DLS`.`Columna`) and (`DLS2`.`Fecha_Registro` < `DLS`.`Fecha_Registro`)))) and (`DS`.`Forma De Pago` <> 3) and (`DS`.`Forma De Pago` <> 7) and (`DLS`.`Dato` <> 'NA') and (`DLS`.`Fecha_Registro` >= date_format((curdate() - interval 2 month),'%Y-%m-01')));

DELIMITER $$

-- ── Triggers ────────────────────────────────────────────────────────────────
CREATE TRIGGER `logueo_recibos_insert` AFTER INSERT ON `Dynamic_Recibos` FOR EACH ROW
BEGIN
    DECLARE vQuincena VARCHAR(50);
    SET vQuincena = CONCAT(MONTH(NEW.Fecha), '. ',
        CASE MONTH(NEW.Fecha) WHEN 1 THEN 'Enero' WHEN 2 THEN 'Febrero' WHEN 3 THEN 'Marzo' WHEN 4 THEN 'Abril'
          WHEN 5 THEN 'Mayo' WHEN 6 THEN 'Junio' WHEN 7 THEN 'Julio' WHEN 8 THEN 'Agosto' WHEN 9 THEN 'Septiembre'
          WHEN 10 THEN 'Octubre' WHEN 11 THEN 'Noviembre' WHEN 12 THEN 'Diciembre' END,
        IF(DAYOFMONTH(NEW.Fecha) > 15, ' Q2', ' Q1'));
    INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, 'Recibo', 'Cliente a Facturar', IF(TRIM(NEW.`Cliente a Facturar`) IS NULL OR TRIM(NEW.`Cliente a Facturar`) = '', 'NA', NEW.`Cliente a Facturar`), 'Nuevo', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena);
    INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, 'Recibo', 'Nit', IF(TRIM(NEW.Nit) IS NULL OR TRIM(NEW.Nit) = '', 'NA', NEW.Nit), 'Nuevo', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena);
    INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, 'Recibo', 'Telefono', IF(TRIM(NEW.Telefono) IS NULL OR TRIM(NEW.Telefono) = '', 'NA', NEW.Telefono), 'Nuevo', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena);
    INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, 'Recibo', 'Email', IF(NEW.Email IS NULL OR TRIM(NEW.Email) = '', 'NA', NEW.Email), 'Nuevo', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena);
    INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, 'Recibo', 'Modalidad', IF(TRIM(NEW.Modalidad) IS NULL OR TRIM(NEW.Modalidad) = '', 'NA', NEW.Modalidad), 'Nuevo', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena);
    INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, 'Recibo', 'Retefuente', IF(NEW.Retefuente IS NULL OR TRIM(NEW.Retefuente) = '', 'NA', NEW.Retefuente), 'Nuevo', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena);
    INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, 'Recibo', 'ReteIVA', IF(NEW.ReteIVA IS NULL OR TRIM(NEW.ReteIVA) = '', 'NA', NEW.ReteIVA), 'Nuevo', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena);
    INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, 'Recibo', 'ReteICA', IF(NEW.ReteICA IS NULL OR TRIM(NEW.ReteICA) = '', 'NA', NEW.ReteICA), 'Nuevo', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena);
END$$

CREATE TRIGGER `logueo_recibos_update` AFTER UPDATE ON `Dynamic_Recibos` FOR EACH ROW
BEGIN
    DECLARE vQuincena VARCHAR(50);
    SET vQuincena = CONCAT(MONTH(NEW.Fecha), '. ',
        CASE MONTH(NEW.Fecha) WHEN 1 THEN 'Enero' WHEN 2 THEN 'Febrero' WHEN 3 THEN 'Marzo' WHEN 4 THEN 'Abril'
          WHEN 5 THEN 'Mayo' WHEN 6 THEN 'Junio' WHEN 7 THEN 'Julio' WHEN 8 THEN 'Agosto' WHEN 9 THEN 'Septiembre'
          WHEN 10 THEN 'Octubre' WHEN 11 THEN 'Noviembre' WHEN 12 THEN 'Diciembre' END,
        IF(DAYOFMONTH(NEW.Fecha) > 15, ' Q2', ' Q1'));
    IF COALESCE(NEW.`Cliente a Facturar`,'') <> COALESCE(OLD.`Cliente a Facturar`,'') THEN
        INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, 'Recibo', 'Cliente a Facturar', IF(TRIM(NEW.`Cliente a Facturar`) IS NULL OR TRIM(NEW.`Cliente a Facturar`) = '', 'NA', NEW.`Cliente a Facturar`), 'Modificado', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena);
    END IF;
    IF COALESCE(NEW.Nit,'') <> COALESCE(OLD.Nit,'') THEN
        INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, 'Recibo', 'Nit', IF(TRIM(NEW.Nit) IS NULL OR TRIM(NEW.Nit) = '', 'NA', NEW.Nit), 'Modificado', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena);
    END IF;
    IF COALESCE(NEW.Telefono,'') <> COALESCE(OLD.Telefono,'') THEN
        INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, 'Recibo', 'Telefono', IF(TRIM(NEW.Telefono) IS NULL OR TRIM(NEW.Telefono) = '', 'NA', NEW.Telefono), 'Modificado', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena);
    END IF;
    IF COALESCE(NEW.Email,'') <> COALESCE(OLD.Email,'') THEN
        INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, 'Recibo', 'Email', IF(NEW.Email IS NULL OR TRIM(NEW.Email) = '', 'NA', NEW.Email), 'Modificado', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena);
    END IF;
    IF COALESCE(NEW.Modalidad,'') <> COALESCE(OLD.Modalidad,'') THEN
        INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, 'Recibo', 'Modalidad', IF(TRIM(NEW.Modalidad) IS NULL OR TRIM(NEW.Modalidad) = '', 'NA', NEW.Modalidad), 'Modificado', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena);
    END IF;
    IF COALESCE(NEW.Retefuente,'') <> COALESCE(OLD.Retefuente,'') THEN
        INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, 'Recibo', 'Retefuente', IF(NEW.Retefuente IS NULL OR TRIM(NEW.Retefuente) = '', 'NA', NEW.Retefuente), 'Modificado', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena);
    END IF;
    IF COALESCE(NEW.ReteIVA,'') <> COALESCE(OLD.ReteIVA,'') THEN
        INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, 'Recibo', 'ReteIVA', IF(NEW.ReteIVA IS NULL OR TRIM(NEW.ReteIVA) = '', 'NA', NEW.ReteIVA), 'Modificado', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena);
    END IF;
    IF COALESCE(NEW.ReteICA,'') <> COALESCE(OLD.ReteICA,'') THEN
        INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, 'Recibo', 'ReteICA', IF(NEW.ReteICA IS NULL OR TRIM(NEW.ReteICA) = '', 'NA', NEW.ReteICA), 'Modificado', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena);
    END IF;
END$$

CREATE TRIGGER `logueo_servicios_insert` AFTER INSERT ON `Dynamic_Servicios` FOR EACH ROW
BEGIN
    DECLARE vQuincena VARCHAR(50);
    SET vQuincena = CONCAT(MONTH(NEW.`Hora Inicio`), '. ',
        CASE MONTH(NEW.`Hora Inicio`) WHEN 1 THEN 'Enero' WHEN 2 THEN 'Febrero' WHEN 3 THEN 'Marzo' WHEN 4 THEN 'Abril'
          WHEN 5 THEN 'Mayo' WHEN 6 THEN 'Junio' WHEN 7 THEN 'Julio' WHEN 8 THEN 'Agosto' WHEN 9 THEN 'Septiembre'
          WHEN 10 THEN 'Octubre' WHEN 11 THEN 'Noviembre' WHEN 12 THEN 'Diciembre' END,
        IF(DAYOFMONTH(NEW.`Hora Inicio`) > 15, ' Q2', ' Q1'));
    IF NEW.IdServicio IS NOT NULL AND NEW.IdServicio <> '' THEN
        INSERT INTO Desplegables.Dynamic_Logueo_Servicios (Recibo, Servicio, Columna, Dato, Estado, Fecha_Registro, Usuario, Quincena)
        VALUES (NEW.IdRecibo, NEW.IdServicio, 'IdServicio', NEW.IdServicio, 'Nuevo', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena);
    END IF;
    IF COALESCE(NEW.Estado, '') <> '' THEN INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, NEW.IdServicio, 'Estado', NEW.Estado, 'Nuevo', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena); END IF;
    IF COALESCE(NEW.Transportadora, '') <> '' THEN INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, NEW.IdServicio, 'Transportadora', NEW.Transportadora, 'Nuevo', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena); END IF;
    IF COALESCE(NEW.`Proveedor Texto`, '') <> '' THEN INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, NEW.IdServicio, 'Proveedor Texto', NEW.`Proveedor Texto`, 'Nuevo', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena); END IF;
    IF COALESCE(NEW.Actividad, '') <> '' THEN INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, NEW.IdServicio, 'Actividad', NEW.Actividad, 'Nuevo', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena); END IF;
    IF COALESCE(NEW.Vehiculo, '') <> '' THEN INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, NEW.IdServicio, 'Vehiculo', NEW.Vehiculo, 'Nuevo', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena); END IF;
    IF COALESCE(NEW.PL1, '') <> '' THEN INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, NEW.IdServicio, 'PL1', NEW.PL1, 'Nuevo', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena); END IF;
    IF COALESCE(NEW.Unidad, '') <> '' THEN INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, NEW.IdServicio, 'Unidad', NEW.Unidad, 'Nuevo', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena); END IF;
    IF COALESCE(NEW.Cantidad, '') <> '' THEN INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, NEW.IdServicio, 'Cantidad', NEW.Cantidad, 'Nuevo', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena); END IF;
    IF COALESCE(NEW.`Valor Unitario`, '') <> '' THEN INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, NEW.IdServicio, 'Valor Unitario', NEW.`Valor Unitario`, 'Nuevo', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena); END IF;
    IF COALESCE(NEW.`Forma De Pago`, '') <> '' THEN INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, NEW.IdServicio, 'Forma De Pago', NEW.`Forma De Pago`, 'Nuevo', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena); END IF;
    IF COALESCE(NEW.`Foto Transferencia`, '') <> '' THEN INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, NEW.IdServicio, 'Foto Transferencia', NEW.`Foto Transferencia`, 'Nuevo', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena); END IF;
END$$

CREATE TRIGGER `logueo_servicios_update` AFTER UPDATE ON `Dynamic_Servicios` FOR EACH ROW
BEGIN
    DECLARE vQuincena VARCHAR(50);
    SET vQuincena = CONCAT(MONTH(NEW.`Hora Inicio`), '. ',
        CASE MONTH(NEW.`Hora Inicio`) WHEN 1 THEN 'Enero' WHEN 2 THEN 'Febrero' WHEN 3 THEN 'Marzo' WHEN 4 THEN 'Abril'
          WHEN 5 THEN 'Mayo' WHEN 6 THEN 'Junio' WHEN 7 THEN 'Julio' WHEN 8 THEN 'Agosto' WHEN 9 THEN 'Septiembre'
          WHEN 10 THEN 'Octubre' WHEN 11 THEN 'Noviembre' WHEN 12 THEN 'Diciembre' END,
        IF(DAYOFMONTH(NEW.`Hora Inicio`) > 15, ' Q2', ' Q1'));
    IF COALESCE(NEW.IdServicio,'') <> COALESCE(OLD.IdServicio,'') THEN
        INSERT INTO Desplegables.Dynamic_Logueo_Servicios (Recibo, Servicio, Columna, Dato, Estado, Fecha_Registro, Usuario, Quincena)
        VALUES (NEW.IdRecibo, NEW.IdServicio, 'IdServicio', NEW.IdServicio, 'Modificado', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena);
    END IF;
    IF COALESCE(NEW.Estado,'') <> COALESCE(OLD.Estado,'') THEN INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, NEW.IdServicio, 'Estado', NEW.Estado, 'Modificado', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena); END IF;
    IF COALESCE(NEW.Transportadora,'') <> COALESCE(OLD.Transportadora,'') THEN INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, NEW.IdServicio, 'Transportadora', NEW.Transportadora, 'Modificado', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena); END IF;
    IF COALESCE(NEW.`Proveedor Texto`,'') <> COALESCE(OLD.`Proveedor Texto`,'') THEN INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, NEW.IdServicio, 'Proveedor Texto', NEW.`Proveedor Texto`, 'Modificado', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena); END IF;
    IF COALESCE(NEW.Actividad,'') <> COALESCE(OLD.Actividad,'') THEN INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, NEW.IdServicio, 'Actividad', NEW.Actividad, 'Modificado', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena); END IF;
    IF COALESCE(NEW.Vehiculo,'') <> COALESCE(OLD.Vehiculo,'') THEN INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, NEW.IdServicio, 'Vehiculo', NEW.Vehiculo, 'Modificado', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena); END IF;
    -- PL1: solo loguea si el nuevo valor no es NULL ni vacío
    IF COALESCE(NEW.PL1,'') <> COALESCE(OLD.PL1,'') AND COALESCE(NEW.PL1,'') <> '' THEN INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, NEW.IdServicio, 'PL1', NEW.PL1, 'Modificado', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena); END IF;
    IF COALESCE(NEW.Unidad,'') <> COALESCE(OLD.Unidad,'') THEN INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, NEW.IdServicio, 'Unidad', NEW.Unidad, 'Modificado', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena); END IF;
    IF COALESCE(NEW.Cantidad,'') <> COALESCE(OLD.Cantidad,'') THEN INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, NEW.IdServicio, 'Cantidad', NEW.Cantidad, 'Modificado', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena); END IF;
    IF COALESCE(NEW.`Valor Unitario`,'') <> COALESCE(OLD.`Valor Unitario`,'') THEN INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, NEW.IdServicio, 'Valor Unitario', NEW.`Valor Unitario`, 'Modificado', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena); END IF;
    IF COALESCE(NEW.`Forma De Pago`,'') <> COALESCE(OLD.`Forma De Pago`,'') THEN INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, NEW.IdServicio, 'Forma De Pago', NEW.`Forma De Pago`, 'Modificado', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena); END IF;
    IF COALESCE(NEW.`Foto Transferencia`,'') <> COALESCE(OLD.`Foto Transferencia`,'') THEN INSERT INTO Desplegables.Dynamic_Logueo_Servicios VALUES (NULL, NEW.IdRecibo, NEW.IdServicio, 'Foto Transferencia', NEW.`Foto Transferencia`, 'Modificado', DATE_SUB(NOW(), INTERVAL 5 HOUR), NEW.Usuario, vQuincena); END IF;
END$$

DELIMITER ;
