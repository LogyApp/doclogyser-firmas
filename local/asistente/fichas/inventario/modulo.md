---
clave: inventario/modulo
modulo: inventario
ruta: /inventario
tipo: modulo
titulo: Módulo de Inventario — visión general
revisor_area: inventario
fuente: src/views/inventario/index.html, migraciones/2026-10-25_maestro_menu.sql, migraciones/2026-10-27_inventario_*.sql, app.js
---
Inventario controla las existencias, movimientos y entregas de artículos (dotación, EPP, equipos e insumos). Pestañas (cada una visible según el rol; los niveles de acceso 4, 5 y 6 limitan además a ciertas categorías de artículos):

- **Inventario · Consulta** (/inventario?tab=inventario): existencias valorizadas por regional y operación, confirmación de toma de cargo, reportes e historial.
- **Pendiente por recibir** (/inventario?tab=pendienterecibir): transferencias en tránsito que la operación destino debe confirmar al recibirlas.
- **Kardex** (/inventario?tab=kardex): trazabilidad de entradas, salidas y transferencias por regional y operación.
- **Artículos** (/inventario?tab=articulos): catálogo maestro de artículos, costos e imágenes.
- **Solicitudes** (/inventario?tab=solicitudes): solicitudes de equipos, insumos y recursos de las operaciones y su aprobación. En dos pasos: información de la solicitud y artículos solicitados. A los nuevos ingresos se les crea automáticamente una solicitud inicial de Dotación y EPP en borrador.
- **Actas de Entrega** (/inventario?tab=actas): generación, gestión y firma de actas de entrega a colaboradores activos y retirados. Si el trabajador no firma en 48 horas, el acta se genera automáticamente.
- **Dotación de Ley** (/inventario?tab=dotacionley): trabajadores a los que les corresponde la dotación de ley del periodo, sus tallas y datos de contacto, y el envío al Kardex.
- **Dashboard**: métricas y distribución de existencias.
- **Parámetros** y **Tickets**: reglas del módulo y novedades reportadas.

**Recordatorio de inventario:** el día de inicio de la ventana de confirmación de inventario, el sistema envía un recordatorio (según Config_Parametros inventario / Inventario).
