---
clave: general/plataforma
modulo: general
tipo: modulo
titulo: Cómo está organizada la plataforma Logyser
revisor_area: sistema
fuente: app.js, public/js/app-launcher-profile.js, src/services/maestroMenu.js
---
La plataforma Logyser reúne en un solo lugar la gestión del ciclo de vida del trabajador y de la operación: Nómina, SST, TalentHub (selección y vinculación), Facturación, Contabilidad e Inventario, además de Cloud Docs (documentos) y Configuración.

**Navegación**
- Cada módulo tiene un menú lateral con sus pestañas. Solo aparecen las pestañas que el rol del usuario tiene habilitadas.
- El menú del lanzador (parte superior) permite saltar a otros módulos y pestañas permitidos para el rol y abrir el perfil del usuario.
- Cada persona entra con su enlace personal; el sistema reconoce su usuario y le muestra lo que su rol tiene permitido.

**Quién ve qué**
- Los permisos por pestaña se configuran en la tabla Maestro_Menu (módulo, sección, roles y nivel de acceso).
- Nivel de acceso: 1 = ve todas las operaciones; 2 = ve las operaciones de su regional; 3 = ve solo sus operaciones asignadas. En Inventario existen además los niveles 4, 5 y 6, iguales a 1, 2 y 3 pero limitados a ciertas categorías.
- Las reglas de negocio (quién puede hacer cada acción, destinatarios de correos, límites, interruptores) están en Config_Parametros y las cambia el área responsable o Sistema.

**Si un usuario no ve una pestaña o un botón**
Lo más probable es que su rol no la tenga habilitada en Maestro_Menu, o que la acción dependa de un permiso en Config_Parametros. Debe solicitarlo al rol Sistema o al responsable del módulo.

**Tickets**
Varios módulos tienen el botón "+ Ticket" para reportar novedades o solicitudes de soporte sobre ese módulo.
