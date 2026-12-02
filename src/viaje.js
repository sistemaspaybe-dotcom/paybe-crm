// Del pre-viaje a la vuelta (feedback de la demo con Sol, 1/12):
// - Vuelos con aerolínea, localizador y hora: cuando se abre el check-in (48 h antes, o lo que pida la aerolínea) aparece una alerta
//   bien visible en Inicio con apellido, localizador y aerolínea. Sol hace el check-in, sube las tarjetas y se las manda con un clic.
// - Check-in de ida y de vuelta son etapas; los vuelos del medio son alertas sueltas.
// - Durante el viaje (día 3-4, más en viajes largos) queda armado el "¿cómo viene todo?".
// - 3 días después de volver queda armada la encuesta (0 a 10): si es buena, pide la reseña en Google Maps; si no, agradece.
const crypto = require('crypto');
const { q, one } = require('./db');
const reglas = require('./reglas');
const canales = require('./canales');
const { esc } = require('./views');

const TRAMOS = { ida: 'Ida', intermedio: 'Vuelo intermedio', vuelta: 'Vuelta' };
const anotar = (casoId, texto, quien = 'CRM') => q('insert into actividad(caso_id,quien,texto) values($1,$2,$3)', [casoId, quien, texto]);
const base = () => process.env.PUBLIC_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? 'https://' + process.env.RAILWAY_PUBLIC_DOMAIN : 'http://localhost:' + (process.env.PORT || 3000));
const hoyAR = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' });
const cuando = d => d ? new Date(d).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
const abre = v => v.sale ? new Date(new Date(v.sale).getTime() - (v.horas || 48) * 3600e3) : null;
const falta = d => { const h = Math.round((new Date(d) - Date.now()) / 3600e3); return h >= 48 ? `${Math.round(h / 24)} días` : h > 1 ? `${h} horas` : 'horas'; };

// apellidos de los pasajeros del viaje (como en el pasaporte), para la alerta
async function apellidos(casoId) {
  const ps = await q(`select p.nombre from caso_pasajeros cp join personas p on p.id=cp.persona_id where cp.caso_id=$1 order by cp.creado`, [casoId]);
  const ns = ps.length ? ps.map(p => p.nombre) : [(await one('select p.nombre from casos c join personas p on p.id=c.persona_id where c.id=$1', [casoId]))?.nombre];
  return ns.filter(Boolean).map(n => String(n).replace(/^@/, '').trim().split(/\s+/).slice(1).join(' ').toUpperCase() || String(n).toUpperCase()).join(', ');
}
const textoAlerta = v => `✈️ Check-in ${TRAMOS[v.tramo].toLowerCase()}: ${v.apellidos || '—'} · localizador ${v.localizador || '—'} · ${[v.aerolinea, v.numero].filter(Boolean).join(' ') || 'aerolínea sin cargar'} · sale ${cuando(v.sale)}`;

