// Lo que pasa solo después del "sí" (weekly con Sol, 24/11):
// - Seña que no llega: el día después de que vence la tarifa, queda armado UN mensaje; al mandarlo, la consulta se cierra (27/11).
// - 1 día antes de que venza la tarifa sin seña: queda armado un recordatorio (1/12).
// - Saldo (vence 30 días antes de la salida): un recordatorio un mes antes de que venza y otro una semana antes (1/12).
// Si el cliente contestó por WhatsApp y no quedó en el CRM, cuenta como que no contestó (deja de pasar cuando WhatsApp esté conectado).
const { q, one } = require('./db');
const reglas = require('./reglas');
const { salirSolo } = require('./respuestas');

const ESPERA_SENA_DIAS = 3;
const anotar = (casoId, texto) => q('insert into actividad(caso_id,quien,texto) values($1,$2,$3)', [casoId, 'CRM', texto]);

async function revisarSena() {
  const M = await reglas.mensajes();
  // 3.2 · venció la tarifa de la cotización aceptada y la seña no llegó: queda armado el mensaje; al mandarlo, se cierra
  const rs = await q(`select c.id, c.destino, p.nombre, d.nombre dnombre from casos c join personas p on p.id=c.persona_id
    join lateral (select * from cotizaciones where caso_id=c.id and estado='aceptada' order by id desc limit 1) k on true
    left join destinos d on d.id=k.destino_id
    where c.fase='oportunidad' and c.etapa in ('le_intereso','falta_sena') and c.borrador is null
      and k.valida_hasta < (now() at time zone 'America/Argentina/Buenos_Aires')::date
      and not exists (select 1 from pagos g where g.caso_id=c.id and g.que='Seña')
      and not exists (select 1 from actividad a where a.caso_id=c.id and a.texto like '3.2%')`);
  // si mandó un comprobante o escribió algo después de los datos de la seña, no se cierra solo: lo ve Sol
  const ojo = async id => one(`select (exists (select 1 from documentos where caso_id=c.id and tipo='Comprobante')) comp,
      (exists (select 1 from mensajes m where m.caso_id=c.id and m.entrante and m.creado > coalesce(c.datos_sena_en, c.actualizado))) escribio
    from casos c where c.id=$1`, [id]);
  for (const r of rs) {
    const texto = reglas.completar(M.sena, { nombre: reglas.primerNombre(r.nombre), destino: r.dnombre || r.destino || 'el viaje' });
    const o = await ojo(r.id);
    if (o?.comp || o?.escribio) {
      await q(`update casos set borrador=$1, borrador_tipo='sena', borrador_en=now(), sena_seguimiento_en=now() where id=$2`, [texto, r.id]);
      await q(`insert into avisos(caso_id,para,texto) values($1,current_date,$2)`, [r.id, o.comp ? 'Venció la tarifa, pero mandó un comprobante: fijate si pagó la seña antes de cerrar' : 'Venció la tarifa y escribió después de los datos de la seña: fijate qué dijo antes de cerrar']);
      await anotar(r.id, '3.2 · Venció la tarifa sin seña cargada, pero ' + (o.comp ? 'mandó un comprobante' : 'escribió algo') + ': no se cierra solo. Quedó armado el mensaje por si corresponde.');
      continue;
    }
    await q(`update casos set sena_seguimiento_en=now() where id=$1`, [r.id]);
    await anotar(r.id, '3.2 · Venció la tarifa sin seña: se le manda el último mensaje y la consulta se cierra.');
    await salirSolo(r.id, texto, 'sena', 'el cierre por seña vencida', 'Venció la tarifa y no llegó la seña: mandarle el mensaje y se cierra');
  }
}

// 3.1 · mañana vence la tarifa y la seña no llegó: queda armado el recordatorio para que no se cuelguen
async function revisarVenceManana() {
  const M = await reglas.mensajes();
  const rs = await q(`select c.id, c.destino, p.nombre, d.nombre dnombre from casos c join personas p on p.id=c.persona_id
    join lateral (select * from cotizaciones where caso_id=c.id and estado='aceptada' order by id desc limit 1) k on true
    left join destinos d on d.id=k.destino_id
    where c.fase='oportunidad' and c.etapa='falta_sena' and c.borrador is null
      and k.valida_hasta = (now() at time zone 'America/Argentina/Buenos_Aires')::date + 1
      and not exists (select 1 from pagos g where g.caso_id=c.id and g.que='Seña')
      and not exists (select 1 from actividad a where a.caso_id=c.id and a.texto like '3.1 · Mañana vence%')
      and not exists (select 1 from documentos dc where dc.caso_id=c.id and dc.tipo='Comprobante')`);
  for (const r of rs) {
    const texto = reglas.completar(M.vence_manana, { nombre: reglas.primerNombre(r.nombre), destino: r.dnombre || r.destino || 'el viaje' });
    await anotar(r.id, '3.1 · Mañana vence la tarifa sin seña: se le recuerda.');
    await salirSolo(r.id, texto, 'vence', 'el recordatorio de que mañana vence la tarifa', 'Mañana vence la tarifa y no llegó la seña: mandarle el recordatorio');
  }
}

async function revisarSaldos() {
  const M = await reglas.mensajes();
  const rs = await q(`select c.id, c.destino, c.sale, p.nombre, (c.sale - current_date) faltan,
      exists (select 1 from actividad a where a.caso_id=c.id and a.texto like 'Saldo 2 meses%') hecho60,
      exists (select 1 from actividad a where a.caso_id=c.id and (a.texto like 'Saldo 1 mes%' or a.texto like 'Saldo 1 semana%')) hecho30
    from casos c join personas p on p.id=c.persona_id
    where c.fase='venta' and c.etapa in ('pedir_docs','docs','reservando','saldo') and c.sale is not null and c.sale - current_date <= 60 and c.sale >= current_date`);
  for (const r of rs) {
    const v = { nombre: reglas.primerNombre(r.nombre), destino: r.destino || 'el viaje', saldo_hasta: reglas.saldoHasta(r.sale) };
    if (r.faltan <= 37 && !r.hecho30) {
      await anotar(r.id, 'Saldo 1 semana antes de que venza: se le recuerda.');
      await salirSolo(r.id, reglas.completar(M.saldo_30, v), 'saldo', 'el recordatorio del saldo', 'Falta 1 semana para que venza el saldo: recordárselo');
    } else if (r.faltan > 37 && !r.hecho60) {
      await anotar(r.id, 'Saldo 2 meses antes: se le recuerda.');
      await salirSolo(r.id, reglas.completar(M.saldo_60, v), 'saldo', 'el recordatorio del saldo', 'Falta 1 mes para que venza el saldo: recordárselo');
    }
  }
}

const revisar = () => revisarSena().then(revisarVenceManana).then(revisarSaldos).then(() => require('./viaje').revisar());
module.exports = { revisar, revisarSena, revisarSaldos, ESPERA_SENA_DIAS };
