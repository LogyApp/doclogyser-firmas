-- Contabilidad › Informe de averías (fase 2): trabajadores implicados y descuentos Específicos.
-- 1) Dynamic_descuentonomina: de qué avería viene la Específica y a qué Anticipada hace referencia.
-- 2) Plantilla 'descuento_especifico_anticipada': Específica que cita la autorización Anticipada firmada
--    al contratar (copia de 'descuento_especifico' con otra redacción). La usa src/routes/descuentonomina.js
--    cuando la autorización tiene id_descuento_anticipada.
-- Se puede ejecutar más de una vez.

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Dynamic_descuentonomina' AND COLUMN_NAME = 'id_averia');
SET @sql := IF(@existe = 0,
  'ALTER TABLE Dynamic_descuentonomina ADD COLUMN id_averia CHAR(36) NULL COMMENT ''Dynamic_Averias.id_averia de la que sale esta Específica'', ADD KEY ix_descuento_averia (id_averia)',
  'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Dynamic_descuentonomina' AND COLUMN_NAME = 'id_descuento_anticipada');
SET @sql := IF(@existe = 0,
  'ALTER TABLE Dynamic_descuentonomina ADD COLUMN id_descuento_anticipada CHAR(36) NULL COMMENT ''Autorización Anticipada firmada que cita esta Específica''',
  'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

INSERT INTO Maestro_Plantillas (nombre_proceso, id_config_doc, observaciones, codigo_formato, version_formato, fecha_version,
                                tabla_datos, id_campo_fk, bucket_carpeta, requiere_firma_trabajador, activo, version, contenido_html)
SELECT 'descuento_especifico_anticipada', p.id_config_doc, 'Descuento específico con autorización anticipada (informe de averías)',
       p.codigo_formato, '1', '2026-12-18', p.tabla_datos, p.id_campo_fk, p.bucket_carpeta, p.requiere_firma_trabajador, 1, 1,
       REPLACE(REPLACE(p.contenido_html,
         '<div class="doc-subdetail">Descuento específico por cuotas</div>',
         '<div class="doc-subdetail">Descuento específico con autorización anticipada</div>'),
         'autorizo expresa e irrevocablemente para que, de mi salario, bonificaciones, prestaciones sociales, o de cualquier suma de dinero que se vaya generando a mi favor, me sean descontados en <strong>{{cuotas}}</strong> cuotas, por valor de <strong>{{valor}}</strong> para el pago de <strong>{{motivo}}</strong>, aun en el evento de encontrarme disfrutando de vacaciones o licencias.',
         'reconozco que el <strong>{{fecha_anticipada}}</strong> firmé la autorización anticipada de descuento por nómina como garantía ante daños o pérdidas de bienes. Con ocasión del evento registrado en el informe de averías No. <strong>{{radicado}}</strong>, y en aplicación de dicha autorización, acepto que de mi salario, bonificaciones, prestaciones sociales, o de cualquier suma de dinero que se vaya generando a mi favor, se me descuente la suma de <strong>{{valor}}</strong> en <strong>{{cuotas}}</strong> cuota(s), por concepto de <strong>{{motivo}}</strong>, aun en el evento de encontrarme disfrutando de vacaciones o licencias.')
  FROM Maestro_Plantillas p
 WHERE p.nombre_proceso = 'descuento_especifico' AND p.activo = 1
   AND NOT EXISTS (SELECT 1 FROM (SELECT id_plantilla FROM Maestro_Plantillas WHERE nombre_proceso = 'descuento_especifico_anticipada') ya)
 ORDER BY p.version DESC
 LIMIT 1;

-- Verificación
SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Dynamic_descuentonomina' AND COLUMN_NAME IN ('id_averia', 'id_descuento_anticipada');
SELECT id_plantilla, nombre_proceso, (contenido_html LIKE '%{{fecha_anticipada}}%') AS texto_ok FROM Maestro_Plantillas WHERE nombre_proceso = 'descuento_especifico_anticipada';
