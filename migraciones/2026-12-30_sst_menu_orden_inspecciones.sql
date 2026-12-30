-- Orden del menú OTROS en SST: ATS antes de las inspecciones, y las inspecciones juntas
-- (Vehículos y luego un formato tras otro). Solo cambia la columna Orden; se puede ejecutar varias veces.
-- Un formato de inspección nuevo debe ir con Orden 18 en adelante.
UPDATE Maestro_Menu SET Orden = 11 WHERE Modulo = 'sst' AND Seccion = 'ATS';
UPDATE Maestro_Menu SET Orden = 12 WHERE Modulo = 'sst' AND Seccion = 'Inspecciones_vehiculos';
UPDATE Maestro_Menu SET Orden = 13 WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Ambiental';
UPDATE Maestro_Menu SET Orden = 14 WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Botiquin';
UPDATE Maestro_Menu SET Orden = 15 WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Riesgo Mecanico';
UPDATE Maestro_Menu SET Orden = 16 WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Extintores';
UPDATE Maestro_Menu SET Orden = 17 WHERE Modulo = 'sst' AND Seccion = 'Inspeccion Instalaciones';