async function revisar() {
  const M = await reglas.mensajes();
  // 1 · se abrió el check-in: alerta + la etapa pasa a Check-in ida / vuelta
  const vs = await q(`select v.*, c.etapa, c.fase from vuelos v join casos c on c.id=v.caso_id
    where v.hecho_en is null and v.aviso_en is null and v.sale is not null and now() >= v.sale - make_interval(hours => coalesce(v.horas, 48)) and v.sale > now() - interval '12 hours' and c.fase='venta'`);
  for (const v of vs) {
    v.apellidos = v.apellidos || await apellidos(v.caso_id);
    await q(`insert into avisos(caso_id,para,texto) values($1,current_date,$2)`, [v.caso_id, textoAlerta(v)]);
    await q('update vuelos set aviso_en=now() where id=$1', [v.id]);
    const a = v.tramo === 'ida' && ['saldo', 'previaje'].includes(v.etapa) ? 'checkin_ida' : v.tramo === 'vuelta' && v.etapa === 'viaja' ? 'checkin_vuelta' : null;
    if (a) await q(`update casos set etapa=$1, actualizado=now() where id=$2`, [a, v.caso_id]);
    await anotar(v.caso_id, `Se abrió el check-in (${TRAMOS[v.tramo].toLowerCase()}): hay que hacerlo y mandarle las tarjetas.${a ? ' Pasa a ' + (a === 'checkin_ida' ? 'Check-in ida.' : 'Check-in vuelta.') : ''}`);
  }
  // 2 · las fechas mueven las etapas: el día que salen, Viajando; pasada la vuelta, Volvieron
  for (const c of await q(`select id from casos where fase='venta' and etapa in ('previaje','checkin_ida') and sale is not null and sale <= $1::date`, [hoyAR()])) {
    await q(`update casos set etapa='viaja', actualizado=now() where id=$1`, [c.id]); await anotar(c.id, 'Salieron de viaje (por la fecha de salida). Pasa a Viajando.');
  }
  for (const c of await q(`select id from casos where fase='venta' and etapa in ('viaja','checkin_vuelta') and vuelve is not null and vuelve < $1::date`, [hoyAR()])) {
    await q(`update casos set etapa='fin', actualizado=now() where id=$1`, [c.id]); await anotar(c.id, 'Volvieron (por la fecha de vuelta). A los 3 días queda armada la encuesta.');
  }
  // 3 · durante el viaje: el día 3-4 (en viajes largos, más o menos al 30%) queda armado el "¿cómo viene todo?"
  const viajando = await q(`select c.id, c.sale, c.vuelve, c.destino, p.nombre from casos c join personas p on p.id=c.persona_id
    where c.fase='venta' and c.etapa in ('viaja','checkin_vuelta') and c.sale is not null and c.borrador is null
      and not exists (select 1 from actividad a where a.caso_id=c.id and a.texto like '5.3%')`);
  for (const c of viajando) {
    const dias = c.vuelve ? Math.round((new Date(c.vuelve) - new Date(c.sale)) / 864e5) : 10;
    const dia = dias <= 5 ? 2 : Math.max(3, Math.round(dias * 0.3));
    if (new Date(hoyAR() + 'T12:00:00Z') < new Date(new Date(c.sale).getTime() + dia * 864e5)) continue;
    const texto = reglas.completar(M.viajando, { nombre: reglas.primerNombre(c.nombre), destino: c.destino || 'el viaje' });
    await q(`update casos set borrador=$1, borrador_tipo='viajando', borrador_en=now() where id=$2`, [texto, c.id]);
    await q(`insert into avisos(caso_id,para,texto) values($1,current_date,$2)`, [c.id, 'Están de viaje: preguntarles cómo viene todo']);
    await anotar(c.id, `5.3 · Día ${dia} del viaje: quedó armado el mensaje para preguntarles cómo viene todo.`);
  }
  // 4 · 3 días después de volver: la encuesta
  const volvieron = await q(`select c.id, c.destino, c.encuesta_token, p.nombre from casos c join personas p on p.id=c.persona_id
    where c.fase='venta' and c.etapa='fin' and c.vuelve is not null and c.vuelve + 3 <= $1::date and c.borrador is null and c.nps is null
      and not exists (select 1 from actividad a where a.caso_id=c.id and a.texto like '6.1%')`, [hoyAR()]);
  for (const c of volvieron) {
    const token = c.encuesta_token || crypto.randomBytes(10).toString('hex');
    if (!c.encuesta_token) await q('update casos set encuesta_token=$1 where id=$2', [token, c.id]);
    const texto = reglas.completar(M.encuesta, { nombre: reglas.primerNombre(c.nombre), destino: c.destino || 'el viaje', link: `${base()}/e/${token}` });
    await q(`update casos set borrador=$1, borrador_tipo='encuesta', borrador_en=now() where id=$2`, [texto, c.id]);
    await q(`insert into avisos(caso_id,para,texto) values($1,current_date,$2)`, [c.id, 'Volvieron hace 3 días: mandarles la encuesta']);
    await anotar(c.id, '6.1 · Pasaron 3 días de la vuelta: quedó armada la encuesta.');
  }
}

