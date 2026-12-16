// qué contestó el cliente a la propuesta: lo usan los botones de la ficha y el bot cuando lee el chat
const { q, one } = require('./db');
const { FASES } = require('./flow');

// la lista de ajustes ('• a\n• b') en una línea corta para mostrar en la versión nueva
const corto = nota => nota ? String(nota).split('\n').map(x => x.replace(/^[•\-\s]+/, '').trim()).filter(Boolean).join(' · ').slice(0, 200) : null;
const log = async (casoId, quien, texto) => {
  await q('insert into actividad(caso_id,quien,texto) values($1,$2,$3)', [casoId, quien, texto]);
  if (quien !== 'IA' && quien !== 'CRM') await q('update casos set responsable=$1 where id=$2 and responsable is null', [quien, casoId]);
};

// dijo que sí a una propuesta: el lead pasa a Oportunidad
async function convertir(casoId, cotId, quien) {
  const c = await one('select * from casos where id=$1', [casoId]);
  const k = await one('select * from cotizaciones where id=$1 and caso_id=$2', [cotId, casoId]);
  if (!c || !k) return null;
  const d = await one('select * from destinos where id=$1', [k.destino_id]);
  await q(`update cotizaciones set estado='aceptada', resultado='vendió' where id=$1`, [k.id]);
  await q(`update destinos set estado='eligio' where id=$1`, [k.destino_id]);
  await q(`update cotizaciones set estado='reemplazada' where destino_id=$1 and estado='borrador'`, [k.destino_id]);
  const otros = await q(`select * from destinos where caso_id=$1 and id<>$2 and estado not in ('descartado','eligio')`, [c.id, k.destino_id]);
  if (c.tipo_destinos === 'distintos' && otros.length) { // otro viaje: se separa solo en una consulta nueva
    const n = await one(`insert into casos(persona_id,cuantos,salida,presupuesto,confirma,servicio,destino,etapa,viene_de) values($1,$2,$3,$4,$5,$6,$7,'para_cotizar',$8) returning id`, [c.persona_id, c.cuantos, c.salida, c.presupuesto, c.confirma, c.servicio, otros.map(o => o.nombre).join(' / '), c.id]);
    await q(`update destinos set caso_id=$1 where id = any($2::int[])`, [n.id, otros.map(o => o.id)]);
    await q(`update cotizaciones set caso_id=$1 where destino_id = any($2::int[])`, [n.id, otros.map(o => o.id)]);
    await log(n.id, 'CRM', `Consulta separada sola: es otro viaje (viene de la consulta ${c.id}).`);
    await log(c.id, 'CRM', `${otros.map(o => o.nombre).join(', ')} se pasó a una consulta nueva porque es otro viaje.`);
  } else {
    await q(`update destinos set estado='no_eligio' where caso_id=$1 and id<>$2 and estado not in ('descartado','eligio')`, [c.id, k.destino_id]);
    await q(`update cotizaciones set estado='no_eligio' where caso_id=$1 and estado='mandada'`, [c.id]);
  }
  // el total es el del viaje (por persona × los que viajan) y las fechas salen de la cotización (o del destino si eran fijas)
  const n = (Number(c.adultos) || 0) + (Number(c.menores) || 0) || String(c.cuantos || '').match(/\d+/g)?.reduce((a, x) => a + Number(x), 0) || 1;
  await q(`update casos set fase='oportunidad', etapa='le_intereso', destino=$1, total=$2, sale=coalesce($4, sale), vuelve=coalesce($5, vuelve), borrador=null, borrador_tipo=null, prop_paso=null, prop_cot=null, prop_ajustes=null, actualizado=now() where id=$3`,
    [d?.nombre, k.precio_pp ? Math.round(k.precio_pp * n) : null, c.id, k.sale || (d?.fechas_tipo !== 'flexible' && d?.desde) || null, k.vuelve || (d?.fechas_tipo !== 'flexible' && d?.hasta) || null]);
  await log(c.id, quien, `Dijo que sí a ${d?.nombre} (v${k.version}). Lead Convertido: pasa a Oportunidad.`);
  await require('./viaje').vuelosDeCotizacion(c.id).catch(e => console.error('Vuelos:', e.message));
  await q(`insert into avisos(caso_id,para,texto) values($1,current_date,$2)`, [c.id, 'Dijo que sí: mandarle los datos para la seña']);
  return d;
}

