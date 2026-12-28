// A later successful renewal resolves a known, definitive date rejection only.
// Keep the original command, attempts and error untouched for audit/history.
export function historicalRenewalRejectionSql(alias='q'){
 if(!/^[a-z][a-z0-9_]*$/i.test(alias))throw Error('Invalid SQL alias');
 return `(${alias}.estado='ERROR' AND ${alias}.retryable=0
 AND ${alias}.origen='SUSCRIPCIONES' AND ${alias}.tipo_accion='RENOVAR'
 AND coalesce(${alias}.ultimo_error,'') IN('FECHA_RENOVACION_INVALIDA','VIGENCIA_NO_FUTURA')
 AND EXISTS(SELECT 1 FROM integration_queue resolved
 WHERE resolved.empresa_id=${alias}.empresa_id AND resolved.origen=${alias}.origen
 AND resolved.tipo_accion=${alias}.tipo_accion AND resolved.estado='APLICADO'
 AND resolved.applied_at IS NOT NULL
 AND julianday(resolved.created_at)>julianday(${alias}.created_at)
 AND julianday(resolved.applied_at)>=julianday(resolved.created_at)))`;
}
export const unresolvedIntegrationCommandSql=(alias='q')=>`(${alias}.estado NOT IN('APLICADO','CANCELADO') AND NOT ${historicalRenewalRejectionSql(alias)})`;
