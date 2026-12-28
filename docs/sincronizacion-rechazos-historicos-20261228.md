# Sincronización y rechazos históricos

Una renovación que WEB rechazó definitivamente por `FECHA_RENOVACION_INVALIDA` o `VIGENCIA_NO_FUTURA` se considera un antecedente histórico si existe una renovación posterior aplicada de la misma empresa, con fecha de aplicación confirmada. No se modifica ni elimina el comando rechazado, sus intentos o su error.

Ese antecedente deja de bloquear el indicador de la empresa, la conciliación, los contadores del dashboard y la salud del PANEL. En la cola se identifica como **RECHAZO HISTÓRICO**, conserva el acceso a sus detalles y no ofrece reintentar ni cancelar un rechazo ya resuelto por otra renovación.

Los errores desconocidos, de comunicación, de plan, de límites o de activación siguen vigentes. También siguen vigentes un rechazo sin éxito posterior, una orden reintentable, un éxito de otra empresa o acción y una secuencia temporal ambigua. Los errores definitivos vigentes tienen prioridad sobre otras órdenes pendientes.

El estado **SINCRONIZADO** sigue dependiendo de la conciliación con WEB. Una comparación con diferencias conserva **DESINCRONIZADO** y una consulta fallida conserva **ERROR**. Esta corrección no inventa una renovación, no marca rechazos como aplicados, no cancela órdenes y no requiere migraciones.

La regla SQL se comparte en `server/integration-status.mjs` para que SQLite de pruebas y PostgreSQL de producción apliquen el mismo criterio.

## Validación

Pruebas con datos sintéticos en memoria y sin conexiones a bases reales:

```powershell
$env:NODE_ENV='test'
node --test --test-isolation=none tests/integration-historical-status.test.mjs tests/admin-dashboard.test.mjs tests/subscription-renewal-preview.test.mjs tests/subscription-grace.test.mjs tests/commercial-queue-compatibility.test.mjs tests/router.test.mjs tests/roles-security.test.mjs
```

Resultado: 170 pruebas aprobadas, cero fallos. Incluye la conservación del rechazo y sus intentos, la vigencia sin cambios, errores adicionales sin resolver, errores de consulta y diferencias con WEB, permisos y recursos de la interfaz.

Publicar con respaldo de código, avance directo del commit, reinicio exclusivo del PANEL y verificación de la empresa ficticia con RUC 10460023030 mediante consultas de solo lectura. Conservar GitHub y producción en el mismo commit.
