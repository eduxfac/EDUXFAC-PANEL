import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {applyLicensingMigrations} from '../server/licensing-service.mjs';
import {applyWebOnboardingMigrations} from '../server/web-onboarding-service.mjs';
import {applyWebStateMigrations} from '../server/web-company-states.mjs';
import {applyWebPlanMigrations,createWebPlansService} from '../server/web-plans.mjs';
import {applyWebSubscriptionMigrations} from '../server/web-subscriptions.mjs';
import {applyIntegrationMigrations,claimDispatch} from '../server/integration-queue.mjs';

function fixture({legacy=true,multi=true}={}){
 const db=new DatabaseSync(':memory:');
 db.exec(readFileSync(new URL('../database/schema.sql',import.meta.url),'utf8'));
 applyLicensingMigrations(db,fileURLToPath(new URL('../database/migrations/',import.meta.url)));
 applyWebOnboardingMigrations(db);applyWebStateMigrations(db);applyWebPlanMigrations(db);applyWebSubscriptionMigrations(db);applyIntegrationMigrations(db);
 if(legacy)db.exec(`CREATE TRIGGER legacy_commercial_metadata AFTER INSERT ON integration_queue WHEN NEW.origen='COMERCIAL' BEGIN UPDATE integration_queue SET payload_seguro=json_set(payload_seguro,'$.capabilities',NULL) WHERE command_id=NEW.command_id; END;`);
 db.prepare('INSERT INTO clients(name) VALUES(?)').run('Cliente ficticio');
 const id=randomUUID(),remoteId=randomUUID(),plan=db.prepare('SELECT * FROM web_planes WHERE codigo=?').get(multi?'EMPRESA':'PROFESIONAL');
 db.prepare('INSERT INTO web_empresas(id,cliente_id,empresa_web_id,razon_social,ruc,empresa_codigo,sucursal_nombre,administrador_nombre,administrador_usuario,commands_json) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,1,remoteId,'Empresa ficticia','20999999991','COLA-'+id,'PRINCIPAL','Admin ficticio','ficticio','{}');
 db.prepare('INSERT INTO web_company_conditions(empresa_id,plan_id,plan_codigo,precio_asignado_centavos,moneda,periodicidad,limite_sucursales_asignado,limite_usuarios_asignado,multisucursal,personalizada,version_condiciones) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(id,plan.id,plan.codigo,plan.precio_centavos,'PEN','MENSUAL',plan.limite_sucursales,plan.limite_usuarios,plan.multisucursal,0,'1');
 let usage={empresa_id:remoteId,plan_codigo:plan.codigo,limite_sucursales:plan.limite_sucursales,limite_usuarios:plan.limite_usuarios,multisucursal:multi,version_condiciones:'1',sucursales_activas:multi?4:1,usuarios_activos:4};
 const sent=[];
 const api={uso:async()=>({...usage}),ajustarLimites:async(remote,p)=>{
  assert.equal(remote,remoteId);sent.push(p);
  if(p.limite_usuarios<usage.usuarios_activos)throw Object.assign(Error('Uso supera límite'),{status:409,code:'USO_SUPERA_PLAN'});
  usage={...usage,limite_usuarios:p.limite_usuarios,limite_sucursales:p.limite_sucursales,multisucursal:p.multisucursal,version_condiciones:p.version_condiciones};
  return {...usage,command_id:p.command_id};
 }};
 const service=createWebPlansService({db,transaction:fn=>{db.exec('BEGIN');try{const result=fn();db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}},webApiClient:api});
 const change=limit=>service.handle('POST',`/api/web/comercial/empresas/${id}/limites`,{limite_usuarios:limit,limite_sucursales:plan.limite_sucursales,multisucursal:multi,motivo:'Solicitud ficticia de más usuarios'},{},'admin_ficticio');
 function command(){const commandId=randomUUID(),payload={command_id:commandId,motivo:'Prueba de integridad',administrador:'admin_ficticio',version_condiciones:'2',limite_sucursales:plan.limite_sucursales,limite_usuarios:16,multisucursal:multi};db.prepare("INSERT INTO web_commercial_commands(command_id,empresa_id,empresa_web_id,accion,administrador,motivo,payload_json,snapshot_json,resultado) VALUES(?,?,?,?,?,?,?,?,'SOLICITADO')").run(commandId,id,remoteId,'AJUSTAR_LIMITES',payload.administrador,payload.motivo,JSON.stringify(payload),'{}');return commandId;}
 return {db,id,plan,sent,service,change,command};
}

for(const multi of [true,false])test(`Cambios sucesivos con capabilities:null, multisucursal=${multi}`,async t=>{
 const x=fixture({multi});t.after(()=>x.db.close());
 for(const limit of [16,20,8]){
  const result=await x.change(limit);assert.equal(result.status,200,JSON.stringify(result.data));assert.equal(result.data.condiciones.limite_usuarios_asignado,limit);assert.equal(result.data.condiciones.precio_asignado_centavos,x.plan.precio_centavos);assert.equal(result.data.condiciones.multisucursal,multi);assert.equal(result.data.pendiente,null);assert.equal(result.data.conciliacion,'SINCRONIZADO');
  const queue=x.db.prepare('SELECT * FROM integration_queue WHERE command_id=?').get(result.data.command_id);assert.equal(queue.estado,'APLICADO');assert.equal(JSON.parse(queue.payload_seguro).capabilities,null);assert.equal(Object.hasOwn(x.sent.at(-1),'capabilities'),false);
 }
 const rejected=await x.change(3);assert.equal(rejected.status,409);assert.equal(rejected.data.code,'USO_SUPERA_PLAN');assert.equal(x.service.view(x.id).condiciones.limite_usuarios_asignado,8);
});
test('El esquema sin capabilities sigue aceptando cambios',async t=>{const x=fixture({legacy:false});t.after(()=>x.db.close());assert.equal((await x.change(16)).status,200);});

for(const [name,mutate]of [
 ['capabilities con valor',p=>({...p,capabilities:{extra:true}})],
 ['capabilities false',p=>({...p,capabilities:false})],
 ['campo desconocido aunque sea null',p=>({...p,otro:null})],
 ['límite alterado',p=>({...p,limite_usuarios:99})],
 ['administrador alterado',p=>({...p,administrador:'otro'})],
 ['multisucursal alterado',p=>({...p,multisucursal:false})]
])test(`Se rechaza ${name}`,t=>{const x=fixture();t.after(()=>x.db.close());const id=x.command(),q=x.db.prepare('SELECT * FROM integration_queue WHERE command_id=?').get(id);x.db.prepare('UPDATE integration_queue SET payload_seguro=? WHERE command_id=?').run(JSON.stringify(mutate(JSON.parse(q.payload_seguro))),id);assert.throws(()=>claimDispatch(x.db,id),e=>e.code==='PAYLOAD_NO_COINCIDE');assert.equal(x.db.prepare('SELECT intentos FROM integration_queue WHERE command_id=?').get(id).intentos,0);assert.equal(x.sent.length,0);});

test('capabilities:null en el comando original sigue rechazado',t=>{const x=fixture();t.after(()=>x.db.close());const id=x.command();const original=JSON.parse(x.db.prepare('SELECT payload_json FROM web_commercial_commands WHERE command_id=?').get(id).payload_json);original.capabilities=null;x.db.prepare('UPDATE web_commercial_commands SET payload_json=? WHERE command_id=?').run(JSON.stringify(original),id);assert.throws(()=>claimDispatch(x.db,id),e=>e.code==='PAYLOAD_NO_COINCIDE');});
