-- Amplía el piloto de LIA (Maestro_Menu: Modulo='ia', Seccion='Asistente')
-- agregando los roles Facturación, Subgerente y Gerencia junto a Sistema.
-- Consumo y Fichas continúan reservados para Sistema.
-- Se puede ejecutar más de una vez de forma segura (idempotente).

UPDATE Maestro_Menu
SET Rol = 'Sistema, Facturación, Subgerente, Gerencia'
WHERE Modulo = 'ia'
  AND Seccion = 'Asistente'
  AND Acceso = 1;
