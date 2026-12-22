# Asistente IA: cómo pasarlo a la base de datos real

El código del asistente no cambia nada de la plataforma mientras el servicio no tenga
`ASISTENTE_IA_HABILITADO=true`. Sin esa variable, la ruta `/asistente` no existe, el botón no
aparece y no corre ninguna tarea nueva.

Pasos, en orden. Cada uno se puede verificar antes de seguir.

## 1. Migración (tablas y configuración)

Archivo: `migraciones/2026-12-15_asistente_ia.sql`.

- Crea solo tablas nuevas `IA_*` y filas nuevas de `Config_Parametros` con `Modulo = 'asistente'`.
- No toca usuarios, roles, `Maestro_Menu` ni ninguna fila existente.
- Se puede ejecutar más de una vez.
- Queda configurado así: solo los roles Lider, Lider 1, Lider 2 y Lider 3; entrada directa
  sin correo; consultas de datos encendidas; salud apagada.

## 2. Usuarios de MySQL del asistente (los crea un administrador de Cloud SQL)

Con un usuario administrador. Cambie `CLAVE_LECTURA` y `CLAVE_REGISTRO` por contraseñas
largas y aleatorias, y no las guarde en el repositorio. Si un `GRANT` falla porque una
columna no existe, avise antes de cambiar nada: significa que el nombre real es distinto.

```sql
CREATE USER 'ia_lectura'@'%'  IDENTIFIED BY 'CLAVE_LECTURA';
CREATE USER 'ia_registro'@'%' IDENTIFIED BY 'CLAVE_REGISTRO';

-- ia_lectura: SOLO SELECT, y por columna en las tablas con datos sensibles
-- (sin salarios, auxilio de transporte, diagnósticos, soportes, cliente ni NIT).
GRANT SELECT (ID, Nombre, Rol, Regional, Dispositivo, `Operación`, Email) ON Maestro_Usuarios TO 'ia_lectura'@'%';
GRANT SELECT ON Maestro_Operaciones TO 'ia_lectura'@'%';
GRANT SELECT ON Maestro_Menu        TO 'ia_lectura'@'%';
GRANT SELECT ON Config_Parametros   TO 'ia_lectura'@'%';
GRANT SELECT ON Config_Area         TO 'ia_lectura'@'%';
GRANT SELECT ON Config_Asistencia   TO 'ia_lectura'@'%';
GRANT SELECT ON IA_Fichas           TO 'ia_lectura'@'%';
GRANT SELECT (`Id Vinculación`, `Identificación`, Regional, `Operación`, Trabajador, Cargo, Area,
              `Fecha de Ingreso`, `Fecha de Retiro`, `Motivo del Retiro`, Estado)
  ON `Maestro_Vinculación` TO 'ia_lectura'@'%';
GRANT SELECT (IdAsistencia, Origen, `Operación`, `Cédula`, Nombre, Trabajador, `Día`,
              Novedad, `Hora Llegada`, `Hora Salida`, Area, Quincena, Estado, `Fecha Registro`)
  ON Dynamic_Asistencia TO 'ia_lectura'@'%';
GRANT SELECT (IdRecibo, `Operación`) ON Dynamic_Recibos TO 'ia_lectura'@'%';
GRANT SELECT (IdServicio, IdRecibo, `Hora Inicio`, Cantidad, `Valor Unitario`, `Forma De Pago`)
  ON Dynamic_Servicios TO 'ia_lectura'@'%';

-- ia_registro: escribe SOLO en las tablas del asistente. Borra solo para la retención automática.
GRANT SELECT, INSERT, UPDATE ON IA_Fichas         TO 'ia_registro'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON IA_Enlaces        TO 'ia_registro'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON IA_Sesiones       TO 'ia_registro'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON IA_Conversaciones TO 'ia_registro'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON IA_Mensajes       TO 'ia_registro'@'%';
GRANT SELECT, INSERT, DELETE ON IA_Bitacora TO 'ia_registro'@'%';
GRANT SELECT, INSERT ON IA_Alertas          TO 'ia_registro'@'%';
```

El usuario `ia_salud` (diagnósticos) **no se crea** hasta que Jurídica apruebe la fase 5.

## 3. Variables del servicio (Cloud Run)

Guardar las claves en Secret Manager, no en el código:

| Variable | Valor |
|---|---|
| `ASISTENTE_IA_HABILITADO` | `true` |
| `GEMINI_API_KEY` | llave **nueva**, de un proyecto con facturación activada |
| `IA_LECTURA_USER` / `IA_LECTURA_PASSWORD` | `ia_lectura` / su clave |
| `IA_REGISTRO_USER` / `IA_REGISTRO_PASSWORD` | `ia_registro` / su clave |
| `IA_SESION_SECRET` | texto aleatorio largo (firma de seudónimos) |

## 4. Fichas de conocimiento

Cargarlas en `IA_Fichas` y aprobarlas desde `/asistente/admin` con un usuario Sistema o un
revisor de cada área. El cargador `local/asistente/cargar-fichas.js` hoy solo corre contra la
base local, a propósito: hay que habilitarlo para producción cuando se decida este paso.

## Antes de encenderlo

- Cambiar la llave de Gemini: la actual quedó expuesta en un chat y está en nivel gratuito
  (Google puede usar los datos y solo permite 20 preguntas al día).
- Confirmar los precios del modelo en `Config_Parametros`.
- Recordar: con "Verificación por correo" = NO, quien escriba el usuario de un líder en la
  dirección usa el asistente como ese líder (la misma debilidad que ya tiene `?usuario=` en
  la plataforma). Para exigir el correo, poner esa fila en SI.
