import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {applyLicensingMigrations} from '../server/licensing-service.mjs';
import {applyWebOnboardingMigrations} from '../server/web-onboarding-service.mjs';
import {applyWebStateMigrations} from '../server/web-company-states.mjs';
import {applyWebPlanMigrations} from '../server/web-plans.mjs';
import {applyWebSubscriptionMigrations} from '../server/web-subscriptions.mjs';
import {applyIntegrationMigrations} from '../server/integration-queue.mjs';
import {createAdminReadService,applyAdminDashboardMigrations} from '../server/admin-read-service.mjs';
import {createIntegrationOperations} from '../server/integration-operations.mjs';
import {createPanelRuntime} from '../server/panel-runtime.mjs';
import {historicalRenewalRejectionSql} from '../server/integration-status.mjs';
import {postgresSQL} from '../server/postgres-dialect.mjs';
import vm from 'node:vm';

const at=Date.parse('2026-12-28T15:00:00Z');
function fixture(){
 const db=new DatabaseSync(':memory:');db.exec(readFileSync(new URL('../database/schema.sql',import.meta.url),'utf8'));
 applyLicensingMigrations(db,fileURLToPath(new URL('../database/migrations/',import.meta.url)));
 applyWebOnboardingMigrations(db);applyWebStateMigrations(db);applyWebPlanMigrations(db);applyWebSubscriptionMigrations(db);applyIntegrationMigrations(db);applyAdminDashboardMigrations(db);
 const insert=(table,row)=>{const keys=Object.keys(row);return db.prepare('INSERT INTO '+table+'('+keys.join(',')+') VALUES('+keys.map(()=>'?').join(',')+')').run(...Object.values(row));};
 const id=randomUUID(),webId=randomUUID(),sid=randomUUID(),plan=db.prepare("SELECT * FROM web_planes WHERE codigo='PROFESIONAL'").get();
 insert('clients',{id:1,name:'Cliente sintético'});
 insert('web_empresas',{id,cliente_id:1,empresa_web_id:webId,razon_social:'Empresa sintética',ruc:'20999999993',empresa_codigo:'ESTADO-'+id,sucursal_nombre:'PRINCIPAL',administrador_nombre:'Ficticio',administrador_usuario:'ficticio',commands_json:'{}',estado:'ACTIVO',estado_local:'ACTIVO',estado_web:'ACTIVO',web_auth_version:'7'});
 insert('web_company_conditions',{empresa_id:id,plan_id:plan.id,plan_codigo:plan.codigo,precio_asignado_centavos:plan.precio_centavos,moneda:'PEN',periodicidad:'MENSUAL',limite_sucursales_asignado:plan.limite_sucursales,limite_usuarios_asignado:plan.limite_usuarios,multisucursal:plan.multisucursal,personalizada:0,version_condiciones:'1'});
 const start='2026-12-27T05:00:00.000Z',end='2027-01-27T05:00:00.000Z';
 insert('web_subscriptions',{id:sid,empresa_id:id,plan_id:plan.id,fecha_inicio:start,fecha_vencimiento:end,estado:'ACTIVA',precio_asignado_centavos:9900,moneda:'PEN',periodicidad:'MENSUAL',limite_sucursales_asignado:plan.limite_sucursales,limite_usuarios_asignado:plan.limite_usuarios,multisucursal:plan.multisucursal,version_web:'6',version_condiciones:'1'});
 insert('integration_reconciliation',{empresa_id:id,estado:'SINCRONIZADO',diferencias_json:'[]'});
 insert('integration_health',{id:'WEB',estado:'ONLINE',checked_ms:Date.now(),latencia_ms:1});
 let remoteError=null;const calls=[];
 const remote={empresa_id:webId,estado_empresa:'ACTIVO',auth_version:'7',condiciones:{empresa_id:webId,plan_codigo:plan.codigo,limite_sucursales:plan.limite_sucursales,limite_usuarios:plan.limite_usuarios,multisucursal:!!plan.multisucursal,version_condiciones:'1'},suscripcion:{empresa_id:webId,suscripcion_id:sid,estado:'ACTIVA',fecha_inicio:start,fecha_vencimiento:end,version_suscripcion:'6'}};
 const transaction=fn=>{db.exec('BEGIN');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}};
 const ops=createIntegrationOperations({db,transaction,environment:{},clock:()=>at,webApiClient:{operacion:async(...args)=>{calls.push(args);if(remoteError)throw remoteError;return structuredClone(remote);}}});
 const reads=createAdminReadService({db,clock:()=>at});
 const runtime=createPanelRuntime({db,transaction,auth:{},operations:ops});
 const command=(values={})=>{const command_id=randomUUID();insert('integration_queue',{id:randomUUID(),command_id,empresa_id:id,origen:'SUSCRIPCIONES',tipo_accion:'RENOVAR',payload_seguro:'{}',estado:'ERROR',retryable:0,intentos:1,max_intentos:5,ultimo_error:'FECHA_RENOVACION_INVALIDA',created_at:'2026-12-27 20:36:08',updated_at:'2026-12-27 20:36:08',...values});return command_id;};
 const applied=(values={})=>command({estado:'APLICADO',ultimo_error:null,created_at:'2026-12-27 21:15:31',updated_at:'2026-12-27 21:15:31',applied_at:'2026-12-27 21:15:31',...values});
 const state=()=>reads.handle('GET','/api/admin/empresas').data.rows[0].sincronizacion;
 return {db,id,sid,ops,reads,runtime,command,applied,state,remote,calls,insert,setRemoteError:e=>{remoteError=e;}};
}

