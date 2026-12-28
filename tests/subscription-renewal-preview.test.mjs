import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {applyLicensingMigrations} from '../server/licensing-service.mjs';
import {applyWebOnboardingMigrations} from '../server/web-onboarding-service.mjs';
import {applyWebStateMigrations} from '../server/web-company-states.mjs';
import {applyWebPlanMigrations} from '../server/web-plans.mjs';
import {applyWebSubscriptionMigrations,createWebSubscriptionsService} from '../server/web-subscriptions.mjs';
import {applyIntegrationMigrations} from '../server/integration-queue.mjs';
import {renewalPreview,limaDay,subscriptionErrorMessage} from '../server/subscription-preview.mjs';
import {createPanel} from '../server/app.mjs';

test('Vista previa respeta meses calendario, fin de mes y renovación vencida',()=>{
 for(const [start,end,now,months,expectedStart,expectedEnd] of [
  ['2026-11-27T05:00:00.000Z','2026-12-27T05:00:00.000Z','2026-12-27T20:00:00.000Z',1,'2026-12-27T05:00:00.000Z','2027-01-27T05:00:00.000Z'],
  ['2026-11-27T05:00:00.000Z','2026-12-27T05:00:00.000Z','2026-12-24T20:00:00.000Z',1,'2026-11-27T05:00:00.000Z','2027-01-27T05:00:00.000Z'],
  ['2026-11-27T05:00:00.000Z','2026-12-27T05:00:00.000Z','2026-12-30T20:00:00.000Z',1,'2026-12-30T05:00:00.000Z','2027-01-30T05:00:00.000Z'],
  ['2026-12-31T05:00:00.000Z','2027-01-31T05:00:00.000Z','2027-01-30T20:00:00.000Z',1,'2026-12-31T05:00:00.000Z','2027-02-28T05:00:00.000Z'],
  ['2027-12-31T05:00:00.000Z','2028-01-31T05:00:00.000Z','2028-01-31T20:00:00.000Z',1,'2028-01-31T05:00:00.000Z','2028-02-29T05:00:00.000Z'],
  ['2026-11-27T05:00:00.000Z','2026-12-27T18:30:00.123Z','2026-12-27T20:00:00.456Z',1,'2026-12-27T20:00:00.456Z','2027-01-27T20:00:00.456Z'],
  ['2026-11-27T05:00:00.000Z','2026-12-27T05:00:00.000Z','2026-12-28T01:00:00.000Z',1,'2026-12-27T05:00:00.000Z','2027-01-27T05:00:00.000Z'],
  ['2026-12-31T05:00:00.000Z','2027-01-31T05:00:00.000Z','2027-01-30T20:00:00.000Z',3,'2026-12-31T05:00:00.000Z','2027-04-28T05:00:00.000Z'],
  ['2026-11-27T05:00:00.000Z','2026-12-27T05:00:00.000Z','2026-12-27T20:00:00.000Z',12,'2026-12-27T05:00:00.000Z','2027-12-27T05:00:00.000Z']
 ]){
  const p=renewalPreview({fecha_inicio:start,fecha_vencimiento:end},months,Date.parse(now));
  assert.equal(p.fecha_inicio,expectedStart);assert.equal(p.fecha_vencimiento,expectedEnd);
 }
 const p=renewalPreview({fecha_inicio:'2026-11-27T05:00:00Z',fecha_vencimiento:'2026-12-27T05:00:00Z'},1,Date.parse('2026-12-27T20:00:00Z'));
 assert.equal(p.fecha_vencimiento,'2027-01-27T05:00:00.000Z');assert.equal(p.fecha_autorizada,'2026-12-27');
});

test('Vista previa rechaza ciclos arbitrarios y fechas no confirmadas',()=>{
 const s={fecha_inicio:'2026-11-27T05:00:00Z',fecha_vencimiento:'2026-12-27T05:00:00Z'};
 for(const months of [0,5,30,1.5,NaN])assert.throws(()=>renewalPreview(s,months),e=>e.status===400);
 assert.throws(()=>renewalPreview({fecha_inicio:null,fecha_vencimiento:null}),e=>e.status===409);
});

