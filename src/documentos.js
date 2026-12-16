// Documentos que el cliente manda por el chat (WhatsApp o Instagram) cuando ya es Oportunidad o Cliente:
// se guardan solos en el CRM y la IA los lee (pasaporte, DNI, visa…): crea o completa al pasajero con nombre,
// número, nacimiento y vencimiento, y deja el documento colgado de esa persona. Todo queda anotado en la actividad.
const { q, one } = require('./db');

const TIPOS = ['Pasaporte', 'DNI', 'Visa', 'Partida de nacimiento', 'Autorización de viaje (menores)', 'Certificado de vacunas', 'Comprobante', 'Otro'];
const anotar = (casoId, texto) => q('insert into actividad(caso_id,quien,texto) values($1,$2,$3)', [casoId, 'IA', texto]);
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const fechaOk = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? v : null;

let cola = Promise.resolve();
const enCola = f => (cola = cola.then(f).catch(e => console.error('Documentos:', e.message)));

// mensaje con un adjunto: si la consulta está en Oportunidad o Cliente, se baja y se lee
function recibido({ mid, mime, nombre, bajar }) {
  enCola(async () => {
    if (!/^image\/(jpeg|png|webp|gif)|^application\/pdf/.test(mime || '')) return;
    const m = await one('select m.id, m.caso_id, c.fase from mensajes m join casos c on c.id=m.caso_id where m.mid=$1', [mid]);
    if (!m || !['oportunidad', 'venta'].includes(m.fase)) return;
    const buf = await bajar();
    if (!buf || !buf.length || buf.length > 10e6) return;
    if (buf.mime && /^image\/(jpeg|png|webp|gif)|^application\/pdf/.test(buf.mime)) mime = buf.mime.split(';')[0];
    const d = await one(`insert into documentos(caso_id,tipo,nombre,mime,datos) values($1,'Sin revisar',$2,$3,$4) returning id`, [m.caso_id, String(nombre || (mime.includes('pdf') ? 'documento.pdf' : 'foto.jpg')).slice(0, 200), mime, buf]);
    await q('update mensajes set documento_id=$1 where id=$2', [d.id, m.id]);
    await anotar(m.caso_id, 'Llegó un archivo por el chat: quedó guardado en Documentos.');
    await leer(d.id).catch(e => anotar(m.caso_id, 'La IA no pudo leer el archivo: ' + e.message));
  });
}

