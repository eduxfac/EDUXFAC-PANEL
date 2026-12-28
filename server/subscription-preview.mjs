// Match WEB's monthly calendar in America/Lima. This preview never changes data;
// WEB remains responsible for confirming the renewal and its final dates.
const zone='America/Lima';
export const limaDay=(now=Date.now())=>new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
const invalid=()=>Object.assign(new Error('Selecciona 1, 2, 3, 6 o 12 meses para renovar.'),{status:400,code:'SUSCRIPCION_INVALIDA'});
export function renewalPreview(subscription,months=1,now=Date.now()){
 if(![1,2,3,6,12].includes(months))throw invalid();
 const end=Date.parse(subscription.fecha_vencimiento),start=Date.parse(subscription.fecha_inicio);
 if(!Number.isFinite(end)||!Number.isFinite(start))throw Object.assign(new Error('Consulta WEB para confirmar las fechas de la suscripción.'),{status:409,code:'CONSULTA_SIN_CONFIRMAR'});
 const day=limaDay(now),midnight=Date.parse(day+'T00:00:00-05:00');
 // WEB moves a date-only renewal to now when today's midnight precedes today's expiry.
 const authorized=end<=now&&midnight<end?now:midnight;
 const expired=end<=authorized;
 let result=new Date(expired?authorized:end);
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
 for(let cycle=0;cycle<months;cycle++){
  const p=Object.fromEntries(parts.formatToParts(result).map(x=>[x.type,x.value]));
  let year=Number(p.year),month=Number(p.month)+1;if(month>12){month=1;year++;}
  if(year>9998)throw invalid();
  const date=Math.min(Number(p.day),new Date(Date.UTC(year,month,0)).getUTCDate());
  const pad=n=>String(n).padStart(2,'0');
  result=new Date(year+'-'+pad(month)+'-'+pad(date)+'T'+p.hour+':'+p.minute+':'+p.second+'.'+String(result.getUTCMilliseconds()).padStart(3,'0')+'-05:00');
 }
 return {fecha_autorizada:day,meses:months,fecha_inicio:expired?new Date(authorized).toISOString():new Date(start).toISOString(),fecha_vencimiento:result.toISOString(),base:expired?'HOY':'VENCIMIENTO_ACTUAL',calculado_en:new Date(now).toISOString()};
}

const messages={
 FECHA_RENOVACION_INVALIDA:'La fecha de renovación no puede ser futura ni anterior al inicio o vencimiento que corresponda. Usa la fecha actual de Perú; el nuevo vencimiento se calcula al agregar los meses.',
 VIGENCIA_NO_FUTURA:'El nuevo vencimiento debe ser posterior a hoy. Consulta WEB y revisa los meses de renovación.',
 VERSION_SUSCRIPCION_CONFLICTO:'La suscripción cambió desde la última consulta. Consulta WEB antes de preparar otra renovación.',
 PLAN_DESINCRONIZADO:'Las condiciones del plan no coinciden con WEB. Confirma el plan antes de renovar.',
 EMPRESA_CANCELADA:'La empresa está cancelada y requiere recuperación administrativa antes de renovar.',
 COMANDO_REUTILIZADO:'Esta orden ya se utilizó con otros datos. Consulta WEB antes de preparar otra renovación.'
};
export function subscriptionErrorMessage(code,detail){
 const dateErrors=['La fecha de renovación no puede ser futura.','La renovación no puede preceder al inicio actual.','Una suscripción vencida requiere una fecha autorizada posterior a su vencimiento.'];
 if(code==='FECHA_RENOVACION_INVALIDA'&&dateErrors.includes(detail))return detail+' Usa la fecha actual de Perú; el nuevo vencimiento se calcula al agregar los meses.';
 return messages[code]||'WEB no confirmó la suscripción. Conserva el comando y reintenta cuando corresponda.';
}