test('Renovación posterior resuelve el indicador sin borrar el rechazo o sus intentos',async t=>{
 const x=fixture();t.after(()=>x.db.close());const error=x.command();x.applied();
 x.insert('integration_attempts',{command_id:error,empresa_id:x.id,accion:'RENOVAR',intento:1,estado:'ERROR',duracion_ms:1,resultado:'ERROR',error:'FECHA_RENOVACION_INVALIDA'});
 const before=x.db.prepare('SELECT * FROM integration_queue WHERE command_id=?').get(error);
 assert.equal(x.state(),'SINCRONIZADO');assert.equal(x.reads.dashboard().metrics.errores_integracion,0);
 const summary=x.ops.summary();assert.equal(summary.empresas[0].sincronizacion,'SINCRONIZADO');assert.equal(summary.alertas.errores,0);
 const historical=summary.comandos.find(c=>c.command_id===error);assert.equal(historical.estado,'ERROR');assert.equal(historical.rechazo_historico,true);
 const result=await x.ops.reconcile(x.id,{recover:false});assert.equal(result.estado,'SINCRONIZADO');assert.deepEqual(result.diferencias,[]);assert.equal(x.calls.length,1);assert.equal(x.calls[0][1],undefined);
 assert.deepEqual(x.db.prepare('SELECT * FROM integration_queue WHERE command_id=?').get(error),before);
 assert.equal(x.db.prepare('SELECT count(*) n FROM integration_attempts WHERE command_id=?').get(error).n,1);
 assert.equal(x.db.prepare('SELECT fecha_vencimiento FROM web_subscriptions WHERE id=?').get(x.sid).fecha_vencimiento,'2027-01-27T05:00:00.000Z');
 assert.equal(x.runtime.handle({},'GET','/api/admin/health').data.cola.errores,0);
 const detail=await x.ops.handle('GET','/api/web/operacion/comandos/'+error+'/error');assert.equal(detail.data.comando.rechazo_historico,true);
});

for(const [name,error,success] of [
 ['sin renovación posterior',{},null],
 ['éxito anterior al rechazo',{}, {created_at:'2026-12-26 12:00:00',applied_at:'2026-12-26 12:00:00'}],
 ['orden temporal ambigua',{}, {created_at:'2026-12-27 20:36:08',applied_at:'2026-12-27 20:36:08'}],
 ['otra acción',{}, {tipo_accion:'ALTA'}],
 ['otra empresa',{}, {empresa_id:'other'}],
 ['éxito sin confirmación aplicada',{}, {applied_at:null}],
 ['rechazo reintentable',{retryable:1},{}],
 ['error de comunicación',{ultimo_error:'ECONNREFUSED'},{}],
 ['error desconocido',{ultimo_error:null},{}],
 ['plan desincronizado',{ultimo_error:'PLAN_DESINCRONIZADO'},{}],
 ['error de plan',{origen:'COMERCIAL',tipo_accion:'ASIGNAR_PLAN',ultimo_error:'ERROR_API'},{}],
 ['error de límites',{origen:'COMERCIAL',tipo_accion:'AJUSTAR_LIMITES',ultimo_error:'USO_SUPERA_PLAN'},{}],
 ['error de activación',{origen:'ESTADOS',tipo_accion:'ACTIVAR',ultimo_error:'ALTA_INCOMPLETA'},{}]
])test('No oculta un problema vigente: '+name,async t=>{
 const x=fixture();t.after(()=>x.db.close());const id=x.command(error);if(success&&success.empresa_id!=='other')x.applied(success);
 if(success?.empresa_id==='other'){
  // Use a second real fixture company identifier without bypassing foreign keys.
  const other=randomUUID();x.insert('web_empresas',{id:other,cliente_id:1,razon_social:'Otra sintética',ruc:'20999999994',empresa_codigo:'OTRA',sucursal_nombre:'PRINCIPAL',administrador_nombre:'Ficticio',administrador_usuario:'otro',commands_json:'{}'});x.applied({empresa_id:other});
 }
 const expected=error.retryable?'PENDIENTE':'ERROR';assert.equal(x.state(),expected);
 const s=x.ops.summary();assert.equal(s.comandos.find(q=>q.command_id===id).rechazo_historico,false);assert.equal(s.alertas.errores,1);
 const r=await x.ops.reconcile(x.id,{recover:false});assert.equal(r.estado,expected);
});

