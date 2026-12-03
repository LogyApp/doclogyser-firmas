-- Kardex: deshabilitar el evento heredado de AppSheet evt_procesar_kardex_pendientes (corría cada 5 segundos).
-- Llamaba a proc_CompletarTransferencia, que NO existe en la base: cuando encontraba un movimiento, lo marcaba
-- Procesando = 1, la llamada fallaba y el pedido quedaba atascado (5 pedidos de septiembre de 2026).
-- La app ya no lo necesita: al recibir un pedido (inventario.js, /api/kardex-pendiente/recibir-orden y
-- recibir-masivo) registra la ENTRADA en destino y la devolución al origen, y las solicitudes se completan con
-- completarSolicitud (src/solicitudes/kardex.service.js), que tampoco usa el procedimiento.
-- Ejecutado el 2026-12-03 con la confirmación de William; este archivo deja el registro. Se puede ejecutar más de una vez.

-- 1. Deshabilitar (no borrar: la definición se conserva)
ALTER EVENT evt_procesar_kardex_pendientes DISABLE;

-- 2. Quitar la marca "en proceso" de los 5 pedidos que el evento dejó atascados. Ya estaban RECIBIDOS en la app
--    y cada uno tiene su ENTRADA en destino; la marca solo impedía editarlos o borrarlos.
UPDATE Kardex_Pendiente
   SET Procesando = 0
 WHERE Procesando = 1 AND Estado = 'RECIBIDO'
   AND Id IN ('SOL-1788964085268-2B2F3A','SOL-1789392669580-E1989D','SOL-1789652468624-ABA327',
              'SOL-1789652468744-B01FF4','SOL-1789652468841-8C76F4');

-- Verificación: el evento debe quedar DISABLED y no debe haber pedidos con Procesando = 1
SELECT
  (SELECT STATUS FROM information_schema.EVENTS WHERE EVENT_SCHEMA = DATABASE() AND EVENT_NAME = 'evt_procesar_kardex_pendientes') AS evento,
  (SELECT COUNT(*) FROM Kardex_Pendiente WHERE Procesando = 1) AS pedidos_atascados;
