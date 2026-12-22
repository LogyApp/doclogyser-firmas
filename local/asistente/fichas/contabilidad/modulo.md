---
clave: contabilidad/modulo
modulo: contabilidad
ruta: /contabilidad
tipo: modulo
titulo: Módulo de Contabilidad — visión general
revisor_area: contabilidad
fuente: src/routes/contabilidad.js, public/js/contabilidad-*.js, src/services/consignacionesService.js, src/services/transferenciasService.js, app.js
---
Contabilidad gestiona el dinero que se mueve en las operaciones (a confirmar por el revisor el nombre exacto de cada pestaña):

- **Consignaciones**: registro y seguimiento de las consignaciones de las operaciones, con su comprobante. Cada mañana se envía un reporte de consignaciones atrasadas (según Config_Parametros contabilidad / Consignaciones).
- **Transferencias**: seguimiento de los pagos por transferencia y su foto de soporte.
- **Formas de Pago**: actualización de la forma de pago de los servicios; se actualiza automáticamente cada día y se reportan los pendientes.
- **Caja Operativa / Reembolsos**: gastos de caja operativa por periodo, con soporte del gasto, y su reintegro. Los permisos de edición se configuran en Config_Parametros contabilidad / Caja Operativa.

Nota para el asistente: no informa salarios ni pagos de nómina de trabajadores.
