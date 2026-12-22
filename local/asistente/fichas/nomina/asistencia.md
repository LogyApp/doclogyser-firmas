---
clave: nomina/asistencia
modulo: nomina
seccion: Asistencia
ruta: /nomina?tab=asistenciaynovedades
tipo: pantalla
titulo: Nómina · Asistencia y Novedades
revisor_area: nomina
fuente: src/views/nomina/index.html (panelAsistencia, modal de registro), src/services/asistenciaService.js, src/routes/nomina.js (/api/asistencia/*)
---
**Para qué sirve:** registro diario de la asistencia de los colaboradores por operación y reporte de novedades por fechas (incapacidades, vacaciones, permisos, faltas, etc.). Cada usuario ve solo las operaciones que le permite su rol (los líderes, solo sus operaciones).

**Subpestañas**
- **Registros:** listado de asistencias y novedades con filtros por año, quincena, día, regional, operación, área y novedad, y buscador por nombre o cédula.
- **Control de quincena:** tablero por operación y día con la plantilla de la quincena, los pendientes, los duplicados y los conflictos.
- **Solicitudes Administrativos:** solo aparece para algunos roles; maneja los tickets para registrar asistencia de personal con cargo administrativo.

**Registrar la asistencia diaria (varios colaboradores a la vez)**
1. Abra el registro y escoja **Asistencia diaria**.
2. Escoja la **Operación** y luego el **Área**: solo así se cargan los colaboradores activos.
3. Escoja el **Día de asistencia**, la **Hora de entrada** y la **Hora de salida**. La pantalla calcula las horas laboradas.
4. Si el colaborador viene de otra operación, marque **"¿Es apoyo de otra operación?"** y diga de cuál viene.
5. Marque los colaboradores (puede usar **Seleccionar todos** o el buscador) y, si quiere, escriba observaciones.
6. Pulse **Guardar Asistencia Diaria**.

**Reportar una novedad**
1. Abra el registro y escoja **Novedad**.
2. Escoja la **Operación**, el **Área** y el **Tipo de novedad** (primero el tipo, porque define si es por rango de fechas o de un solo día).
3. Si la novedad es por rango, escoja **un solo** colaborador; si es de un día, puede escoger varios.
4. Escoja la **Fecha inicio** y la **Fecha fin**; la pantalla muestra cuántos días son.
5. Adjunte el soporte cuando la novedad lo pide. Las incapacidades piden además el tipo, el diagnóstico (CIE-10) y el archivo de la incapacidad (y a veces la historia clínica).
6. Pulse **Guardar Novedad**.

**Mensajes frecuentes**
- *"Faltan datos obligatorios para registrar la asistencia (operación, día o trabajadores)"*: falta escoger alguno de esos datos.
- *"El período hasta el … se encuentra bloqueado por Nómina"*: Nómina cerró esa quincena para la operación; ya no se puede registrar ni cambiar en esas fechas. Hable con Nómina si necesita un ajuste.
- *"No tiene permisos para iniciar novedades en fechas futuras"*: su rol no puede reportar novedades que empiezan después de hoy.
- *"No está permitido registrar asistencia manual para personal con cargo administrativo sin un ticket En Proceso en Solicitudes Administrativos"*: para el personal administrativo se necesita un ticket aprobado.
- *"La fecha final debe ser igual o posterior a la fecha inicial"*: revise las fechas de la novedad.

**Qué puede consultar el asistente (si las consultas de datos están activas):** el resumen de asistencia de un día, quién no tiene registro en un día y las novedades de un rango de fechas, siempre de sus operaciones. Las incapacidades aparecen como "novedad reservada": el asistente no da detalles de salud. El asistente **no registra ni modifica** asistencias: eso se hace en esta pantalla.
