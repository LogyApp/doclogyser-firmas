SET NAMES utf8mb4;
-- Seudónimos en el historial: la respuesta que ve el usuario (texto, con nombres) se guarda aparte
-- de la que se le reenvía al modelo en turnos siguientes (texto_modelo, con alias PERSONA_XXXXXX).
-- alias: JSON alias -> nombre real, para restituir alias de turnos anteriores.
-- Se ejecuta una sola vez al crear la base local.
ALTER TABLE IA_Mensajes
  ADD COLUMN texto_modelo MEDIUMTEXT NULL AFTER texto,
  ADD COLUMN alias JSON NULL AFTER texto_modelo;