// pidió ajustes (o cambió el precio): se arma una versión nueva y vuelve a Cotizando (o Recotizar)
async function reabrir(casoId, cotId, quien, { recotizar = false, nota = null, destino = null, accion = null } = {}) {
  const c = await one('select * from casos where id=$1', [casoId]);
  const k = await one('select * from cotizaciones where id=$1 and caso_id=$2', [cotId, casoId]);
  if (!c || !k) return null;
  let d = await one('select * from destinos where id=$1', [k.destino_id]);
  // los ajustes cambian los lugares (ej. de "Tailandia + Filipinas" a "solo Tailandia"): es otra opción.
  // La de antes queda tal cual (con su cotización, para reusarla) como "No le interesa", y se abre un destino nuevo para cotizar
  if (destino && destino !== d?.nombre) {
    const viejas = Array.isArray(d.ciudades) ? d.ciudades : [];
    const ciudades = destino.split(/\s*\+\s*/).filter(Boolean).map(n => viejas.find(x => String(x.nombre).toLowerCase() === n.toLowerCase()) || { nombre: n, dias: null });
    const nd = await one(`insert into destinos(caso_id,nombre,ciudades,desde,hasta,salida,fechas,dias,fechas_tipo,mes,detalle,presupuesto_usd,presupuesto,preferencia,visa_necesita,visa_tiene,semaforo,estado)
      select caso_id,$2::text,$3::jsonb,desde,hasta,salida,fechas,dias,fechas_tipo,mes,detalle,presupuesto_usd,presupuesto,preferencia,visa_necesita,visa_tiene,semaforo,'semaforo' from destinos where id=$1 returning *`, [d.id, destino, JSON.stringify(ciudades)]);
    await q(`update destinos set estado='descartado', baja_motivo=$2 where id=$1`, [d.id, 'Cambió a ' + destino]);
    await q(`update cotizaciones set estado='no_eligio' where id=$1 and estado='mandada'`, [k.id]);
    await q(`insert into cotizaciones(caso_id,destino_id,viaje,viaja,cuantos,version,estado,items,sena_pct,no_incluye,valida_hasta,base_id,inicio,quien,mandada,moneda,cambio)
      values($1,$2,$3,$4,$5,1,'borrador',$6,$7,$8,null,$9,now(),$10,null,$11,$12)`, [c.id, nd.id, destino, k.viaja, k.cuantos, JSON.stringify(k.items || []), k.sena_pct, k.no_incluye, k.id, quien, k.moneda || 'USD', accion || corto(nota) || `Cotizar ${destino} (antes ${d.nombre})`]);
    const ns = await q(`select nombre from destinos where caso_id=$1 and estado not in ('descartado','no_eligio') order by id`, [casoId]);
    await q(`update casos set etapa='para_cotizar', destino=$2, cotizando_por=null, cotizando_desde=null, prop_paso=null, prop_destino=null, prop_accion=null, actualizado=now() where id=$1`, [casoId, ns.map(x => x.nombre).join(' / ')]);
    await log(casoId, quien, `Cambió a ${destino}: se abre como destino nuevo para cotizar (arranca con los ítems de ${d.nombre} v${k.version}). ${d.nombre} queda guardado como "No le interesa", con su cotización.${nota ? '\nAjustes: ' + nota : ''}`);
    await q(`insert into avisos(caso_id,para,texto) values($1,current_date,$2)`, [casoId, (accion || `Cotizar ${destino} (antes ${d.nombre})${nota ? ': ' + nota : ''}`).slice(0, 500)]);
    return { d: nd, ver: 1 };
  }
  const ver = (await one('select coalesce(max(version),0)+1 v from cotizaciones where destino_id=$1', [k.destino_id])).v;
  await q(`insert into cotizaciones(caso_id,destino_id,viaje,viaja,cuantos,version,estado,items,sena_pct,no_incluye,valida_hasta,base_id,inicio,quien,mandada,moneda,cambio)
    values($1,$2,$3,$4,$5,$6,'borrador',$7,$8,$9,$10,$11,now(),$12,null,$13,$14)`, [c.id, k.destino_id, destino || k.viaje, k.viaja, k.cuantos, ver, JSON.stringify(k.items || []), k.sena_pct, k.no_incluye, recotizar ? null : k.valida_hasta, k.id, quien, k.moneda || 'USD', recotizar ? 'Cargar la tarifa nueva (cambió el precio)' : accion || corto(nota)]);
  await q(`update destinos set estado=$2 where id=$1`, [k.destino_id, recotizar ? 'recotizar' : 'cotizando']);
  await q(`update casos set etapa=$1, cotizando_por=$2, cotizando_desde=now(), prop_paso=null, prop_destino=null, prop_accion=null, actualizado=now() where id=$3`, [recotizar ? 'recotizar' : 'cotizando', quien === 'IA' ? null : quien, c.id]);
  await log(c.id, quien, recotizar ? `Dijo que sí a ${d?.nombre}, pero cambió el precio: se arma la v${ver} con la tarifa nueva. Pasa a Recotizar.`
    : `Pidió ajustes en ${d?.nombre}: se arma la v${ver}. Vuelve a Cotizando.${nota ? '\nAjustes: ' + nota : ''}`);
  if (nota) await q(`insert into avisos(caso_id,para,texto) values($1,current_date,$2)`, [c.id, (accion || `Recotizar ${d?.nombre || ''} con los ajustes: ${nota}`).slice(0, 500)]);
  return { d, ver };
}

