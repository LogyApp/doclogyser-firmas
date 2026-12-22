---
clave: nomina/activos
modulo: nomina
seccion: Activo
ruta: /nomina?tab=activos
tipo: pantalla
titulo: Nómina · Activos
revisor_area: nomina
fuente: src/views/nomina/index.html (panelActivos, renderActivos), src/services/configActivos.js
---
**Para qué sirve:** lista los trabajadores activos de las operaciones que el usuario puede ver. Desde aquí se inicia el proceso de retiro.

**Búsqueda y filtros**
- Buscador por trabajador, cédula o Id Vinculación.
- Filtros por Regional, Operación y Área (el Área se habilita después de escoger la Operación).
- Botón "Limpiar filtros".
- Ícono de descarga: reporte de Activos en Excel o CSV.

**Columnas:** Acciones, Operación, Trabajador, Área, Cargo, Fecha de Ingreso, Usuario, Fecha Actualización, Id Vinculación. Se ordena haciendo clic en el encabezado. Al hacer clic en una fila se abre la ficha de la vinculación.

**Botones de la columna Acciones** (cada uno aparece solo si el rol tiene el permiso en Config_Parametros nomina / Activos):
- **Retirar** ("Puede retirar trabajador"): abre el Formulario de Retiro.
- **Tomó Cargo** ("Puede confirmar toma de cargo"): confirma que el trabajador nuevo empezó a trabajar. Una vez confirmado se muestra "✓ Tomó cargo" a todos, como información.
- **No tomó cargo**: mismos roles que "Tomó Cargo", mientras no se haya confirmado; se usa cuando el trabajador contratado no se presentó.
- **Confirmar Estado Retirado**: en las operaciones donde Nómina genera los documentos sin marcar Retirado (por ejemplo Antioquia), el responsable confirma aquí el cambio de estado cuando todo está gestionado (roles a confirmar por el revisor).

**Área:** en la columna Área se puede cambiar el área del trabajador con la lista desplegable, si el rol lo permite.