test('Un fallo de plan adicional sigue visible aunque se resuelva el rechazo de renovación',async t=>{
 const x=fixture();t.after(()=>x.db.close());x.command();x.applied();x.command({origen:'COMERCIAL',tipo_accion:'ASIGNAR_PLAN',ultimo_error:'ERROR_API',created_at:'2026-12-27 20:40:00'});
 assert.equal(x.state(),'ERROR');assert.equal(x.ops.summary().alertas.errores,1);
 assert.equal((await x.ops.reconcile(x.id,{recover:false})).estado,'ERROR');
});

test('Un fallo vigente tiene prioridad sobre otra orden pendiente más reciente',async t=>{
 const x=fixture();t.after(()=>x.db.close());x.command();x.applied();
 x.command({origen:'COMERCIAL',tipo_accion:'ASIGNAR_PLAN',ultimo_error:'ERROR_API',created_at:'2026-12-27 20:40:00'});
 x.command({estado:'PENDIENTE',retryable:1,ultimo_error:null,created_at:'2026-12-28 10:00:00',updated_at:'2026-12-28 10:00:00'});
 assert.equal(x.state(),'ERROR');assert.equal(x.ops.summary().empresas[0].sincronizacion,'ERROR');
 assert.equal((await x.ops.reconcile(x.id,{recover:false})).estado,'ERROR');
});

test('La interfaz identifica el rechazo histórico sin ofrecer reintentos ni cancelación',async t=>{
 const x=fixture();t.after(()=>x.db.close());x.command();x.applied();const summary=x.ops.summary();
 const container={innerHTML:'',querySelector:()=>({}),querySelectorAll:()=>[]},context={window:{},fetch:async url=>({ok:true,json:async()=>url.includes('/vencimientos')?{rows:[]}:summary})};
 vm.runInNewContext(readFileSync(new URL('../public/integration-operations.js',import.meta.url),'utf8'),context);
 await context.window.panelOperations.render(container,'');
 assert.match(container.innerHTML,/RECHAZO HISTÓRICO/);assert.match(container.innerHTML,/Renovación posterior aplicada/);
 assert.match(container.innerHTML,/FECHA_RENOVACION_INVALIDA/);assert.doesNotMatch(container.innerHTML,/data-cancel=/);assert.doesNotMatch(container.innerHTML,/data-retry=/);
});

test('Una diferencia real en WEB mantiene DESINCRONIZADO y no cambia la suscripción',async t=>{
 const x=fixture();t.after(()=>x.db.close());x.command();x.applied();x.remote.suscripcion.fecha_vencimiento='2027-02-27T05:00:00.000Z';
 const r=await x.ops.reconcile(x.id,{recover:false});assert.equal(r.estado,'DESINCRONIZADO');assert.ok(r.diferencias.includes('fecha_vencimiento'));assert.equal(x.state(),'DESINCRONIZADO');
 assert.equal(x.db.prepare('SELECT fecha_vencimiento FROM web_subscriptions WHERE id=?').get(x.sid).fecha_vencimiento,'2027-01-27T05:00:00.000Z');
});

test('Una consulta fallida a WEB mantiene ERROR sin declarar sincronización',async t=>{
 const x=fixture();t.after(()=>x.db.close());x.command();x.applied();x.setRemoteError(Error('Detalle privado'));
 const r=await x.ops.reconcile(x.id,{recover:false});assert.equal(r.estado,'ERROR');assert.equal(x.state(),'ERROR');assert.doesNotMatch(JSON.stringify(r),/Detalle privado/);
});

test('Predicado compartido es compatible con PostgreSQL y no admite alias arbitrarios',()=>{
 const sql=postgresSQL('SELECT q.command_id FROM integration_queue q WHERE '+historicalRenewalRejectionSql()).text;
 assert.match(sql,/panel_julianday\(resolved.created_at\)/);assert.doesNotMatch(sql,/(?<!panel_)julianday\(/);
 assert.throws(()=>historicalRenewalRejectionSql('q; DROP TABLE clients'));
});