// no le interesa por algo que no se puede ajustar: Perdido, con el motivo
async function perder(casoId, motivo, quien) {
  const c = await one('select * from casos where id=$1', [casoId]); if (!c || c.fase === 'baja') return;
  await q(`update casos set fase='baja', etapa='baja', baja_desde=$1, baja_etapa=$4, motivo_baja=$2, prop_paso=null, borrador=null, borrador_tipo=null, actualizado=now() where id=$3`, [c.fase, String(motivo).slice(0, 250), c.id, c.etapa]);
  await q('update avisos set hecho=true where caso_id=$1', [c.id]);
  await q(`update destinos set estado='descartado' where caso_id=$1 and estado not in ('eligio','no_eligio','descartado')`, [c.id]);
  await q(`update cotizaciones set estado='no_eligio' where caso_id=$1 and estado='mandada'`, [c.id]);
  await log(c.id, quien, `Perdido (${FASES[c.fase]?.nombre || c.fase}): ${motivo}.`);
}

// los mensajes que salen por tiempo (recordatorios, cierres): salen solos si el chat lo deja
// (WhatsApp e Instagram dejan escribir hasta 24 h después del último mensaje del cliente). Si no, quedan armados para Sol.
const CIERRES = { cierre: 'No contestó las preguntas', cierre_propuesta: 'No contestó la propuesta', sena: 'No pagó la seña (venció la tarifa)' };
async function salirSolo(casoId, texto, tipo, que, aviso) {
  const canales = require('./canales');
  const activo = (await one(`select valor from ajustes where clave='auto_preguntas'`))?.valor !== 'no';
  const sinBot = (await one('select sin_bot from casos where id=$1', [casoId]))?.sin_bot;
  const k = activo && !sinBot ? await canales.canalDe(casoId, { auto: true }).catch(() => null) : null;
  if (k?.puede) {
    try {
      await canales.enviar(casoId, texto, { auto: true });
      await log(casoId, 'CRM', `Salió solo por ${k.nombre}: ${que}.`);
      if (CIERRES[tipo]) await perder(casoId, CIERRES[tipo], 'CRM');
      return true;
    } catch (e) { await log(casoId, 'CRM', `No se pudo mandar solo ${que}: ${e.message}`); }
  }
  await q(`update casos set borrador=$1, borrador_tipo=$2, borrador_en=now() where id=$3`, [texto, tipo, casoId]);
  if (aviso) await q(`insert into avisos(caso_id,para,texto) values($1,current_date,$2)`, [casoId, aviso + (k && !k.ventana ? ' (pasaron más de 24 h desde su último mensaje: mandalo desde el celular)' : '')]);
  return false;
}

