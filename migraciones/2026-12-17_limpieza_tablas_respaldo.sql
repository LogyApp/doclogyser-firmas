-- ============================================================================
-- Limpieza de tablas de respaldo, temporales/staging y bitácoras legadas
-- Autorizado expresamente por William el 2026-12-17 (Grupos A + B + C: 73 tablas).
--
-- RESPALDO VERIFICADO EN CLOUD STORAGE ANTES DEL BORRADO:
--   gs://logyser-auditoria-archivo/respaldos_bd/2026-12-17/
--   - esquemas/<tabla>.sql        (73 definiciones CREATE TABLE)
--   - datos/<tabla>.jsonl.gz      (73 archivos comprimidos, 754.122 filas totales)
--   - manifest.json               (conteo exacto por tabla y tamaños)
--
-- Idempotente: puede ejecutarse más de una vez sin error.
-- ============================================================================

-- Grupo A: 67 tablas de respaldo explícito
DROP TABLE IF EXISTS `Dynamic_Logysign_respaldo_2026_12_14`;
DROP TABLE IF EXISTS `Dynamic_gasto_trabajador_respaldo_20261112`;
DROP TABLE IF EXISTS `Dynamic_gastos_periodo_respaldo_20261112`;
DROP TABLE IF EXISTS `Dynamic_gastos_reintegro_respaldo_20261112`;
DROP TABLE IF EXISTS `Dynamic_gastos_respaldo_20261112`;
DROP TABLE IF EXISTS `Dynamic_hv_aspirante_respaldo_contratado_20261113`;
DROP TABLE IF EXISTS `Dynamic_hv_aspirante_respaldo_estado_20261113`;
DROP TABLE IF EXISTS `Dynamic_traslados_trabajador_respaldo_20261121`;
DROP TABLE IF EXISTS `Maestro_Usuarios_respaldo_2026_12_14`;
DROP TABLE IF EXISTS `Maestro_Usuarios_respaldo_2026_12_14_angie`;
DROP TABLE IF EXISTS `Maestro_docTrabajador_respaldo_20261118`;
DROP TABLE IF EXISTS `Maestro_docTrabajador_respaldo_enlaces_20261204`;
DROP TABLE IF EXISTS `Maestro_firma_corporativa_respaldo_2026_12_14`;
DROP TABLE IF EXISTS `Maestro_responsablegastos_respaldo_20261112`;
DROP TABLE IF EXISTS `Respaldo_ACTASI_Participacion_20261026`;
DROP TABLE IF EXISTS `Respaldo_Maestro_Confirmacion_20261130`;
DROP TABLE IF EXISTS `Respaldo_Maestro_docEmpresa_Confirmacion_20261130`;
DROP TABLE IF EXISTS `backup_asistencia_italcol_villavicencio_20261124`;
DROP TABLE IF EXISTS `backup_casosmedicos_20261127`;
DROP TABLE IF EXISTS `backup_config_parametros_sin_uso_20261126`;
DROP TABLE IF EXISTS `backup_logysign_firmados_sin_doc_20261126`;
DROP TABLE IF EXISTS `backup_logysign_sarria_20261124_doc`;
DROP TABLE IF EXISTS `backup_logysign_sarria_20261124_log`;
DROP TABLE IF EXISTS `backup_maestro_proveedor_sin_uso_20261210`;
DROP TABLE IF EXISTS `backup_maestro_transportadora_sin_uso_20261210`;
DROP TABLE IF EXISTS `backup_proveedor_texto_20261210`;
DROP TABLE IF EXISTS `backup_prueba_contado_proveedor_20261128`;
DROP TABLE IF EXISTS `backup_prueba_contado_recibo_20261128`;
DROP TABLE IF EXISTS `backup_prueba_contado_servicio_20261128`;
DROP TABLE IF EXISTS `backup_servicios_prueba_cliente_20261128`;
DROP TABLE IF EXISTS `backup_servicios_sin_recibo_20261207`;
DROP TABLE IF EXISTS `backup_transp_prov_numeros_20261210`;
DROP TABLE IF EXISTS `backup_transportadora_texto_20261210`;
DROP TABLE IF EXISTS `backup_vista_facturacion_20261207`;
DROP TABLE IF EXISTS `backup_vistas_convencion_20261214`;
DROP TABLE IF EXISTS `bk_dr_cliente_exito_20261211`;
DROP TABLE IF EXISTS `bk_dr_packing_ww_borrado_20261211`;
DROP TABLE IF EXISTS `bk_ds_area_nulos_20261211`;
DROP TABLE IF EXISTS `bk_ds_caja_cantidades_20261211`;
DROP TABLE IF EXISTS `bk_ds_caja_tarifas_20261211`;
DROP TABLE IF EXISTS `bk_ds_caribe_vacia_ltsa_20261211`;
DROP TABLE IF EXISTS `bk_ds_correcciones_20261211`;
DROP TABLE IF EXISTS `bk_ds_exito_otras2_ltsa_20261211`;
DROP TABLE IF EXISTS `bk_ds_exito_otras_ltsa_20261211`;
DROP TABLE IF EXISTS `bk_ds_fp3_vu0_20261211`;
DROP TABLE IF EXISTS `bk_ds_funza_grupoA_20261211`;
DROP TABLE IF EXISTS `bk_ds_latam_tarifas_20261211`;
DROP TABLE IF EXISTS `bk_ds_ltsa_grupoA_20261211`;
DROP TABLE IF EXISTS `bk_ds_ltsa_variantes_20261211`;
DROP TABLE IF EXISTS `bk_ds_packing_ww_borrado_20261211`;
DROP TABLE IF EXISTS `bk_ds_tonelada_20261211`;
DROP TABLE IF EXISTS `bk_ds_transp_exito_ltsa_20261211`;
DROP TABLE IF EXISTS `bk_ds_transp_exito_todo_20261211`;
DROP TABLE IF EXISTS `bk_ds_transp_ltsa_20261211`;
DROP TABLE IF EXISTS `bk_ds_transp_ltsa_texto_20261211`;
DROP TABLE IF EXISTS `bk_ds_transp_null_20261211`;
DROP TABLE IF EXISTS `bk_ds_transp_systram_20261211`;
DROP TABLE IF EXISTS `bk_ds_unidad_nulos_20261211`;
DROP TABLE IF EXISTS `bk_ds_vacios_ltsa_20261211`;
DROP TABLE IF EXISTS `bk_ds_vehiculo_tarifa_20261211`;
DROP TABLE IF EXISTS `bkp_config_area_inactivo_20261026`;
DROP TABLE IF EXISTS `bkp_duracion_20261020`;
DROP TABLE IF EXISTS `bkp_hora_final_20261020`;
DROP TABLE IF EXISTS `bkp_maestro_tarifas_20261026`;
DROP TABLE IF EXISTS `bkp_maestro_tarifas_bogota_20261202`;
DROP TABLE IF EXISTS `bkp_recibos_dchub_20261118`;
DROP TABLE IF EXISTS `bkp_servicios_Gmu6v399_20261017`;

-- Grupo B: 4 tablas temporales / staging
DROP TABLE IF EXISTS `stg_credito_2025`;
DROP TABLE IF EXISTS `stg_recaudo_2025`;
DROP TABLE IF EXISTS `tmp_actas_diana`;
DROP TABLE IF EXISTS `tmp_actas_diana_map`;

-- Grupo C: 2 bitácoras legadas
DROP TABLE IF EXISTS `Dynamic_Logueo_Servicios_Hist`;
DROP TABLE IF EXISTS `Dynamic_Logueo_Trabajadores_Hist`;