// la tarjeta de vuelos en la ficha de la venta
async function tarjeta(c, chat) {
  const vs = await q('select * from vuelos where caso_id=$1 order by sale nulls last, id', [c.id]);
  const docs = vs.length ? await q('select id, vuelo_id, nombre from documentos where vuelo_id = any($1::int[]) order by id', [vs.map(v => v.id)]) : [];
  const M = await reglas.mensajes(), ap = await apellidos(c.id), wa = String(c.whatsapp || '').replace(/\D/g, '');
  const ahora = Date.now();
  const fila = v => {
    const a = abre(v), abierto = a && a <= ahora && !v.hecho_en, tj = docs.filter(d => d.vuelo_id === v.id);
    const estado = v.hecho_en ? `<span class="chip ve">✓ Check-in hecho</span>` : abierto ? `<span class="chip" style="background:#B84A53;color:#fff">⚠️ Hacer el check-in ahora</span>` : a ? `<span class="chip op">Check-in desde ${cuando(a)}</span>` : '<span class="chip op">Falta la fecha</span>';
    const clave = v.tramo === 'ida' ? 'checkin_ida' : v.tramo === 'vuelta' ? 'checkin_vuelta' : 'checkin_tramo';
    const texto = reglas.completar(M[clave], { nombre: reglas.primerNombre(c.nombre), destino: c.destino || 'el viaje', falta: v.sale ? falta(v.sale) : 'poco', tramo: [v.aerolinea, v.numero].filter(Boolean).join(' ') || TRAMOS[v.tramo].toLowerCase(), link: `${base()}/t/${v.token}` });
    return `<div style="border:1px solid ${abierto ? '#B84A53' : '#F0E6E1'};border-width:${abierto ? 2 : 1}px;border-radius:12px;padding:12px;margin-top:10px">
      <div class=row style="justify-content:space-between;gap:8px;flex-wrap:wrap"><div><b>${TRAMOS[v.tramo]}</b> · ${esc([v.aerolinea, v.numero].filter(Boolean).join(' ') || 'aerolínea sin cargar')} · sale ${cuando(v.sale)}<div class=mut style="font-size:13px">Pasajeros: <b>${esc(v.apellidos || ap || '—')}</b> · Localizador: <b>${esc(v.localizador || '—')}</b> · el check-in abre ${v.horas || 48} h antes</div></div>${estado}</div>
      <div class=row style="gap:6px;margin-top:8px;flex-wrap:wrap">${tj.map(d => `<a class="chip ve" target=_blank rel=noopener href="/documento/${d.id}">🎫 ${esc(d.nombre)}</a>`).join('')}
        <form method=post action=/vuelo/${v.id}/tarjeta class=row style="gap:6px;flex-wrap:wrap"><input type=file accept="application/pdf,image/*" multiple style="max-width:240px" onchange="const fs=[...this.files],fm=this.form;if(!fs.length)return;if(fs.some(f=>f.size>10e6)){alert('Algún archivo pesa más de 10 MB');this.value='';return}Promise.all(fs.map(f=>new Promise(r=>{const x=new FileReader();x.onload=()=>r({n:f.name,t:f.type||'application/octet-stream',b:String(x.result).split(',')[1]});x.readAsDataURL(f)}))).then(a=>{fm.archivos.value=JSON.stringify(a);fm.submit()})"><input type=hidden name=archivos><span class=mut style="font-size:13px">Subí las tarjetas de embarque</span></form></div>
      ${v.hecho_en ? `<p class=mut style="margin-top:6px;font-size:13px">Hecho por ${esc(v.hecho_por || 'el equipo')} · ${cuando(v.hecho_en)}</p>` : `<form method=post action=/vuelo/${v.id}/hecho style="margin-top:8px"><textarea name=texto id=msg_v${v.id} rows=4>${esc(texto)}</textarea>
        <div class=row style="gap:8px;margin-top:6px;flex-wrap:wrap">${chat?.puede ? `<button class="p" name=enviar value=1 ${tj.length ? '' : 'onclick="return confirm(\'Todavía no subiste las tarjetas. ¿Mandar igual?\')"'}>Mandar por ${chat.nombre} y marcar hecho</button>` : ''}${wa ? `<a class=btn target=_blank rel=noopener href="#" onclick="this.href='https://wa.me/${wa}?text='+encodeURIComponent(document.getElementById('msg_v${v.id}').value)">Abrir WhatsApp con el mensaje ↗</a>` : ''}<button type=button onclick="navigator.clipboard.writeText(document.getElementById('msg_v${v.id}').value);this.textContent='Copiado ✓'">Copiar</button><button class="${chat?.puede ? '' : 'g'}">Check-in hecho ✓</button></div></form>`}
      <form method=post action=/vuelo/${v.id}/borrar onsubmit="return confirm('¿Borrar este vuelo?')" style="margin-top:6px"><button style="font-size:12px;padding:3px 10px">Borrar vuelo</button></form></div>`;
  };
  const reservaAerea = await one(`select codigo from reservas where caso_id=$1 and codigo is not null and servicio ~* '(a[ée]reo|vuelo|pasaje)' order by id limit 1`, [c.id]);
  return `<div class="card" id=vuelos><div class="row" style="justify-content:space-between"><h2 style="margin:0">✈️ Vuelos y check-in</h2><span class="chip ${vs.some(v => !v.hecho_en && abre(v) && abre(v) <= ahora) ? 'op' : 've'}">${vs.filter(v => v.hecho_en).length} de ${vs.length} hechos</span></div>
    <p class=mut style="margin-top:6px">Cargá cada vuelo (ida, los del medio y la vuelta). Cuando se abre el check-in te aparece la alerta en Inicio con apellido, localizador y aerolínea.</p>
    ${vs.map(fila).join('')}
    <form method=post action=/caso/${c.id}/vuelo class="f" style="margin-top:12px;border-top:1px solid #F0E6E1;padding-top:12px">
      <div><label>Tramo</label><select name=tramo>${Object.entries(TRAMOS).map(([k, t]) => `<option value=${k}${k === (vs.some(v => v.tramo === 'ida') ? 'vuelta' : 'ida') ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
      <div><label>Aerolínea</label><input name=aerolinea placeholder="Ej. Aerolíneas Argentinas"></div><div><label>N° de vuelo</label><input name=numero placeholder="Ej. AR1304"></div>
      <div><label>Localizador</label><input name=localizador value="${esc(reservaAerea?.codigo || '')}" placeholder="Ej. QXT7LM" style="text-transform:uppercase"></div>
      <div><label>Sale (fecha y hora)</label><input type=datetime-local name=sale required></div>
      <div><label>El check-in abre</label><select name=horas><option value=48>48 h antes</option><option value=24>24 h antes</option><option value=12>12 h antes</option><option value=72>72 h antes</option></select></div>
      <div style="grid-column:1/-1"><label>Pasajeros (apellidos) <span class=mut>(si lo dejás vacío, salen de los pasajeros cargados)</span></label><input name=apellidos placeholder="${esc(ap)}"></div>
      <div style="align-self:end"><button class="p">+ Agregar vuelo</button></div></form></div>`;
}

// en Inicio, arriba de todo: los check-in que hay que hacer
async function bloqueInicio() {
  const vs = await q(`select v.*, p.nombre from vuelos v join casos c on c.id=v.caso_id join personas p on p.id=c.persona_id
    where v.hecho_en is null and v.sale is not null and c.fase='venta' and v.sale > now() - interval '12 hours'
      and now() >= v.sale - make_interval(hours => coalesce(v.horas, 48)) order by v.sale`);
  if (!vs.length) return '';
  for (const v of vs) v.apellidos = v.apellidos || await apellidos(v.caso_id);
  return `<div class="card" style="border:3px solid #B84A53;background:#FFF5F4"><h2 style="margin:0;color:#B84A53">✈️ Check-in para hacer · ${vs.length}</h2>
    ${vs.map(v => `<a href="/caso/${v.caso_id}#vuelos" style="display:block;text-decoration:none;color:inherit;padding:10px 0;border-top:1px solid #F3D9D6;margin-top:8px"><b style="font-size:17px">${esc(v.apellidos)}</b> · localizador <b style="font-size:17px;letter-spacing:1px">${esc(v.localizador || '—')}</b> · <b>${esc([v.aerolinea, v.numero].filter(Boolean).join(' ') || 'aerolínea sin cargar')}</b><div class=mut>${TRAMOS[v.tramo]} · sale ${cuando(v.sale)} · ${esc(v.nombre)}</div></a>`).join('')}</div>`;
}

function rutas(app, { wrap, log }) {
  app.post('/caso/:id/vuelo', wrap(async (req, res) => {
    const b = req.body, c = await one('select id from casos where id=$1', [req.params.id]); if (!c) return res.status(404).send('No existe');
    const sale = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(b.sale || '') ? b.sale.slice(0, 16) + ':00-03:00' : null;
    const v = await one(`insert into vuelos(caso_id,tramo,aerolinea,numero,localizador,sale,horas,apellidos,token) values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning *`,
      [c.id, TRAMOS[b.tramo] ? b.tramo : 'ida', String(b.aerolinea || '').trim() || null, String(b.numero || '').trim().toUpperCase() || null, String(b.localizador || '').trim().toUpperCase() || null, sale, [12, 24, 48, 72].includes(Number(b.horas)) ? Number(b.horas) : 48, String(b.apellidos || '').trim().toUpperCase() || null, crypto.randomBytes(10).toString('hex')]);
    await log(c.id, req.session.quien, `Vuelo cargado (${TRAMOS[v.tramo].toLowerCase()}): ${[v.aerolinea, v.numero].filter(Boolean).join(' ')} · ${cuando(v.sale)}.`);
    res.redirect(`/caso/${c.id}#vuelos`);
  }));
  app.post('/vuelo/:id/borrar', wrap(async (req, res) => {
    const v = await one('delete from vuelos where id=$1 returning *', [req.params.id]); if (!v) return res.redirect('back');
    await q('delete from documentos where vuelo_id=$1', [v.id]);
    await log(v.caso_id, req.session.quien, `Se borró un vuelo (${TRAMOS[v.tramo].toLowerCase()}).`);
    res.redirect(`/caso/${v.caso_id}#vuelos`);
  }));
  app.post('/vuelo/:id/tarjeta', wrap(async (req, res) => {
    const v = await one('select * from vuelos where id=$1', [req.params.id]); if (!v) return res.status(404).send('No existe');
    let fs = []; try { fs = JSON.parse(req.body.archivos || '[]'); } catch {}
    for (const f of fs.slice(0, 12)) if (f?.b) await q('insert into documentos(caso_id,vuelo_id,tipo,nombre,mime,datos) values($1,$2,$3,$4,$5,$6)', [v.caso_id, v.id, 'Tarjeta de embarque', String(f.n || 'tarjeta').slice(0, 200), String(f.t || 'application/octet-stream').slice(0, 100), Buffer.from(String(f.b), 'base64')]);
    if (fs.length) await log(v.caso_id, req.session.quien, `Se subieron ${fs.length} tarjeta${fs.length > 1 ? 's' : ''} de embarque (${TRAMOS[v.tramo].toLowerCase()}).`);
    res.redirect(`/caso/${v.caso_id}#vuelos`);
  }));
  app.post('/vuelo/:id/hecho', wrap(async (req, res) => {
    const v = await one('select * from vuelos where id=$1', [req.params.id]); if (!v) return res.status(404).send('No existe');
    if (req.body.enviar) {
      try { const por = await canales.enviar(v.caso_id, String(req.body.texto || '').trim()); await log(v.caso_id, req.session.quien, `Se le mandaron las tarjetas de embarque por ${por}.`); }
      catch (e) { await log(v.caso_id, 'CRM', 'No se pudieron mandar las tarjetas: ' + e.message); return res.redirect(`/caso/${v.caso_id}#vuelos`); }
    }
    await q('update vuelos set hecho_en=now(), hecho_por=$1 where id=$2', [req.session.quien, v.id]);
    await q(`update avisos set hecho=true where caso_id=$1 and not hecho and texto like '✈️ Check-in%' and texto like $2`, [v.caso_id, `%${v.localizador || ''}%`]);
    await log(v.caso_id, req.session.quien, `Check-in hecho (${TRAMOS[v.tramo].toLowerCase()}${v.localizador ? ', ' + v.localizador : ''}).`);
    res.redirect(`/caso/${v.caso_id}#vuelos`);
  }));
}

