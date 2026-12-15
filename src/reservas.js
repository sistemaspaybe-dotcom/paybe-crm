// Reservando, paso a paso: primero los vuelos, después los hoteles, traslados, excursiones y lo demás.
// Cada cosa se marca con su código y sus fechas reales; si no coinciden con lo cotizado, avisa antes de guardar.
// Al final se ve el itinerario completo armado con lo que se reservó, con lo que no cierra marcado en rojo.
const { q, one } = require('./db');
const { esc } = require('./views');

const PASOS = [
  { id: 'vuelos', nom: 'Vuelos', ico: '✈️', tipos: ['Aéreo'] },
  { id: 'hoteles', nom: 'Hoteles', ico: '🏨', tipos: ['Hotel'] },
  { id: 'traslados', nom: 'Traslados y trenes', ico: '🚐', tipos: ['Traslado', 'Tren', 'Ferry', 'Bus', 'Auto'] },
  { id: 'excursiones', nom: 'Excursiones', ico: '🎟️', tipos: ['Excursión'] },
  { id: 'otros', nom: 'Asistencia y otros', ico: '🛡️', tipos: null },
];
const tipoDe = r => r.tipo || String(r.servicio || '').split(' · ')[0];
const pasoDe = r => (PASOS.find(p => p.tipos && p.tipos.includes(tipoDe(r))) || PASOS[PASOS.length - 1]).id;
const hecha = r => r.estado === 'confirmada' || r.estado === 'no_aplica';

