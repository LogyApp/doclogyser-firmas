---
clave: nomina/proceso-retiro
modulo: nomina
seccion: Retiro
ruta: /nomina?tab=activos
tipo: proceso
titulo: Proceso de retiro de un trabajador
revisor_area: nomina
fuente: src/views/nomina/index.html, src/views/formretiro/form.html, src/views/gestionarretiro/index.html, src/services/configRetiro.js, src/services/token.js, app.js (tareas programadas)
---
**1. Registrar el retiro**
En Nómina › Activos, botón **Retirar** del trabajador (solo roles con "Puede retirar trabajador"). Se abre el Formulario de Retiro con los datos del trabajador (identificación, cargo, fecha de ingreso). Se diligencia:
- Estado del trabajador (Activo o Retirado).
- Fecha de retiro.
- Motivo del retiro. Los motivos y qué documentos exige cada uno se configuran en la tabla Config_condicion_retiros.
- Tipo de renuncia, cuando el motivo es renuncia.
Luego se pulsa **Registrar retiro**.

**2. Gestionar el retiro y generar los documentos**
En la gestión del retiro se escoge la ciudad para los documentos y, si aplica, el tipo de renuncia, y se generan los documentos del retiro. Según el motivo pueden incluir: aceptación de renuncia, certificado laboral de retiro, autorización de examen médico de egreso, autorización de cesantías, paz y salvo y evaluación de retiro.
Opciones disponibles en la gestión:
- **Editar Fecha de Retiro** y **Guardar y regenerar**: corrige la fecha y regenera los documentos con el mismo enlace.
- **Regenerar documentos**.
- **¿Gestionar el Paz y Salvo ahora?**: en el Paz y Salvo se marca "Devuelto" en cada artículo entregado, o se explica en Observaciones lo que el trabajador debía devolver y no devolvió.
- Datos de contacto del trabajador (celular de WhatsApp y correo).
- **Copiar enlace** de firma, **Cargar documento firmado manualmente** y **Cargar documento actualizado**.

**3. Firma del trabajador**
Los documentos se envían al correo del trabajador con enlaces de firma. Al enviarse, queda una constancia de comunicación en sus documentos.
- Los enlaces de aceptación de renuncia, certificado, examen de egreso y cesantías vencen a las 48 horas; los de paz y salvo y evaluación de retiro, a las 120 horas.
- Si el enlace vence sin la firma del trabajador, el sistema genera automáticamente el documento sin su firma.
- Si el trabajador no tiene un correo válido, se generan los enlaces de firma y se avisa a Nómina para gestionarlos por otro medio.

**4. Retiros confirmados por Jurídica**
Cuando Jurídica confirma un retiro con fecha futura, el trabajador pasa a Retirado automáticamente el día de la fecha de retiro, y se envía la notificación correspondiente.

**5. Legalización**
El retiro queda Legalizado cuando tiene los documentos requeridos (ver "Estados de legalización de un retiro").
