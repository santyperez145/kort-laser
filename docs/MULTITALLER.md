# Varios talleres en una misma base: qué está hecho y qué falta

KORT hoy atiende a UN taller. El objetivo comercial es que la misma
instalación (o un servidor en la nube) atienda a varios sin que uno vea los
datos del otro. Este documento dice qué se preparó ya y qué falta, para que
el paso siguiente no sea una migración destructiva.

## Hecho (esquema v6)

- Tabla `talleres` con un solo registro: `principal`.
- `taller_id TEXT NOT NULL DEFAULT 'principal'` en `clientes`,
  `presupuestos`, `ordenes`, `piezas`, `precios_material`,
  `telemetria_maquina`, `bitacora` y `usuarios`. Se agregó con
  `ALTER TABLE ... ADD COLUMN`: las filas existentes quedan en `principal`
  **sin reescribir nada** y una base vieja se actualiza sola al arrancar.
- Usuarios con rol (`dueno`, `oficina`, `operario`) y sesiones propias
  (`src/server/usuarios.js`). Cada usuario pertenece a un taller.
- La bitácora guarda `usuario_id` cuando hay sesión: se distingue lo que hizo
  una persona identificada de lo que firmó una tablet con un nombre tipeado.

Todavía **ninguna consulta filtra por `taller_id`**: con un solo taller, el
filtro sería siempre verdadero, y agregarlo a medias es peor que no tenerlo
(daría una falsa sensación de aislamiento).

## Falta, en este orden

1. **Documentos de configuración por taller.** `ajustes` tiene `clave` como
   clave primaria (`config`, `materiales`, `maquinas`, `retazos`, `tandas`,
   `seguridad`). Pasar a `(taller_id, clave)` exige recrear la tabla
   (SQLite no cambia una PK con ALTER): copiar a `ajustes_v2`, renombrar.
   Lo mismo `contadores` (la numeración de presupuestos y OT es por taller).
2. **Filtro en cada lectura y escritura** de `db.js`, con el taller de la
   sesión (`req.usuario.taller_id`). Un test que cree dos talleres y verifique
   que ninguna ruta de la API devuelve datos del otro, recorriendo TODAS las
   rutas (igual que el test que recorre los adaptadores de máquina).
3. **Búsqueda FTS** (`busqueda`) y **archivos** (`salidas/`): una carpeta por
   taller y la columna en la tabla virtual.
4. **Nombre de usuario**: hoy es único en toda la base (`ux_usuarios_usuario`),
   lo que permite entrar sin elegir taller. Con varios talleres hay que
   decidir si se entra por subdominio (`taller.kort.app`) o eligiendo el
   taller; recién ahí el índice pasa a `(taller_id, usuario)`.
5. **Acceso sin usuario**: "esta PC" y la clave del taller tienen sentido en
   una instalación local de un taller. En un servidor compartido no existen:
   todo entra con usuario (como ya pasa con `VERCEL=1`).
6. **Respaldo por taller**: `exportarTodo()` y `importarTodo()` exportan y
   borran la base entera. Con varios talleres, restaurar el respaldo de uno
   borraría a los demás: tiene que filtrar por taller antes de habilitarlo.

## Decisiones que no se tocan

- **El respaldo no lleva usuarios ni sesiones.** Restaurar un JSON no puede
  cambiar quién entra ni dejar a nadie afuera, y un respaldo que circula por
  WhatsApp no tiene que llevar hashes de contraseñas.
- **El permiso lo decide el servidor** por método y ruta; la interfaz sólo
  esconde lo que se va a negar. Una ruta nueva queda cerrada para el operario
  hasta que alguien la agregue a su lista.