// 3.3 · llegó la seña (Sol la cargó o mandó el comprobante por el chat): pasa a Seña pagada y se le avisa
async function senaRecibida(casoId, quien) {
  const reglas = require('./reglas');
  const c = await one('select c.*, p.nombre from casos c join personas p on p.id=c.persona_id where c.id=$1', [casoId]);
  const k = await one(`select d.nombre from cotizaciones k left join destinos d on d.id=k.destino_id where k.caso_id=$1 and k.estado='aceptada' order by k.id desc limit 1`, [casoId]);
  const texto = reglas.completar((await reglas.mensajes()).sena_recibida, { nombre: reglas.primerNombre(c.nombre), destino: k?.nombre || c.destino || 'el viaje', saldo_hasta: reglas.saldoHasta(c.sale) });
  await salirSolo(casoId, texto, 'sena_recibida', 'el "recibimos tu seña"', null);
  await pedirDocs(casoId);
}
const viajan = c => (Number(c.adultos) || 0) + (Number(c.menores) || 0) || String(c.cuantos || '').match(/\d+/g)?.reduce((a, x) => a + Number(x), 0) || 1;
// 4.1 · con la seña: pasa a Cliente y se le pide la documentación de todos los que viajan (el titular y los acompañantes)
async function pedirDocs(casoId) {
  const reglas = require('./reglas');
  const c = await one('select c.*, p.nombre, p.whatsapp from casos c join personas p on p.id=c.persona_id where c.id=$1', [casoId]);
  if (!c || c.docs_pedidos_en) return;
  const ds = await q(`select * from destinos where caso_id=$1 and estado not in ('descartado','no_eligio')`, [casoId]);
  const telefono = !c.whatsapp ? ' Y un teléfono de contacto.' : '';
  const vt = ds.filter(d => d.visa_necesita).map(d => d.visa_tiene);
  const visa = vt.includes('tiene') || c.visa === 'tiene' ? ' Y una foto de la visa de cada uno (nos contaron que ya la tienen).' : vt.includes('tramitamos') || c.visa === 'tramitamos' ? ' Para la visa, que la tramitamos nosotros, con el pasaporte alcanza: si necesitamos algo más te avisamos.' : '';
  const n = viajan(c);
  const texto = reglas.completar((await reglas.mensajes()).pedir_docs, { nombre: reglas.primerNombre(c.nombre), destino: ds.find(d => d.estado === 'eligio')?.nombre || c.destino || 'tu viaje', telefono, visa, menores: +c.menores > 0 ? ' Como viajan menores, también la partida de nacimiento de cada uno y, si no viajan con ambos padres, la autorización de viaje.' : '' })
    + (n > 1 ? `\n\nSon ${n} pasajeros: necesitamos el pasaporte de cada uno (vos y ${n === 2 ? 'tu acompañante' : `tus ${n - 1} acompañantes`}).` : '');
  await q(`update casos set fase='venta', etapa='docs', docs_pedidos_en=now(), actualizado=now() where id=$1`, [casoId]);
  await log(casoId, 'CRM', `4.1 · Pasa a Cliente: se le pide la documentación de los ${n} pasajero${n > 1 ? 's' : ''}. Cuando llegue cada documento, la IA lo lee y arma el pasajero.`);
  // si el "recibimos tu seña" no pudo salir y quedó armado, van juntos (dos mensajes) para no pisarlo
  const antes = c.borrador_tipo === 'sena_recibida' && c.borrador ? c.borrador + '\n———\n' : '';
  await salirSolo(casoId, antes + texto, 'pedir_docs', antes ? 'el "recibimos tu seña" y el pedido de documentación' : 'el pedido de documentación', 'Pedirle la documentación de los pasajeros');
}
// después de cada documento (espera un poco por si manda varios juntos): ¿mandó todo?
const revisando = new Map();
function revisarDocs(casoId) {
  clearTimeout(revisando.get(casoId));
  revisando.set(casoId, setTimeout(() => { revisando.delete(casoId); chequearDocs(casoId).catch(e => console.error('Docs:', e.message)); }, Number(process.env.DOCS_ESPERA_MS) || 90e3));
}
async function chequearDocs(casoId, { desdeCRM = false } = {}) { // desdeCRM: los subió el equipo, no se le escribe al cliente
  const reglas = require('./reglas');
  const c = await one('select c.*, p.nombre from casos c join personas p on p.id=c.persona_id where c.id=$1', [casoId]);
  if (!c || c.fase !== 'venta' || c.etapa !== 'docs' || c.docs_ok_en) return;
  const n = viajan(c);
  const docs = await q(`select d.persona_id, d.legible, p.nombre from documentos d join personas p on p.id=d.persona_id where d.caso_id=$1 and d.tipo in ('Pasaporte','DNI')`, [casoId]);
  const ok = [...new Map(docs.filter(d => d.legible !== false).map(d => [d.persona_id, d])).values()];
  const malos = [...new Set(docs.filter(d => d.legible === false && !ok.some(o => o.persona_id === d.persona_id)).map(d => d.nombre))];
  const nombre = reglas.primerNombre(c.nombre), lista = a => a.length > 1 ? a.slice(0, -1).join(', ') + ' y ' + a[a.length - 1] : a.join(''), quien = lista(ok.map(d => reglas.primerNombre(d.nombre)));
  if (ok.length >= n && !malos.length) {
    await q(`update casos set docs_ok_en=now(), etapa='reservando', actualizado=now(), borrador=case when borrador_tipo in ('pedir_docs','docs_faltan') then null else borrador end, borrador_tipo=case when borrador_tipo in ('pedir_docs','docs_faltan') then null else borrador_tipo end where id=$1`, [casoId]); // el pedido de documentos ya no hace falta
    await log(casoId, 'CRM', `4.2 · Llegó la documentación de los ${n} pasajeros (${quien}). Pasa a Reservando.`);
    await q(`update avisos set hecho=true where caso_id=$1 and not hecho and texto ilike '%documentaci%'`, [casoId]);
    await q(`insert into avisos(caso_id,para,texto) values($1,current_date,$2)`, [casoId, `Ya está toda la documentación (${n} pasajeros): revisala en Pasajeros y reservá`]);
    if (!desdeCRM) await salirSolo(casoId, `¡Gracias, ${nombre}! 🙌 Ya tenemos la documentación de ${n > 1 ? `los ${n}` : 'todo'}. Arrancamos con las reservas y te vamos contando.`, 'docs_ok', 'el aviso de que llegó toda la documentación', null);
    return;
  }
  const faltan = Math.max(n - ok.length, 0);
  const partes = [];
  if (ok.length) partes.push(`Recibimos la de ${quien} ✅`);
  if (malos.length) partes.push(`La de ${lista(malos.map(x => reglas.primerNombre(x)))} no se lee bien: ¿nos mandás una foto más clara, con buena luz y sin reflejos?`);
  if (faltan) partes.push(`Nos falta${faltan > 1 ? 'n' : ''} ${faltan > 1 ? `las de ${faltan} pasajeros más` : 'la de 1 pasajero más'}.`);
  await log(casoId, 'CRM', `Documentación: ${ok.length} de ${n} pasajeros${malos.length ? `, no se lee la de ${malos.join(', ')}` : ''}.`);
  if (!desdeCRM) await salirSolo(casoId, `¡Gracias, ${nombre}! ${partes.join(' ')}`, 'docs_faltan', 'lo que falta de la documentación', null);
}

