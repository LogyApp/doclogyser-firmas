// Error esperado de una consulta (sin permiso, fecha mal escrita, operación ajena...).
// Su mensaje SÍ se le muestra al modelo; cualquier otro error se oculta tras un mensaje genérico.
class ErrorConsulta extends Error {}

module.exports = { ErrorConsulta };
