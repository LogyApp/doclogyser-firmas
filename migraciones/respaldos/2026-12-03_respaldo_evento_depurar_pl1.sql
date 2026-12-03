-- Respaldo de la definición del evento evt_depurar_pl1_servicios y del procedimiento
-- DepurarPL1Servicios, tomados de la base Desplegables el 2026-12-03, antes de retirarlos.
-- Su trabajo pasó al código: src/services/placasDepuracion.js (21:00 hora de Colombia).
-- Para restaurarlos, ejecutar este archivo completo (con DELIMITER, desde un cliente MySQL).

DELIMITER $$
CREATE PROCEDURE IF NOT EXISTS Desplegables.DepurarPL1Servicios()
BEGIN
  UPDATE Desplegables.Dynamic_Servicios ds
  JOIN Desplegables.Dynamic_Recibos dr ON ds.IdRecibo = dr.IdRecibo
  JOIN (
    SELECT mp.Placa, mp.ID,
      ROW_NUMBER() OVER (PARTITION BY mp.Placa ORDER BY mp.ID DESC) as rn
    FROM Desplegables.Maestro_Placas mp
  ) mp_reciente ON dr.Placa = mp_reciente.Placa AND mp_reciente.rn = 1
  LEFT JOIN Desplegables.Maestro_Placas mp_check ON ds.PL1 = mp_check.ID
  SET ds.PL1 = mp_reciente.ID
  WHERE ds.PL1 IS NOT NULL
    AND ds.PL1 != ''
    AND mp_check.ID IS NULL
    AND dr.Placa IS NOT NULL
    AND dr.Placa != '';

  UPDATE Desplegables.Dynamic_Servicios ds
  LEFT JOIN Desplegables.Maestro_Placas mp ON ds.PL1 = mp.ID
  SET ds.PL1 = NULL
  WHERE ds.PL1 IS NOT NULL
    AND ds.PL1 != ''
    AND mp.ID IS NULL;

  UPDATE Desplegables.Maestro_Placas mp
  JOIN (
    SELECT mp2.ID, dr.Nit as nit_resuelto
    FROM Desplegables.Maestro_Placas mp2
    JOIN (
      SELECT Placa, MAX(Nit) as Nit
      FROM Desplegables.Dynamic_Recibos
      WHERE Nit IS NOT NULL AND Nit != 0 AND Nit != 222222222222
      GROUP BY Placa
    ) dr ON mp2.Placa = dr.Placa
    WHERE (mp2.Nit IS NULL OR mp2.Nit = 0)
  ) resuelto ON mp.ID = resuelto.ID
  SET mp.Nit = resuelto.nit_resuelto;

  UPDATE Desplegables.Maestro_Placas
  SET Nit = NULL
  WHERE Nit = 222222222222;
END$$
DELIMITER ;

CREATE EVENT IF NOT EXISTS Desplegables.evt_depurar_pl1_servicios
  ON SCHEDULE EVERY 1 DAY STARTS '2026-04-21 02:00:00'
  ENABLE
  DO CALL Desplegables.DepurarPL1Servicios();