// fechas como texto AAAA-MM-DD (sin husos horarios)
const ymd = d => !d ? null : d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10);
const mas = (f, n) => { if (!f) return null; const [y, m, d] = f.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const DS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const lindo = f => { if (!f) return ''; const [y, m, d] = f.split('-').map(Number); return `${DS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d}/${m}/${y}`; };
const noches = (a, b) => a && b ? Math.round((Date.parse(b) - Date.parse(a)) / 864e5) : 0;
const esIV = r => /ida y vuelta/i.test(r.servicio || '');

// lo planeado según la cotización: fecha (o check-in/out) de cada reserva
function plan(r, k) {
  const sale = ymd(k?.sale), vuelve = ymd(k?.vuelve), t = tipoDe(r);
  if (!r.dia || !sale) return {};
  if (t === 'Hotel') return { f1: mas(sale, r.dia - 1), f2: mas(sale, (r.hasta || r.dia)) };
  if (t === 'Aéreo' && esIV(r)) return { f1: mas(sale, r.dia - 1), f2: vuelve };
  return { f1: mas(sale, r.dia - 1) };
}

// el itinerario armado con lo reservado (o lo planeado, si todavía no se reservó) y lo que no cierra
function itinerario(reservas, k) {
  const sale = ymd(k?.sale), vuelve = ymd(k?.vuelve);
  const ev = {}, add = (f, txt, ok) => { if (f) (ev[f] = ev[f] || []).push({ txt, ok }); };
  const problemas = [];
  const hoteles = [];
  for (const r of reservas.filter(r => r.estado !== 'no_aplica')) {
    const p = plan(r, k), ok = r.estado === 'confirmada', f1 = ok ? r.f1 || p.f1 : p.f1, f2 = ok ? r.f2 || p.f2 : p.f2, t = tipoDe(r);
    const nom = esc([...String(r.servicio || '').split(' · ').slice(1).filter(x => !/^d[ií]as? \d|^\d+ noches?$/.test(x)), r.proveedor].filter(Boolean).join(' · ') || r.servicio);
    const cod = ok && r.codigo ? ` <span class="chip ve" style="font-size:11px">${esc(r.codigo)}</span>` : '';
    const pend = ok ? '' : ' <span class="chip op" style="font-size:11px">sin reservar</span>';
    if (t === 'Hotel') { add(f1, `🏨 Check-in ${nom}${cod}${pend}`, ok); add(f2, `🏨 Check-out ${nom}`, ok); if (f1 && f2) hoteles.push({ f1, f2, nom }); }
    else if (t === 'Aéreo') { add(f1, `✈️ ${esIV(r) ? 'Vuelo de ida · ' : ''}${nom}${r.hora ? ' · ' + esc(r.hora) : ''}${cod}${pend}`, ok); if (esIV(r)) add(f2, `✈️ Vuelo de vuelta · ${nom}${r.hora2 ? ' · ' + esc(r.hora2) : ''}${cod}`, ok); }
    else if (f1) add(f1, `${(PASOS.find(x => x.id === pasoDe(r)) || {}).ico || '•'} ${nom}${r.hora ? ' · ' + esc(r.hora) : ''}${cod}${pend}`, ok);
    else add('sin', `${(PASOS.find(x => x.id === pasoDe(r)) || {}).ico || '•'} ${nom}${cod}${pend}`, ok);
    if (sale && vuelve && (f1 && (f1 < sale || f1 > vuelve) || f2 && f2 > vuelve)) problemas.push(`${nom}: tiene fechas fuera del viaje (${lindo(sale)} al ${lindo(vuelve)}).`);
  }
  // noches sin hotel o con dos hoteles
  if (sale && vuelve && hoteles.length) for (let f = sale; f < vuelve; f = mas(f, 1)) {
    const h = hoteles.filter(x => x.f1 <= f && f < x.f2);
    if (!h.length) problemas.push(`La noche del ${lindo(f)} no tiene hotel.`);
    else if (h.length > 1) problemas.push(`La noche del ${lindo(f)} hay dos hoteles: ${h.map(x => x.nom).join(' y ')}.`);
  }
  const dias = [];
  if (sale && vuelve) for (let f = sale, n = 1; f <= vuelve; f = mas(f, 1), n++) dias.push([f, n]);
  for (const f of Object.keys(ev).filter(f => f !== 'sin' && !dias.some(d => d[0] === f)).sort()) dias.push([f, null]);
  dias.sort((a, b) => a[0] < b[0] ? -1 : 1);
  const html = `<div style="margin-top:6px">${dias.map(([f, n]) => `<div style="display:flex;gap:12px;padding:8px 0;border-bottom:1px solid #F0F2F4"><div style="min-width:120px"><b>${n ? 'Día ' + n : 'Fuera del viaje'}</b><div class=mut style="font-size:12px">${lindo(f)}</div></div><div style="flex:1">${(ev[f] || []).map(e => `<div style="${e.ok ? '' : 'color:#8A93A0'}">${e.txt}</div>`).join('') || '<span class=mut>—</span>'}</div></div>`).join('')}
    ${ev.sin ? `<div style="padding:8px 0"><b>Sin fecha</b>${ev.sin.map(e => `<div style="${e.ok ? '' : 'color:#8A93A0'}">${e.txt}</div>`).join('')}</div>` : ''}</div>`;
  return { html, problemas };
}

// tarjeta de una reserva
function fila(r, k, pax, editable) {
  const t = tipoDe(r), p = plan(r, k), nom = String(r.servicio || '').split(' · ').slice(1).filter(x => !(p.f1 && /^d[ií]as? \d/.test(x))).join(' · ') || r.servicio;
  const cab = `<b>${r.estado === 'confirmada' ? '✓ ' : r.estado === 'no_aplica' ? '— ' : ''}${esc(t)} · ${esc(nom)}</b>${r.proveedor ? ` <span class=mut>· ${esc(r.proveedor)}</span>` : ''}${/^https?:/.test(r.link || '') ? ` <a href="${esc(r.link)}" target=_blank rel=noopener>↗</a>` : ''}`;
  const planTxt = t === 'Hotel' && p.f1 ? `Según la cotización: check-in <b>${lindo(p.f1)}</b> → check-out <b>${lindo(p.f2)}</b> (${noches(p.f1, p.f2)} noches)` : t === 'Aéreo' && p.f2 ? `Según la cotización: ida <b>${lindo(p.f1)}</b> · vuelta <b>${lindo(p.f2)}</b>` : p.f1 ? `Según la cotización: <b>${lindo(p.f1)}</b>` : '';
  const caja = (bg, bd, inner) => `<div style="padding:10px 12px;border:1px solid ${bd};background:${bg};border-radius:10px;margin-top:8px">${inner}</div>`;
  if (r.estado === 'confirmada') {
    const fechas = t === 'Hotel' ? `${lindo(r.f1)} → ${lindo(r.f2)} (${noches(r.f1, r.f2)} noches)` : [r.f1 ? lindo(r.f1) + (r.hora ? ' ' + esc(r.hora) : '') : '', r.f2 ? 'vuelta ' + lindo(r.f2) + (r.hora2 ? ' ' + esc(r.hora2) : '') : ''].filter(Boolean).join(' · ');
    return caja('#F3FAF5', '#BFDCC9', `<div class=row style="justify-content:space-between;gap:8px"><span>${cab}<div class=mut style="font-size:13px">${fechas}${r.codigo ? ` · <span class="chip ve" style="font-size:11px">Código ${esc(r.codigo)}</span>` : ''}</div></span>${editable !== false ? `<form method=post action=/reserva/${r.id}/desmarcar style=margin:0><button style="font-size:12px;padding:4px 10px">Desmarcar</button></form>` : ''}</div>`);
  }
  if (r.estado === 'no_aplica') return caja('#F7F8FA', '#E1E5EA', `<div class=row style="justify-content:space-between;gap:8px"><span class=mut>${cab} · no hacía falta reservarlo</span>${editable !== false ? `<form method=post action=/reserva/${r.id}/desmarcar style=margin:0><button style="font-size:12px;padding:4px 10px">Deshacer</button></form>` : ''}</div>`);
  if (!editable) return caja('#fff', '#F0E6E1', `${cab}${planTxt ? `<div class=mut style="font-size:13px">${planTxt}</div>` : ''}`);
  const nombres = pax.length ? pax.map(x => esc(x.nombre)).join(', ') : '';
  const inp = (n, lab, v, ty = 'date', req = true) => `<label style="font-size:12px;color:#6B7580">${lab}<br><input type=${ty} name=${n} value="${esc(v || '')}"${req ? ' required' : ''} style="width:${ty === 'time' ? 110 : 160}px"></label>`;
  let campos;
  if (t === 'Aéreo') campos = `${inp('f1', esIV(r) ? 'Fecha de ida' : 'Fecha del vuelo', p.f1)}${inp('hora', 'Hora', '', 'time', false)}${esIV(r) ? inp('f2', 'Fecha de vuelta', p.f2) + inp('hora2', 'Hora', '', 'time', false) : ''}${inp('codigo', 'Código / localizador', '', 'text')}
    <label style="display:flex;gap:6px;align-items:center;font-size:13px;width:100%;margin-top:4px"><input type=checkbox name=nombres_ok required style="width:auto"> Revisé que los nombres estén igual que en el pasaporte${nombres ? ` (${nombres})` : ''}</label>`;
  else if (t === 'Hotel') campos = `${inp('f1', 'Check-in', p.f1)}${inp('f2', 'Check-out', p.f2)}${inp('codigo', 'Código de la reserva', '', 'text')}`;
  else campos = `${inp('f1', 'Fecha', p.f1, 'date', !!p.f1)}${inp('hora', 'Hora', '', 'time', false)}${inp('codigo', 'Código (si tiene)', '', 'text', false)}`;
  return caja('#fff', '#F0E6E1', `${cab}${planTxt ? `<div class=mut style="font-size:13px">${planTxt}</div>` : ''}
    <form method=post action=/reserva/${r.id}/marcar class="row res-f" data-t="${esc(t)}" data-p1="${p.f1 || ''}" data-p2="${p.f2 || ''}" style="gap:8px;align-items:flex-end;flex-wrap:wrap;margin-top:8px">${campos}
      <button class=g>Reservado ✓</button></form>
    <form method=post action=/reserva/${r.id}/noaplica style="margin:4px 0 0"><button class=link style="font-size:12px;background:none;border:0;padding:0;color:#6B7580;text-decoration:underline" onclick="return confirm('¿Seguro que esto no hace falta reservarlo?')">No hace falta reservarlo</button></form>`);
}

// la tarjeta "Próximo paso: reservar todo"
function tarjeta(c, reservas, k, pasajeros, acc, verPaso) {
  const pasos = PASOS.map(p => ({ ...p, rs: reservas.filter(r => pasoDe(r) === p.id) })).filter(p => p.rs.length);
  const actual = (pasos.find(p => p.rs.some(r => !hecha(r))) || { id: 'revisar' }).id;
  const ver = verPaso && (verPaso === 'revisar' || pasos.some(p => p.id === verPaso)) ? verPaso : actual;
  const hechas = reservas.filter(hecha).length, it = itinerario(reservas, k);
  const idx = id => id === 'revisar' ? pasos.length : pasos.findIndex(p => p.id === id);
  const barra = `<div class=row style="gap:6px;flex-wrap:wrap;margin:10px 0">${[...pasos, { id: 'revisar', nom: 'Revisar itinerario', ico: '📋' }].map((p, i) => {
    const listo = p.id !== 'revisar' && p.rs.every(hecha), es = p.id === ver, bloq = idx(p.id) > idx(actual);
    return `<a href="/caso/${c.id}?paso=${p.id}#reservar" style="text-decoration:none;padding:8px 12px;border-radius:999px;font-size:14px;border:2px solid ${es ? 'var(--azul)' : listo ? '#BFDCC9' : '#E1E5EA'};background:${listo ? '#F3FAF5' : '#fff'};color:${bloq ? '#9AA3AD' : 'inherit'};font-weight:${es ? 700 : 500}">${i + 1}. ${p.ico} ${p.nom}${listo ? ' ✓' : p.id !== 'revisar' ? ` <span class=mut style="font-size:12px">${p.rs.filter(hecha).length}/${p.rs.length}</span>` : ''}</a>`; }).join('')}</div>`;
  let cuerpo;
  if (ver === 'revisar') {
    const pend = reservas.filter(r => !hecha(r)).length;
    cuerpo = `<h3 style="margin:6px 0 2px">📋 Así queda el viaje</h3><p class=mut style="margin:0 0 4px;font-size:13px">Armado con lo que reservaste (fechas y códigos reales). En gris, lo que falta reservar.</p>
      ${it.problemas.length ? `<div class="aviso rojo" style="display:block;margin:8px 0"><b>Revisá antes de seguir:</b><ul style="margin:4px 0 0 18px;padding:0">${it.problemas.map(x => `<li>${x}</li>`).join('')}</ul></div>` : pend ? '' : '<div class=aviso style="margin:8px 0">✓ Todo cierra: cada noche tiene su hotel y las fechas están dentro del viaje.</div>'}
      ${it.html}
      <div class=row style="margin-top:12px;gap:8px;align-items:center">${pend ? `<span class=mut>Faltan ${pend} cosa${pend > 1 ? 's' : ''} por reservar.</span>` : acc.replace('class="g"', 'class="p"').replace('<button', it.problemas.length ? `<button onclick="return confirm('Hay cosas que no cierran en el itinerario. ¿Pasar a Saldo igual?')"` : '<button')}</div>`;
  } else {
    const p = pasos.find(x => x.id === ver), bloq = idx(ver) > idx(actual), ant = pasos[idx(actual)];
    cuerpo = `<h3 style="margin:6px 0 2px">${p.ico} Paso ${idx(ver) + 1}: ${p.nom}</h3>
      ${bloq ? `<div class=aviso style="margin:6px 0">Primero terminá <b>${ant.nom}</b>, así las fechas de acá se reservan sobre lo que ya está confirmado.</div>` : `<p class=mut style="margin:0;font-size:13px">Reservá cada uno con su proveedor y cargá el código y las fechas reales. Si no coinciden con la cotización, te avisa antes de guardar.</p>`}
      ${p.rs.map(r => fila(r, k, pasajeros, !bloq)).join('')}
      ${!bloq && p.rs.every(hecha) ? `<p style="margin-top:10px"><a class="btn p" href="/caso/${c.id}?paso=${(pasos[idx(ver) + 1] || { id: 'revisar' }).id}#reservar">Siguiente: ${(pasos[idx(ver) + 1] || { nom: 'Revisar itinerario' }).nom} →</a></p>` : ''}
      <details style="margin-top:12px"><summary class=mut style="cursor:pointer">📋 Ver cómo va quedando el itinerario${it.problemas.length ? ` <span style="color:#B84A53">· ${it.problemas.length} cosa${it.problemas.length > 1 ? 's' : ''} para revisar</span>` : ''}</summary>${it.problemas.length ? `<ul style="color:#B84A53;margin:6px 0 0 18px;padding:0">${it.problemas.map(x => `<li>${x}</li>`).join('')}</ul>` : ''}${it.html}</details>`;
  }
  return `<div class="card" id=reservar style="border:2px solid var(--verde)"><div class="row" style="justify-content:space-between"><h2 style="margin:0">👉 Próximo paso: reservar todo</h2><span class="chip ${hechas === reservas.length ? 've' : 'op'}">${hechas} de ${reservas.length} listo${reservas.length === 1 ? '' : 's'}</span></div>
    ${barra}${cuerpo}
    <form method=post action=/caso/${c.id}/reserva class=row style="gap:6px;margin-top:12px"><select name=tipo style="width:auto">${['Aéreo', 'Hotel', 'Traslado', 'Excursión', 'Asistencia', 'Otro'].map(x => `<option${(PASOS.find(p => p.id === ver)?.tipos || [])[0] === x ? ' selected' : ''}>${x}</option>`).join('')}</select><input name=servicio placeholder="Agregar algo más para reservar" required style="flex:1"><button>+ Agregar</button></form></div>
    <script>document.querySelectorAll('.res-f').forEach(f=>f.addEventListener('submit',e=>{const t=f.dataset.t,p1=f.dataset.p1,p2=f.dataset.p2,v1=f.f1&&f.f1.value,v2=f.f2&&f.f2.value,L=x=>x?x.split('-').reverse().join('/'):'';const av=[];
      if(t==='Hotel'&&v1&&v2&&v2<=v1){alert('El check-out tiene que ser después del check-in.');e.preventDefault();return}
      if(t==='Aéreo'&&v1&&v2&&v2<v1){alert('La vuelta no puede ser antes que la ida.');e.preventDefault();return}
      if(p1&&v1&&v1!==p1)av.push((t==='Hotel'?'Check-in':'Fecha')+': la cotización dice '+L(p1)+' y pusiste '+L(v1));
      if(p2&&v2&&v2!==p2)av.push((t==='Hotel'?'Check-out':'Vuelta')+': la cotización dice '+L(p2)+' y pusiste '+L(v2));
      if(av.length&&!confirm('Ojo, no coincide con lo cotizado:\\n\\n'+av.join('\\n')+'\\n\\n¿Lo guardo igual?'))e.preventDefault()}))</script>`;
}

function rutas(app, { wrap, log }) {
  app.post('/reserva/:id/marcar', wrap(async (req, res) => {
    const b = req.body, r0 = await one('select * from reservas where id=$1', [req.params.id]); if (!r0) return res.status(404).send('No existe');
    const t = tipoDe(r0), f = x => /^\d{4}-\d{2}-\d{2}$/.test(x || '') ? x : null, cod = String(b.codigo || '').trim().slice(0, 60);
    if ((t === 'Aéreo' || t === 'Hotel') && !cod) return res.redirect(`/caso/${r0.caso_id}#reservar`);
    if (t === 'Hotel' && (!f(b.f1) || !f(b.f2) || b.f2 <= b.f1)) return res.redirect(`/caso/${r0.caso_id}#reservar`);
    const r = await one(`update reservas set estado='confirmada', codigo=nullif($2,''), f1=$3, f2=$4, hora=nullif($5,''), hora2=nullif($6,''), reservada_en=now(), reservada_por=$7 where id=$1 returning *`,
      [r0.id, cod, f(b.f1), f(b.f2), String(b.hora || '').slice(0, 5), String(b.hora2 || '').slice(0, 5), req.session.quien]);
    await log(r.caso_id, req.session.quien, `Reservado: ${r.servicio}${r.f1 ? ' · ' + lindo(r.f1) + (r.f2 ? ' → ' + lindo(r.f2) : '') : ''}${r.codigo ? ' (código ' + r.codigo + ')' : ''}.`);
    // el vuelo reservado completa su check-in (localizador y fecha) para que el aviso salga solo
    if (t === 'Aéreo' && r.codigo) {
      const tramos = esIV(r) ? [['ida', r.f1, r.hora], ['vuelta', r.f2, r.hora2]] : [['intermedio', r.f1, r.hora]];
      for (const [tr, fe, h] of tramos) {
        const v = await one(`select id from vuelos where caso_id=$1 and tramo=$2 and localizador is null order by id limit 1`, [r.caso_id, tr]); if (!v) continue;
        await q(`update vuelos set localizador=$2, sale=coalesce(sale, $3::timestamptz) where id=$1`, [v.id, r.codigo, fe ? `${fe} ${h || '12:00'}:00-03` : null]);
      }
    }
    res.redirect(`/caso/${r.caso_id}#reservar`);
  }));
  app.post('/reserva/:id/noaplica', wrap(async (req, res) => {
    const r = await one(`update reservas set estado='no_aplica' where id=$1 returning *`, [req.params.id]); if (!r) return res.status(404).send('No existe');
    await log(r.caso_id, req.session.quien, `No hacía falta reservar: ${r.servicio}.`);
    res.redirect(`/caso/${r.caso_id}#reservar`);
  }));
  app.post('/reserva/:id/desmarcar', wrap(async (req, res) => {
    const r = await one(`update reservas set estado='pendiente', reservada_en=null where id=$1 returning *`, [req.params.id]); if (!r) return res.status(404).send('No existe');
    await log(r.caso_id, req.session.quien, `Desmarcó la reserva: ${r.servicio}.`);
    res.redirect(`/caso/${r.caso_id}?paso=${pasoDe(r)}#reservar`);
  }));
}

module.exports = { tarjeta, rutas, tipoDe, PASOS, plan, itinerario };
