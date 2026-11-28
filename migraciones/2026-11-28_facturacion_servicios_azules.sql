-- Facturación › servicios Azules (prellenados por el cliente en /facturacion/cliente).
-- Fecha: 2026-11-28
--   * El enlace es solo para el mismo día: a las 2:00 AM (antes del borrado de recibos vacíos)
--     se borran los servicios Azules de días anteriores; se guarda copia en el historial.
--   * Aviso del mismo día en la página del cliente.
-- Se puede ejecutar más de una vez.

-- Bloque 1: historial de los servicios Azules borrados (copia completa en Datos)
CREATE TABLE IF NOT EXISTS Historial_Servicios_Azules_Borrados (
  id INT AUTO_INCREMENT PRIMARY KEY,
  IdServicio VARCHAR(100) NOT NULL,
  IdRecibo VARCHAR(100) NULL,
  FechaServicio DATETIME NULL,
  Datos LONGTEXT NULL,
  FechaBorrado DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_hist_azules_servicio (IdServicio),
  INDEX idx_hist_azules_fecha (FechaBorrado)
);

-- Bloque 2
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'facturacion', 'Cliente', 'Habilitar borrado automático de servicios azules de días anteriores', 'Booleano', '1',
       '1 = cada día a las 2:00 AM se borran los servicios en Azul (prellenados por el cliente) que el líder no completó el día anterior o antes, guardando copia en Historial_Servicios_Azules_Borrados; si el recibo queda vacío lo elimina el borrado de recibos sin servicios. 0 o sin la fila = no se borran.'
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'facturacion' AND Seccion = 'Cliente' AND Concepto = 'Habilitar borrado automático de servicios azules de días anteriores');

-- Bloque 3
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'facturacion', 'Cliente', 'Aviso de servicio del mismo día en el enlace público', 'Texto',
       'Este registro es solo para vehículos que se atienden hoy. No registre servicios para otro día: lo que quede sin atender se borra en la noche.',
       'Aviso que ve el cliente al abrir el enlace público para que solo registre vehículos que se atienden el mismo día. Vacío = no se muestra.'
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'facturacion' AND Seccion = 'Cliente' AND Concepto = 'Aviso de servicio del mismo día en el enlace público');