function fixture(){
 const db=new DatabaseSync(':memory:');db.exec(readFileSync(new URL('../database/schema.sql',import.meta.url),'utf8'));
 applyLicensingMigrations(db,fileURLToPath(new URL('../database/migrations/',import.meta.url)));
 applyWebOnboardingMigrations(db);applyWebStateMigrations(db);applyWebPlanMigrations(db);applyWebSubscriptionMigrations(db);applyIntegrationMigrations(db);
 db.prepare('INSERT INTO clients(name) VALUES(?)').run('Cliente sintético renovación');
 const id=randomUUID(),remoteId=randomUUID(),sid=randomUUID(),plan=db.prepare("SELECT * FROM web_planes WHERE codigo='PROFESIONAL'").get();
 db.prepare('INSERT INTO web_empresas(id,cliente_id,empresa_web_id,razon_social,ruc,empresa_codigo,sucursal_nombre,administrador_nombre,administrador_usuario,commands_json) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,1,remoteId,'Empresa sintética renovación','20999999992','RENOVAR-'+id,'PRINCIPAL','Admin ficticio','ficticio','{}');
 db.prepare('INSERT INTO web_company_conditions(empresa_id,plan_id,plan_codigo,precio_asignado_centavos,moneda,periodicidad,limite_sucursales_asignado,limite_usuarios_asignado,multisucursal,personalizada,version_condiciones) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(id,plan.id,plan.codigo,plan.precio_centavos,'PEN','MENSUAL',plan.limite_sucursales,plan.limite_usuarios,plan.multisucursal,0,'1');
 let state={ready:true,empresa_id:remoteId,suscripcion_id:sid,estado:'ACTIVA',estado_empresa:'ACTIVO',auth_version:'1',version_suscripcion:'1',version_condiciones:'1',plan_codigo:plan.codigo,limite_sucursales:plan.limite_sucursales,limite_usuarios:plan.limite_usuarios,multisucursal:!!plan.multisucursal,fecha_inicio:new Date(Date.now()-20*86400000).toISOString(),fecha_vencimiento:new Date(Date.now()+10*86400000).toISOString()};
 db.prepare('INSERT INTO web_subscriptions(id,empresa_id,plan_id,fecha_inicio,fecha_vencimiento,estado,precio_asignado_centavos,moneda,periodicidad,limite_sucursales_asignado,limite_usuarios_asignado,multisucursal,version_web,version_condiciones) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(sid,id,plan.id,state.fecha_inicio,state.fecha_vencimiento,'ACTIVA',plan.precio_centavos,'PEN','MENSUAL',plan.limite_sucursales,plan.limite_usuarios,plan.multisucursal,'1','1');
 let remoteError=null;const received=[];
 const remote={suscripcion:async()=>({...state}),renovar:async(_,payload)=>{
  received.push(payload);if(remoteError)throw remoteError;
  state={...state,fecha_vencimiento:new Date(Date.parse(state.fecha_vencimiento)+31*86400000).toISOString(),version_suscripcion:String(Number(state.version_suscripcion)+1)};
  return {...state,command_id:payload.command_id};
 }};
 const transaction=fn=>{db.exec('BEGIN');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}};
 const service=createWebSubscriptionsService({db,transaction,webApiClient:remote});
 return {db,id,service,received,setError:e=>{remoteError=e;},renew:(body)=>service.handle('POST','/api/web/suscripciones/'+id+'/renovar',body,{},'admin_ficticio')};
}

test('GET de vista previa usa hoy en Perú sin escribir ni enviar órdenes a WEB',async t=>{
 const x=fixture();t.after(()=>x.db.close());const before=x.db.prepare('SELECT total_changes() n').get().n;
 const route='/api/web/suscripciones/'+x.id+'/previsualizar';
 const r=await x.service.handle('GET',route,{}, {meses:'3'});
 assert.equal(r.status,200);assert.equal(r.data.fecha_autorizada,limaDay());assert.equal(r.data.meses,3);assert.equal(r.data.base,'VENCIMIENTO_ACTUAL');
 assert.equal(x.db.prepare('SELECT total_changes() n').get().n,before);assert.equal(x.received.length,0);
 assert.equal((await x.service.handle('GET',route,{}, {meses:'5'})).status,400);
 assert.equal((await x.service.handle('GET',route,{}, {meses:'1',fecha:'2027-01-27'})).status,400);
});

test('Rechazo de fecha muestra causa concreta y permite una orden nueva sin duplicar',async t=>{
 const x=fixture();t.after(()=>x.db.close());
 const old=x.service.view(x.id).suscripcion.fecha_vencimiento;
 x.setError(Object.assign(Error('La fecha de renovación no puede ser futura.'),{status:400,code:'FECHA_RENOVACION_INVALIDA'}));
 const body={command_id:randomUUID(),meses:1,fecha_autorizada:limaDay(),motivo:'Prueba sintética'};
 const error=await x.renew(body);assert.equal(error.data.code,'FECHA_RENOVACION_INVALIDA');assert.equal(error.data.retryable,false);assert.match(error.data.error,/La fecha de renovación no puede ser futura\./);assert.equal(error.data.pendiente,null);
 assert.equal(x.service.view(x.id).suscripcion.fecha_vencimiento,old);
 x.setError(null);const next={...body,command_id:randomUUID()},result=await x.renew(next);assert.equal(result.status,200,JSON.stringify(result));
 assert.notEqual(result.data.suscripcion.fecha_vencimiento,old);
 const replay=await x.renew(next);assert.equal(replay.status,200);assert.equal(replay.data.suscripcion.fecha_vencimiento,result.data.suscripcion.fecha_vencimiento);assert.equal(x.received.length,2);
});

test('Fallo de comunicación conserva el comando pendiente y el vencimiento anterior',async t=>{
 const x=fixture();t.after(()=>x.db.close());const old=x.service.view(x.id).suscripcion.fecha_vencimiento;
 x.setError(Object.assign(Error('No publicar detalles internos'),{code:'ECONNREFUSED'}));
 const body={command_id:randomUUID(),meses:1,fecha_autorizada:limaDay(),motivo:'Prueba sintética'};
 const r=await x.renew(body);assert.equal(r.data.retryable,true);assert.equal(r.data.pendiente.command_id,body.command_id);assert.equal(r.data.suscripcion.fecha_vencimiento,old);assert.doesNotMatch(r.data.error,/detalles internos/);
});

test('Registrar un pago continúa sin renovar ni enviar una orden a WEB',async t=>{
 const x=fixture();t.after(()=>x.db.close());const old=x.service.view(x.id).suscripcion.fecha_vencimiento;
 const r=await x.service.handle('POST','/api/web/suscripciones/'+x.id+'/pago',{command_id:randomUUID(),importe:'99.00',moneda:'PEN',fecha:limaDay(),metodo:'EFECTIVO',referencia:'Prueba sintética',observacion:''},{},'admin_ficticio');
 assert.equal(r.status,201);assert.equal(r.data.suscripcion.fecha_vencimiento,old);assert.equal(r.data.renovacion_automatica,false);assert.equal(x.received.length,0);
});

test('Mensajes remotos desconocidos no se muestran al usuario',()=>{
 assert.doesNotMatch(subscriptionErrorMessage('ERROR_API','secreto interno'),/secreto/);
 assert.doesNotMatch(subscriptionErrorMessage('FECHA_RENOVACION_INVALIDA','secreto interno'),/secreto/);
});

test('HTTP de previsualización exige sesión y conserva CSP',async t=>{
 const server=createPanel({database:':memory:',dbEnvironment:{NODE_ENV:'test'},workerEnvironment:{},webApiClient:{}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const base='http://127.0.0.1:'+server.address().port;
 const r=await fetch(base+'/api/web/suscripciones/'+randomUUID()+'/previsualizar?meses=1');assert.equal(r.status,401);
 const js=await fetch(base+'/web-subscriptions.js');assert.equal(js.status,200);assert.match(js.headers.get('content-security-policy'),/script-src 'self'/);
});

function ui({failure}={}){
 const calls=[],forms=[],day=limaDay(),companyId=randomUUID();let modal;
 const snapshot={empresa:{id:companyId,razon_social:'Empresa sintética',cliente_nombre:'Cliente ficticio',estado_empresa:'ACTIVO',estado_web:'ACTIVO'},suscripcion:{estado_efectivo:'ACTIVA',plan_codigo:'PROFESIONAL',precio_asignado:'99.00',fecha_inicio:'2026-11-27T05:00:00Z',fecha_vencimiento:'2026-12-27T05:00:00Z',dias_restantes:3},historial:[],pagos:[],pendiente:null};
 const node=()=>({value:'',checked:false,disabled:false,readOnly:false,textContent:'',innerHTML:'',addEventListener(){}});
 const document={body:{append(){}},createElement(){
  const selectors=new Map();modal={html:'',showModal(){},close(){},remove(){},querySelector:s=>selectors.get(s)||null,querySelectorAll:()=>[],set innerHTML(value){
   this.html=value;selectors.clear();for(const s of ['[data-close]','[data-message]','[data-pull]','[data-plan]','[data-state-back]','[data-payment]'])selectors.set(s,node());
   selectors.set('[data-state-form]',{elements:{accion:node()},reset(){},querySelector:()=>node()});
   const button=node(),output=node(),elements={fecha:{...node(),value:day},meses:{...node(),value:'1'},motivo:{...node(),value:'Renovación ficticia'},confirmar:node()};
   const form={elements,isConnected:true,querySelector:s=>s==='button.primary'?button:output};forms.push(form);selectors.set('[data-renew]',form);
  }};return modal;
 }};
 class FormData {constructor(form){this.form=form;}*[Symbol.iterator](){for(const [k,v]of Object.entries(this.form.elements))if(!v.disabled&&(k!=='confirmar'||v.checked))yield[k,k==='confirmar'?'on':v.value];}}
 const context={window:{},document,crypto:{randomUUID},Intl,Date,FormData,fetch:async(url,options)=>{
  const body=options?.body?JSON.parse(options.body):null;calls.push({url,body});
  if(url.includes('/previsualizar'))return {ok:true,json:async()=>({fecha_autorizada:day,meses:Number(new URL(url,'http://test').searchParams.get('meses')),fecha_vencimiento:'2027-01-27T05:00:00Z',base:'VENCIMIENTO_ACTUAL'})};
  if(body&&url.endsWith('/renovar')&&failure){if(failure==='network')throw Error('Conexión interrumpida');return{ok:false,json:async()=>({error:'La fecha de renovación no puede ser futura.',retryable:false})};}
  return {ok:true,json:async()=>snapshot};
 }};
 vm.runInNewContext(readFileSync(new URL('../public/web-subscriptions.js',import.meta.url),'utf8'),context);
 return {calls,forms,open:()=>context.window.panelSubscriptions.openCompany({id:companyId}),get modal(){return modal;}};
}
const settle=()=>new Promise(r=>setImmediate(r));

test('Formulario toma fecha del servidor, previsualiza y exige confirmar al cambiar meses',async()=>{
 const x=ui();await x.open();const f=x.forms.at(-1);
 assert.match(x.modal.html,/Fecha de renovación · Perú \(automática\)/);assert.match(x.modal.html,/readonly/);
 assert.match(f.querySelector('[data-renew-preview]').innerHTML,/27 ene/);
 f.elements.confirmar.checked=true;f.elements.meses.value='3';await f.elements.meses.onchange();assert.equal(f.elements.confirmar.checked,false);
 f.elements.fecha.value='2099-01-01';f.elements.confirmar.checked=true;
 f.onsubmit({preventDefault(){},target:f,submitter:f.querySelector('button.primary')});await settle();
 const sent=x.calls.find(c=>c.url.endsWith('/renovar'));assert.equal(sent.body.fecha_autorizada,limaDay());assert.equal(sent.body.meses,3);
});

for(const failure of ['network','rejected'])test('Formulario conserva orden incierta y reemplaza orden rechazada: '+failure,async()=>{
 const x=ui({failure});await x.open();const f=x.forms.at(-1),submit=async()=>{f.elements.confirmar.checked=true;f.onsubmit({preventDefault(){},target:f,submitter:f.querySelector('button.primary')});await settle();};
 await submit();await submit();const sent=x.calls.filter(c=>c.url.endsWith('/renovar'));
 assert.equal(sent.length,2);assert.equal(sent[0].body.command_id===sent[1].body.command_id,failure==='network');
 if(failure==='network'){assert.equal(f.elements.meses.disabled,true);assert.equal(f.elements.motivo.readOnly,true);assert.deepEqual(sent[0].body,sent[1].body);}
});