// '2.433' o '2.433,50' (como se escribe acá) o 2433.5 → número
const montoDe = v => { if (typeof v === 'number') return v || null; let t = String(v ?? '').replace(/[^\d.,]/g, ''); if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, '').replace(',', '.'); else t = t.replace(',', '.'); return Number(t) || null; };
async function leer(docId, { persona: forzada = null, desdeCRM = false } = {}) { // forzada: se subió desde la ficha de una persona
  const ia = require('./ia');
  if (!ia.hayIA()) return;
  const d = await one('select * from documentos where id=$1', [docId]); if (!d) return;
  const archivo = d.mime === 'application/pdf'
    ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: d.datos.toString('base64') } }
    : { type: 'image', source: { type: 'base64', media_type: d.mime, data: d.datos.toString('base64') } };
  const r = await ia.preguntarIA([archivo, { type: 'text', text: `Es un archivo que un cliente de una agencia de viajes mandó por chat. Decí qué es y, si es un documento de identidad o de viaje, copiá los datos tal como figuran. No inventes nada: lo que no se lee, null. Devolvé SOLO un JSON:
{"tipo": uno de ${JSON.stringify(TIPOS)},
 "nombre": nombres de la persona como figuran, "apellido": apellidos como figuran,
 "numero": número del documento (si es pasaporte, el número de pasaporte; si es visa, el número de visa), "dni": el número de DNI si figura (el pasaporte argentino lo trae como "documento" o "personal number"), "nacimiento": "AAAA-MM-DD", "emision": "AAAA-MM-DD" (fecha de emisión), "vencimiento": "AAAA-MM-DD",
 "nacionalidad": texto, "pais_visa": si es una visa, de qué país,
 "monto": si es un comprobante de pago, el importe transferido como número (sin símbolos), "moneda": si es un comprobante, "USD" o "ARS",
 "legible": true si se lee bien; false si está borroso, cortado o no se ven los datos}` }], 800);
  const tipo = TIPOS.includes(r?.tipo) ? r.tipo : 'Otro';
  const nombre = [r?.nombre, r?.apellido].filter(x => x && String(x).trim()).join(' ').trim();
  let persona = null;
  if (forzada && !['Comprobante', 'Otro'].includes(tipo)) persona = await one('select * from personas where id=$1', [forzada]);
  if (persona) {
    const t40 = v => v ? String(v).replace(/\s+/g, '').slice(0, 40) : null;
    if (tipo === 'Pasaporte') await q('update personas set pasaporte=coalesce($1,pasaporte), pasaporte_vence=coalesce($2,pasaporte_vence), dni=coalesce(dni,$3), nacimiento=coalesce(nacimiento,$4) where id=$5', [t40(r.numero), fechaOk(r.vencimiento), t40(r.dni), fechaOk(r.nacimiento), persona.id]);
    if (tipo === 'DNI') await q('update personas set dni=coalesce($1,dni), dni_vence=coalesce($2,dni_vence), nacimiento=coalesce(nacimiento,$3) where id=$4', [t40(r.numero || r.dni), fechaOk(r.vencimiento), fechaOk(r.nacimiento), persona.id]);
    if (tipo === 'Visa') await q('update personas set visa_numero=coalesce($1,visa_numero), visa_emision=coalesce($2,visa_emision), visa_vence=coalesce($3,visa_vence) where id=$4', [t40(r.numero), fechaOk(r.emision), fechaOk(r.vencimiento), persona.id]);
    if (d.caso_id) await q('insert into caso_pasajeros(caso_id,persona_id) values($1,$2) on conflict do nothing', [d.caso_id, persona.id]);
  } else if (nombre && d.caso_id && !['Comprobante', 'Otro'].includes(tipo)) {
    // ¿ya es pasajero de este viaje? por número o por nombre; si no, se crea y se suma al viaje
    const ps = await q('select p.* from caso_pasajeros cp join personas p on p.id=cp.persona_id where cp.caso_id=$1', [d.caso_id]);
    const titular = await one('select p.* from casos c join personas p on p.id=c.persona_id where c.id=$1', [d.caso_id]);
    const n = norm(nombre), parecido = p => { const a = norm(p.nombre).split(' '), b = n.split(' '); return a.filter(x => x.length > 2 && b.includes(x)).length >= 2; };
    persona = ps.find(p => r.numero && norm(p.documento) === norm(r.numero)) || ps.find(parecido) || (parecido(titular) ? titular : null);
    if (!persona) persona = await one(`insert into personas(nombre,origen) values($1,'Pasajero') returning *`, [nombre]);
    await q('insert into caso_pasajeros(caso_id,persona_id) values($1,$2) on conflict do nothing', [d.caso_id, persona.id]);
    const t40 = v => v ? String(v).replace(/\s+/g, '').slice(0, 40) : null;
    // los datos quedan en la persona, listos para copiar al reservar
    if (tipo === 'Pasaporte') await q('update personas set pasaporte=coalesce($1,pasaporte), pasaporte_vence=coalesce($2,pasaporte_vence), dni=coalesce(dni,$3) where id=$4', [t40(r.numero), fechaOk(r.vencimiento), t40(r.dni), persona.id]);
    if (tipo === 'DNI') await q('update personas set dni=coalesce($1,dni), dni_vence=coalesce($2,dni_vence) where id=$3', [t40(r.numero || r.dni), fechaOk(r.vencimiento), persona.id]);
    if (tipo === 'Visa') await q('update personas set visa_numero=coalesce($1,visa_numero), visa_emision=coalesce($2,visa_emision), visa_vence=coalesce($3,visa_vence) where id=$4', [t40(r.numero), fechaOk(r.emision), fechaOk(r.vencimiento), persona.id]);
    if (['Pasaporte', 'DNI'].includes(tipo)) {
      await q(`update personas set nacimiento=coalesce(nacimiento,$1), documento=coalesce(documento,$2) where id=$3`, [fechaOk(r.nacimiento), r.numero ? String(r.numero).slice(0, 40) : null, persona.id]);
      // como figura en el documento: el de un pasajero, siempre; el del titular (viene del perfil de WhatsApp o Instagram), si el documento lo completa
      const completa = norm(persona.nombre).split(' ').filter(x => x.length > 2).every(w => n.split(' ').includes(w));
      if ((persona.origen === 'Pasajero' || completa) && norm(persona.nombre) !== n) await q('update personas set nombre=$1 where id=$2', [nombre, persona.id]);
    }
  }
  await q('update documentos set tipo=$1, persona_id=$2, vence=$3, legible=$5 where id=$4', [tipo, persona?.id || null, fechaOk(r?.vencimiento), d.id, r?.legible === false ? false : true]);
  if (persona && d.caso_id && ['Pasaporte', 'DNI'].includes(tipo)) { if (desdeCRM) await require('./respuestas').chequearDocs(d.caso_id, { desdeCRM: true }); else require('./respuestas').revisarDocs(d.caso_id); } // ¿ya están los de todos?
  if (!d.caso_id) return r;
  if (tipo === 'Comprobante' && !await require('./respuestas').comprobanteSena(d.caso_id, { monto: montoDe(r?.monto), moneda: r?.moneda, docId: d.id }) && !await require('./respuestas').comprobantePago(d.caso_id, { monto: montoDe(r?.monto), moneda: r?.moneda, docId: d.id }))
    await q(`insert into avisos(caso_id,para,texto) values($1,current_date,$2)`, [d.caso_id, 'Llegó un comprobante de pago por el chat: revisalo y cargá el pago']);
  const datos = [r?.numero && 'n° ' + r.numero, r?.dni && tipo !== 'DNI' && 'DNI ' + r.dni, fechaOk(r?.nacimiento) && 'nació ' + r.nacimiento, fechaOk(r?.vencimiento) && 'vence ' + r.vencimiento, r?.pais_visa && 'visa de ' + r.pais_visa].filter(Boolean).join(', ');
  await anotar(d.caso_id, persona
    ? `La IA leyó ${tipo === 'DNI' ? 'el DNI' : tipo === 'Pasaporte' ? 'el pasaporte' : 'el documento (' + tipo.toLowerCase() + ')'} de ${nombre}${datos ? ': ' + datos : ''}. Quedó cargado en el pasajero.${r?.legible === false ? ' Ojo: no se lee del todo bien, revisalo.' : ''}`
    : tipo === 'Comprobante' ? 'La IA ve un comprobante de pago en el chat.' : `La IA no ve un documento de un pasajero en el archivo (${tipo.toLowerCase()}). Quedó guardado en Documentos.`);
  // vence antes de volver (o en menos de 6 meses después de la vuelta): aviso
  if (persona && tipo === 'Pasaporte' && fechaOk(r?.vencimiento)) {
    const c = await one('select vuelve, sale from casos where id=$1', [d.caso_id]);
    const ref = c?.vuelve || c?.sale;
    if (ref && new Date(r.vencimiento) < new Date(new Date(ref).getTime() + 182 * 864e5))
      await q(`insert into avisos(caso_id,para,texto) values($1,current_date,$2)`, [d.caso_id, `El pasaporte de ${nombre} vence el ${r.vencimiento}: tiene que tener 6 meses de vigencia después de la vuelta`]);
  }
}

module.exports = { recibido, leer, TIPOS };