// el cliente mandó el comprobante por el chat estando en Falta la seña: se carga solo como seña y sigue el flujo
async function comprobanteSena(casoId, { monto = null, moneda = null, docId = null } = {}) {
  const c = await one('select * from casos where id=$1', [casoId]);
  if (!c || c.fase !== 'oportunidad' || !['le_intereso', 'falta_sena'].includes(c.etapa)) return false;
  if (await one(`select 1 from pagos where caso_id=$1 and que='Seña'`, [casoId])) return false;
  const k = await one(`select moneda from cotizaciones where caso_id=$1 and estado='aceptada' order by id desc limit 1`, [casoId]);
  const pg = await one(`insert into pagos(caso_id,que,monto,medio,moneda,comprobante) values($1,'Seña',$2,'Transferencia',$3,true) returning id`, [casoId, monto, ['USD', 'ARS'].includes(moneda) ? moneda : (k?.moneda || 'USD')]);
  if (docId) { const dd = await one('select mime, datos from documentos where id=$1', [docId]); if (dd?.datos) await q('insert into comprobantes(caso_id,pago_id,nombre,tipo,datos) values($1,$2,$3,$4,$5)', [casoId, pg.id, 'Comprobante del chat #' + docId, dd.mime || 'application/octet-stream', dd.datos]); }
  await q(`update casos set etapa='sena_pagada', borrador=null, borrador_tipo=null, actualizado=now() where id=$1`, [casoId]);
  await q(`update avisos set hecho=true where caso_id=$1 and not hecho and (texto ilike '%seña%' or texto ilike '%tarifa%' or texto ilike '%comprobante%')`, [casoId]);
  await log(casoId, 'IA', `Llegó la seña: mandó el comprobante por el chat${monto ? ` (${moneda || ''} ${monto})` : ''} y se cargó solo. Pasa a Seña pagada.`);
  // ¿el monto coincide con la seña pedida? si no, se carga igual pero Sol lo revisa
  { const kk = await one(`select * from cotizaciones where caso_id=$1 and estado='aceptada' order by id desc limit 1`, [casoId]), x = await cuentas(casoId);
    const sena = x.total && kk ? Math.round(x.total * (kk.sena_pct ?? 50) / 100) : null, mo = ['USD', 'ARS'].includes(moneda) ? moneda : x.mon;
    if (sena && monto && mo === x.mon && Math.abs(Number(monto) - sena) > sena * 0.05) await q(`insert into avisos(caso_id,para,texto) values($1,current_date,$2)`, [casoId, `El comprobante de la seña dice ${mo} ${Number(monto).toLocaleString('es-AR')} y la seña era ${mo} ${sena.toLocaleString('es-AR')}: revisalo`]); }
  await q(`insert into avisos(caso_id,para,texto) values($1,current_date,$2)`, [casoId, 'Llegó la seña (comprobante por el chat): chequear que se acreditó y empezar a reservar']);
  await senaRecibida(casoId, 'IA');
  return true;
}

