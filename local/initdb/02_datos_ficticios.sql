SET NAMES utf8mb4;
-- Datos 100 % FICTICIOS para pruebas locales. Ninguna persona ni correo es real.

INSERT INTO Maestro_Operaciones (`OPERACIÓN`, REGIONAL) VALUES
  ('OPERACION NORTE 1', 'NORTE'),
  ('OPERACION NORTE 2', 'NORTE'),
  ('OPERACION SUR 1',   'SUR'),
  ('OPERACION CERRADA', 'INACTIVO');

-- Un usuario por tipo de acceso, para probar 1 = todo, 2 = regional, 3 = operación.
INSERT INTO Maestro_Usuarios (ID, Nombre, Colaborador, Rol, Cargo, Regional, Dispositivo, `Operación`, Email, Telefono) VALUES
  ('prueba.sistema',   'Ana Prueba Sistema',   'Ana Prueba Sistema',   'Sistema',     'Analista de sistemas', 'NORTE', '',                  'OPERACION NORTE 1', 'ana.sistema@ejemplo.local',   '3000000001'),
  ('prueba.nomina',    'Beto Prueba Nomina',   'Beto Prueba Nomina',   'Nomina',      'Analista de nómina',   'NORTE', '',                  'OPERACION NORTE 1', 'beto.nomina@ejemplo.local',   '3000000002'),
  ('prueba.coordR',    'Carla Prueba CoordR',  'Carla Prueba CoordR',  'CoordinadorR','Coordinadora regional','NORTE', '',                  'OPERACION NORTE 1', 'carla.coordr@ejemplo.local',  '3000000003'),
  ('prueba.auxiliar',  'Dario Prueba Aux',     'Dario Prueba Aux',     'Auxiliar',    'Auxiliar operativo',   'SUR',   'OPERACION SUR 1',   'OPERACION SUR 1',   'dario.aux@ejemplo.local',     '3000000004'),
  ('prueba.sinrol',    'Elsa Prueba SinRol',   'Elsa Prueba SinRol',   '',            'Sin rol',              'SUR',   '',                  'OPERACION SUR 1',   'elsa.sinrol@ejemplo.local',   '3000000005');

INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden) VALUES
  ('nomina', 'Retiro',  'Sistema, Nomina', 1, 'Retiros', '/nomina?tab=retiro', 1),
  ('nomina', 'Retiro',  'CoordinadorR',    2, 'Retiros', '/nomina?tab=retiro', 1),
  ('nomina', 'Retiro',  'Auxiliar',        3, 'Retiros', '/nomina?tab=retiro', 1),
  ('nomina', 'Activo',  'Sistema, Nomina', 1, 'Activos', '/nomina?tab=activo', 2),
  ('nomina', 'Activo',  'Auxiliar',        3, 'Activos', '/nomina?tab=activo', 2);

-- Parámetros del asistente (módulo 'asistente'); en local la IA arranca apagada para datos.
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion) VALUES
  ('asistente', 'Gobierno', 'Asistente habilitado', '', 'SI', 'Enciende o apaga todo el asistente IA. Si se deja vacío, el asistente queda apagado.'),
  ('asistente', 'Gobierno', 'Consultas de datos habilitadas', '', 'NO', 'Permite que el asistente consulte datos de la plataforma. Si es NO, solo funciona como guía de la plataforma.'),
  ('asistente', 'Acceso', 'Usuarios piloto', '', 'prueba.sistema, prueba.nomina, prueba.coordR, prueba.auxiliar', 'IDs de Maestro_Usuarios (separados por coma) que pueden usar el asistente durante el piloto.'),
  ('asistente', 'Datos', 'Habilitar salud', '', 'NO', 'Permite consultas de datos de salud (casos médicos, incapacidades). Debe seguir en NO hasta la aprobación de Jurídica.'),
  ('asistente', 'Limites', 'Mensajes por dia', '', '60', 'Máximo de mensajes al asistente por usuario al día. Si se deja vacío se usa 60.'),
  ('asistente', 'Limites', 'Filas por consulta', '', '50', 'Máximo de registros que devuelve una consulta del asistente. Si se deja vacío se usa 50.'),
  ('asistente', 'Limites', 'Tope mensual USD', '', '100', 'Gasto máximo mensual en la API de Gemini. Al 80 % avisa al rol Sistema y al 100 % pausa el asistente.');
