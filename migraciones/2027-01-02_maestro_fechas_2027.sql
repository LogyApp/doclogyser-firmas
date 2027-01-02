-- Calendario 2027 en Maestro_Fechas (365 días). Sin estas filas no hay quincena actual en 2027 y los
-- filtros por quincena de Recibos, Servicios, Caja, Asistencia, etc. no encuentran nada.
-- Quincenas: Q1 del 1 al 15, Q2 del 16 a fin de mes (mismos nombres de 2025 y 2026).
-- Festivos: 19, incluido el nuevo del 12 de julio (Virgen de Chiquinquirá, Ley 2578 de 2026).
-- Se puede ejecutar más de una vez: solo agrega las fechas que falten.
INSERT INTO Maestro_Fechas (`Id`, `Fecha`, `Quincena`, `Año`, `Mes`, `Día`, `Estado`)
SELECT b.maxId + c.n + 1, c.f,
       CONCAT(MONTH(c.f), '. ',
         ELT(MONTH(c.f), 'Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'),
         IF(DAY(c.f) <= 15, ' Q1', ' Q2')),
       YEAR(c.f), MONTH(c.f), DAY(c.f),
       IF(c.f IN ('2027-01-01','2027-01-11','2027-03-22','2027-03-25','2027-03-26','2027-05-01','2027-05-10',
                  '2027-05-31','2027-06-07','2027-07-05','2027-07-12','2027-07-20','2027-08-07','2027-08-16',
                  '2027-10-18','2027-11-01','2027-11-15','2027-12-08','2027-12-25'), 'Festivo', NULL)
  FROM (SELECT u.d + t.d * 10 + h.d * 100 AS n, DATE_ADD('2027-01-01', INTERVAL u.d + t.d * 10 + h.d * 100 DAY) AS f
          FROM (SELECT 0 d UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9) u
          CROSS JOIN (SELECT 0 d UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9) t
          CROSS JOIN (SELECT 0 d UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3) h) c
  CROSS JOIN (SELECT COALESCE(MAX(`Id`), 0) AS maxId FROM Maestro_Fechas) b
 WHERE c.f < '2028-01-01'
   AND NOT EXISTS (SELECT 1 FROM Maestro_Fechas mf WHERE mf.`Fecha` = c.f);