// total del viaje y lo pagado (en la moneda de la cotización aceptada)
async function cuentas(casoId) {
  const c = await one('select * from casos where id=$1', [casoId]);
  const k = await one(`select * from cotizaciones where caso_id=$1 and estado='aceptada' order by id desc limit 1`, [casoId]);
  const mon = k?.moneda || 'USD', n = k?.pax || (Number(c?.adultos) || 0) + (Number(c?.menores) || 0) || String(c?.cuantos || '').match(/\d+/g)?.reduce((a, x) => a + Number(x), 0) || 1;
  const total = k?.precio_pp ? Math.round(k.precio_pp * n) : null;
  const enMon = p => (p.moneda || 'USD') === mon ? Number(p.monto) || 0 : p.tipo_cambio ? (mon === 'USD' ? Number(p.monto) / Number(p.tipo_cambio) : Number(p.monto) * Number(p.tipo_cambio)) : 0;
  const pagado = (await q('select * from pagos where caso_id=$1', [casoId])).reduce((a, p) => a + enMon(p), 0);
  return { c, mon, total, pagado, falta: total ? Math.max(0, total - pagado) : null };
}
// el saldo puede ser en cuotas: solo cuando se completa el total pasa de Saldo a Pre-viaje (y el último pago queda como "Saldo")
async function saldoCompleto(casoId, quien, pagoId = null) {
  const x = await cuentas(casoId), fmt = v => `${x.mon} ${Math.round(v).toLocaleString('es-AR')}`;
  if (!x.total || x.falta >= 1) { if (pagoId) await log(casoId, quien, `Cuota del saldo cargada.${x.total ? ` Pagó ${fmt(x.pagado)} de ${fmt(x.total)}: falta ${fmt(x.falta)}.` : ''}`); return false; }
  if (pagoId) await q(`update pagos set que='Saldo' where id=$1`, [pagoId]);
  await q(`update avisos set hecho=true where caso_id=$1 and not hecho and texto ilike '%saldo%' and texto not ilike 'Llegó%'`, [casoId]);
  if (x.c.fase === 'venta' && x.c.etapa === 'saldo') {
    await q(`update casos set etapa='previaje', actualizado=now() where id=$1`, [casoId]);
    await log(casoId, quien, `Pagó todo (${fmt(x.total)}). Pasa a Pre-viaje.`);
  }
  return true;
}

