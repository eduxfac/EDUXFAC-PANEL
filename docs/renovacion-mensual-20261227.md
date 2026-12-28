# Renovación mensual con fecha automática

El formulario de renovación toma la fecha de Perú desde el servidor, permite elegir 1, 2, 3, 6 o 12 meses y muestra el nuevo vencimiento antes de confirmar. Si se cambia el número de meses, se vuelve a solicitar la confirmación.

Los ciclos siguen siendo por mes calendario. Una renovación anticipada agrega los meses al vencimiento actual; una renovación vencida comienza en la fecha autorizada de hoy. La vista previa replica el calendario de WEB, incluidos los ajustes al último día válido de febrero y la precisión de la hora cuando el vencimiento ocurrió hoy. WEB confirma las fechas definitivas al ejecutar la orden.

Se mantienen los avisos desde tres días antes, los tres días de gracia y el bloqueo posterior. Registrar un pago continúa siendo independiente de renovar. No se ejecuta ninguna renovación automáticamente.

`GET /api/web/suscripciones/:empresa/previsualizar?meses=1` usa la sesión y los permisos de lectura existentes. Consulta la suscripción local sin escribir ni enviar órdenes a WEB. No admite una fecha proporcionada por el cliente.

Los rechazos conocidos muestran su causa con mensajes controlados; no se exponen mensajes internos arbitrarios. Un rechazo definitivo permite preparar una orden nueva. Una respuesta incierta conserva el UUID y el contenido original para evitar renovar dos veces.

No requiere migraciones, cambios de configuración ni dependencias nuevas. Archivos de ejecución: `public/web-subscriptions.js`, `server/web-subscriptions.mjs` y `server/subscription-preview.mjs`.

## Validación local

Ejecutar con Node 24 desde la raíz del PANEL:

```powershell
node --test --test-isolation=none tests/subscription-renewal-preview.test.mjs tests/subscription-grace.test.mjs tests/commercial-queue-compatibility.test.mjs tests/router.test.mjs tests/roles-security.test.mjs
```

Las pruebas usan datos sintéticos en memoria. Cubren meses calendario, años bisiestos, renovación anticipada/vencida, zona de Perú, lectura sin escrituras, mensajes de error, conservación de órdenes inciertas, rechazo sin alterar vigencia, repetición sin duplicar, pagos independientes, permisos, CSP y el formulario.

## Publicación

Respaldar el código actual y verificar el commit de origen antes de integrar. Reiniciar únicamente `eduxfac-panel-git.service` y comprobar el recurso público, el servicio y la protección de la API. No renovar empresas ni registrar pagos para probar producción. Si falla una comprobación, restablecer el commit anterior y reiniciar el PANEL. Conservar el respaldo y las evidencias.
