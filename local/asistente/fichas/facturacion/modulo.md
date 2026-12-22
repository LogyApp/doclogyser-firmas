---
clave: facturacion/modulo
modulo: facturacion
ruta: /facturacion
tipo: modulo
titulo: Módulo de Facturación — visión general
revisor_area: facturacion
fuente: src/views/facturacion/index.html, migraciones/2026-10-25_maestro_menu.sql, migraciones/2026-10-27_facturacion_menu_clientes.sql, migraciones/2026-11-19_facturacion_menu_resumen.sql, migraciones/2026-11-30_maestro_menu_facturacion_reportes.sql, app.js
---
Facturación registra los servicios prestados en las operaciones y sus recibos. Pestañas (cada una visible según el rol y con el alcance de su acceso):

- **Servicios** (/facturacion?tab=servicios): historial operativo de servicios prestados, liquidación de tarifas e impuestos; registro y carga masiva de servicios.
- **Recibos** (/facturacion?tab=recibos): recibos de caja consolidados, desglose de impuestos y validación operativa. Los recibos sin servicios creados antes del día se borran automáticamente cada noche (según Config_Parametros facturacion / Recibos).
- **Clientes** (/facturacion?tab=clientes&subtab=clientes): directorio de clientes de contado, datos de facturación electrónica, ubicación y retenciones.
- **Clientes Crédito** (/facturacion?tab=clientescredito): clientes con crédito y su estado.
- **Transportadoras**, **Proveedores** y **Placas**: catálogos maestros. El maestro de placas se depura cada noche.
- **Bloqueo de Datos** (/facturacion?tab=bloqueo): control quincenal de bloqueo de servicios por periodo.
- **Ajustes Servicios**: campos, nombres, datos habilitados y valores por defecto de los formularios de Recibo y Servicio según la Operación.
- **Impuestos**: porcentajes y bases con que se calculan el IVA y las retenciones.
- **Resumen** y **Reportes Looker**: indicadores y reportes de Looker Studio de las operaciones, según el alcance del rol.
- **Tickets** (/facturacion?tab=tickets): solicitudes y novedades sobre el módulo de Servicios.

**Vistas públicas:** existen enlaces públicos de un recibo o de un servicio, que el cliente o el conductor pueden abrir; en la vista de un servicio se puede capturar su firma de recibido.
