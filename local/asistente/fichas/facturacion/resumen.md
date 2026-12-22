---
clave: facturacion/resumen
modulo: facturacion
seccion: Resumen
ruta: /facturacion?tab=resumen
tipo: pantalla
titulo: Facturación · Resumen
revisor_area: facturacion
fuente: src/routes/facturacion.js (GET /api/resumen, GET /api/resumen/reportes), migraciones/2026-11-19_facturacion_menu_resumen.sql, migraciones/2026-11-30_maestro_menu_facturacion_reportes.sql
---
**Para qué sirve:** muestra el valor de los servicios por **operación y día**, separado por forma de pago: **efectivo, transferencia y crédito**, en subtotal y en total. Cada usuario ve solo sus operaciones (los líderes, las suyas).

**Filtros:** año, quincena y regional. En algunas operaciones configuradas se puede separar además por área o por bodega.

**Subtotal y total**
- **Subtotal:** cantidad × valor unitario de cada servicio.
- **Total:** subtotal + IVA − retenciones (retención en la fuente, ReteIVA y ReteICA, según el cliente y la operación). Por eso el total puede ser menor o mayor que el subtotal.

**Reportes Looker:** la subpestaña **Reportes** abre los tableros de Looker Studio de sus operaciones asignadas.

**Qué puede consultar el asistente (si las consultas de datos están activas):** el número de servicios y el **subtotal** por operación y forma de pago en un rango de fechas de hasta 62 días. Para el **total exacto con impuestos**, el asistente remite a esta pantalla. El asistente no crea ni modifica servicios ni recibos.