// páginas públicas: las tarjetas de embarque (link en el mensaje) y la encuesta
const hoja = (titulo, body) => `<!doctype html><html lang=es><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>${titulo} · Paybe Turismo</title><style>body{margin:0;background:#FBF0EC;color:#1F3A4D;font:16px/1.5 system-ui,sans-serif}.hoja{max-width:560px;margin:24px auto;background:#fff;padding:28px;border-radius:14px}h1{font-size:24px;margin:8px 0 14px}a.b,button{display:inline-block;font:inherit;font-weight:700;background:#D8626B;color:#fff;border:0;border-radius:10px;padding:12px 16px;text-decoration:none;cursor:pointer}.nps{display:grid;grid-template-columns:repeat(11,1fr);gap:4px}.nps button{padding:10px 0;background:#F9E7E4;color:#1F3A4D}.nps button:hover{background:#D8626B;color:#fff}textarea{width:100%;box-sizing:border-box;font:inherit;padding:10px;border:1px solid #E8DCD6;border-radius:10px}.mut{color:#5A6670;font-size:14px}@media(max-width:420px){.nps{grid-template-columns:repeat(6,1fr)}}</style></head><body><div class=hoja><img src="/logo.png" alt="Paybe Turismo" style="height:48px" onerror="this.outerHTML='<b style=color:#2B5C7A>paybe turismo</b>'">${body}</div></body></html>`;
function publica(app, { wrap }) {
  app.get('/t/:token', wrap(async (req, res) => {
    const v = await one('select * from vuelos where token=$1', [req.params.token]); if (!v) return res.status(404).send('No existe.');
    const ds = await q('select id, nombre, mime from documentos where vuelo_id=$1 order by id', [v.id]);
    res.send(hoja('Tarjetas de embarque', `<h1>Tus tarjetas de embarque</h1><p class=mut>${esc([v.aerolinea, v.numero].filter(Boolean).join(' '))} · sale ${cuando(v.sale)}${v.localizador ? ' · localizador ' + esc(v.localizador) : ''}</p>
      ${ds.map(d => /^image\//.test(d.mime) ? `<p><img src="/t/${v.token}/${d.id}" alt="${esc(d.nombre)}" style="width:100%;border-radius:10px;border:1px solid #eee"></p>` : `<p><a class=b href="/t/${v.token}/${d.id}" target=_blank rel=noopener>🎫 ${esc(d.nombre)}</a></p>`).join('') || '<p>Todavía no están cargadas. Te avisamos apenas las tengamos.</p>'}
      <p class=mut>¡Buen viaje! Cualquier cosa, escribinos.</p>`));
  }));
  app.get('/t/:token/:doc', wrap(async (req, res) => {
    const d = await one('select d.* from documentos d join vuelos v on v.id=d.vuelo_id where v.token=$1 and d.id=$2', [req.params.token, req.params.doc]); if (!d) return res.status(404).send('No existe.');
    res.set('Content-Type', d.mime).set('Content-Disposition', `inline; filename="${encodeURIComponent(d.nombre)}"`).send(d.datos);
  }));
  app.get('/e/:token', wrap(async (req, res) => {
    const c = await one('select c.*, p.nombre from casos c join personas p on p.id=c.persona_id where c.encuesta_token=$1', [req.params.token]); if (!c) return res.status(404).send('No existe.');
    if (c.nps != null) return res.send(await gracias(c));
    res.send(hoja('Encuesta', `<h1>¡Hola ${esc(reglas.primerNombre(c.nombre))}! ¿Cómo estuvo ${esc(c.destino || 'el viaje')}?</h1><p>Del 0 al 10, ¿qué tan probable es que nos recomiendes a un amigo o familiar?</p>
      <form method=post><div class=nps>${[...Array(11).keys()].map(n => `<button name=nps value=${n}>${n}</button>`).join('')}</div><p class=mut style="display:flex;justify-content:space-between"><span>Nada probable</span><span>Muy probable</span></p>
      <p><label class=mut>¿Algo que nos quieras contar? (opcional)</label><textarea name=comentario rows=3></textarea></p></form>`));
  }));
  app.post('/e/:token', wrap(async (req, res) => {
    const c = await one('select c.*, p.nombre from casos c join personas p on p.id=c.persona_id where c.encuesta_token=$1', [req.params.token]); if (!c) return res.status(404).send('No existe.');
    const n = Number(req.body.nps);
    if (c.nps == null && Number.isInteger(n) && n >= 0 && n <= 10) {
      const com = String(req.body.comentario || '').trim().slice(0, 2000) || null;
      await q('update casos set nps=$1, nps_comentario=$2, nps_en=now() where id=$3', [n, com, c.id]);
      await anotar(c.id, `Contestó la encuesta: ${n}/10${com ? ` · “${com}”` : ''}.`, 'Cliente');
      if (n <= 6) await q(`insert into avisos(caso_id,para,texto) values($1,current_date,$2)`, [c.id, `La encuesta dio ${n}/10: llamarlo para ver qué pasó`]);
      c.nps = n;
    }
    res.send(await gracias(c));
  }));
}
async function gracias(c) {
  const M = await reglas.mensajes(), buena = c.nps >= 9;
  return hoja('¡Gracias!', buena
    ? `<h1>¡Gracias, ${esc(reglas.primerNombre(c.nombre))}! 🙌</h1><p>${esc(M.encuesta_buena)}</p><p><a class=b href="${esc(M.link_resena)}" target=_blank rel=noopener>⭐ Dejar una reseña en Google</a></p>`
    : `<h1>¡Gracias, ${esc(reglas.primerNombre(c.nombre))}!</h1><p>${esc(M.encuesta_mala)}</p>`);
}

module.exports = { revisar, tarjeta, bloqueInicio, rutas, publica, TRAMOS };
