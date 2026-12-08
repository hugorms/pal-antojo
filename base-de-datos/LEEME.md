# Base de datos (Supabase)

Todo lo de Supabase está en esta carpeta, en el orden en que se corre.
Cada archivo se pega en **Supabase › SQL Editor › Run**. Se puede volver a correr sin dañar nada.

| # | Archivo | Para qué | Estado |
|---|---------|----------|--------|
| 1 | `1-panel-menu.sql` | Panel del menú (`/admin/`), quién es administrador y quién es personal | Ya corrido |
| 2 | `2-caja.sql` | Tabla de la caja (pedidos, cierres, inventario) y fotos de facturas | Ya corrido |
| 3 | `3-seguridad.sql` | Blindaje: solo entra el equipo con su usuario, nadie borra | Ya corrido |
| 4 | `4-delivery.sql` | Delivery: repartidores, entregas, regla del más cerca y registro | Base (si lo re-ejecutas, vuelve a correr `7` y `8` después) |
| 5 | `5-delivery-avisos.sql` | Avisos al repartidor con la app cerrada (requiere la Edge Function de abajo) | Configurado en `privado/` |
| 6 | `6-delivery-turnos.sql` | Límite y recordatorios automáticos de turnos de delivery | Activo |
| 7 | `7-delivery-retiros.sql` | Billetera Pago Móvil, solicitudes de retiro y actualización de `dlv_liquidar` | Activo |
| 8 | `8-delivery-saldos.sql` | Cálculo de saldos pendientes por pagar en `dlv_tablero` | Activo |
| 9 | `9-roles.sql` | Roles (`caja`, `encargado`, `admin`), permisos de `Pantallas TV` para encargado y gestión de usuarios | Ya corrido |
| 10 | `10-claves.sql` | Crear clave personal en el primer ingreso y recordatorio cada 3 meses (90 días) | Ya corrido |
| 11 | `11-blindaje-final.sql` | Restringir retiros de delivery (`dlv_retiros_caja`) a Admin y bucket `facturas` a Encargado/Admin | Pendiente de correr |

`funciones/avisar-repartidor/index.ts` es la Edge Function de los avisos (Supabase › Edge Functions).

## Configuracion privada (solo local)

`privado/` conserva `delivery-guia.md` con las llaves y `5-delivery-avisos-LISTO.sql` con el secreto configurado. Esta subcarpeta esta excluida de Git mediante `.gitignore`. Toda `base-de-datos/` queda fuera del despliegue mediante `.vercelignore`. No compartir ni subir manualmente los archivos privados.

Para el paso 5, usar la plantilla `5-delivery-avisos.sql` o la copia configurada en `privado/`, no ambas.

La funcion unica esta en `funciones/avisar-repartidor/index.ts`. Conserva la lectura del secreto desde el entorno o `dlv_privado`, y los detalles de error del servicio de avisos.

Esta es la unica carpeta de base de datos del proyecto. Los SQL 1 a 4 se conservaron sin cambios. Se retiro el SQL obsoleto `supabase-listo.sql`. Los estados de la tabla son anotaciones anteriores; esta reorganizacion no ejecuta SQL ni verifica el estado remoto.

## Registro de repartidores (desde la app)
Para que los repartidores se creen la cuenta solos, en Supabase › Authentication › Sign In / Providers › Email:
- **Allow new users to sign up**: ENCENDIDO
- **Confirm email**: APAGADO (el correo de confirmación de Supabase gratis no le llega a gente de afuera)

Es seguro: una cuenta nueva no ve nada hasta que el dueño la aprueba en Delivery, y nadie puede registrarse con un correo del dueño o del personal.
Por eso, al dar de alta personal: **primero** crea su usuario en Add user y **después** ponlo en la lista.