// el cliente ya es Cliente (venta) y manda un comprobante por el chat: se carga solo como pago, con el comprobante adjunto.
// Si con eso completa el total y está en Saldo, pasa a Pre-viaje.
async function comprobantePago(casoId, { monto = null, moneda = null, docId = null } = {}) {
  const c = await one('select * from casos where id=$1', [casoId]);
  if (!c || c.fase !== 'venta' || !monto) return false;
  const nom = 'Comprobante del chat #' + (docId || '');
  if (docId && await one('select 1 from comprobantes where caso_id=$1 and nombre=$2', [casoId, nom])) return true;
  const { mon } = await cuentas(casoId), mo = ['USD', 'ARS'].includes(moneda) ? moneda : mon;
  const pago = await one(`insert into pagos(caso_id,que,monto,medio,moneda,comprobante) values($1,'Pago',$2,'Transferencia',$3,true) returning id`, [casoId, monto, mo]);
  if (docId) { const d = await one('select mime, datos from documentos where id=$1', [docId]); if (d?.datos) await q('insert into comprobantes(caso_id,pago_id,nombre,tipo,datos) values($1,$2,$3,$4,$5)', [casoId, pago.id, nom, d.mime || 'application/octet-stream', d.datos]); }
  await log(casoId, 'IA', `Mandó un comprobante por el chat (${mo} ${Number(monto).toLocaleString('es-AR')}) y se cargó solo.${mo !== mon ? ' Está en otra moneda: cargale el tipo de cambio.' : ''}`);
  await q(`update avisos set hecho=true where caso_id=$1 and not hecho and texto ilike '%comprobante%'`, [casoId]);
  const todo = await saldoCompleto(casoId, 'IA', pago.id);
  await q(`insert into avisos(caso_id,para,texto) values($1,current_date,$2)`, [casoId, todo && c.etapa === 'saldo' ? 'Pagó todo (comprobante por el chat): chequeá que se acreditó y mandale la documentación de viaje' : `Llegó un pago por el chat (${mo} ${Number(monto).toLocaleString('es-AR')}): chequeá que se acreditó`]);
  return true;
}

module.exports = { comprobantePago, cuentas, saldoCompleto, convertir, reabrir, perder, salirSolo, senaRecibida, comprobanteSena, pedirDocs, revisarDocs, chequearDocs };
