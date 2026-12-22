---
clave: nomina/estado-legalizacion
modulo: nomina
seccion: Retiro
ruta: /nomina?tab=retiros
tipo: estado
titulo: Estados de legalización de un retiro
revisor_area: nomina
fuente: src/routes/nomina.js (cálculo de estadoLegalizacion), src/services/configRetiro.js
---
Cada retiro tiene uno de tres estados de legalización:

- **No iniciado**: faltan documentos y aún no se ha empezado la legalización.
- **En proceso**: faltan documentos, pero la legalización ya empezó (tiene fecha de legalización).
- **Legalizado**: el retiro tiene completos sus datos y su documentación.

**Cuándo un retiro queda Legalizado**
Primero, el retiro debe tener Fecha de Retiro y Motivo de retiro. Además, debe cumplirse una de estas condiciones:
1. El motivo de retiro está configurado como "termina el proceso" sin trámite documental.
2. La fecha de ingreso y la de retiro son el mismo día.
3. Existe un "Documento de Retiro" (tipo 47) que cierra el caso manualmente.
4. Tiene los documentos requeridos, válidos (que no estén marcados con ERROR):
   - El documento de terminación que exige el motivo: Carta de Renuncia (55), Terminación de Contrato (76), Terminación de Contrato en Periodo de Prueba (77) o Terminación por finalización de la obra o labor (75). En la renuncia verbal no se exige ninguno.
   - Certificado Laboral de Retiro (57).
   - Autorización de Examen Médico de Egreso (58).
   - Si la documentación se envió sin firma del trabajador, también la Constancia de comunicación por correo electrónico (100).

Si un retiro sigue en No iniciado o En proceso, lo que falta normalmente es alguno de estos documentos o un dato del retiro.
