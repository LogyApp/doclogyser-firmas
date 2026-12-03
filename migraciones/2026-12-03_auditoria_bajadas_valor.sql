-- Alerta de "bajadas de valor" sobre la Auditoría de cambios (reemplaza la vista vieja Auditoria_Servicios).
--
-- La alerta se consulta en /auditoria con la casilla "Solo bajadas de valor" (src/services/auditoria.js).
-- Se puede ejecutar más de una vez.

-- ── 1. Formas de pago que no cuentan como bajada (antes estaban fijas en la vista: 3 y 7) ─────────────
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'configuracion', 'Auditoria', 'Bajadas de valor: formas de pago excluidas', 'Forma de pago', '3, 7',
       'IDs de Config_Forma_Pago que no cuentan como bajada de valor en la Auditoría de cambios (3 = crédito, 7 = anulado crédito). Vacío: cuentan todas.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros WHERE Modulo = 'configuracion' AND Seccion = 'Auditoria'
    AND Concepto = 'Bajadas de valor: formas de pago excluidas'
);

-- La vista Auditoria_Servicios (para el Excel con Power Query) se creó el 2026-12-03 y se borró el mismo día
-- por decisión de William: basta con la casilla "Solo bajadas de valor" de /auditoria.
DROP VIEW IF EXISTS Auditoria_Servicios;
