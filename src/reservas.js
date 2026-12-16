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
const hecha = r => (r.estado === 'confirmada' && (tipoDe(r) !== 'Aéreo' || !!r.codigo)) || r.estado === 'no_aplica';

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
const COLOR = { '✈️': '#376A89', '🛬': '#376A89', '🏨': '#D8626B', '🚐': '#7A8794', '🚆': '#7A8794', '⛴️': '#7A8794', '🚌': '#7A8794', '🚗': '#7A8794', '🎟️': '#E3A23B', '🛡️': '#4C9A6A' };
function itinerario(reservas, k, pnrs = []) {
  const sale = ymd(k?.sale), vuelve = ymd(k?.vuelve);
  // cada cosa del día es una fila: hora · ícono · qué es (título + detalle) · código y link
  const ev = {}, add = (f, e) => { if (f) (ev[f] = ev[f] || []).push({ orden: e.hora || '12:00', ...e }); return e; };
  const problemas = [], hoteles = [], llegadas = [], tramos = [];
  for (const x of pnrs) for (const t of (x.data?.tramos || [])) {
    tramos.push({ ...t, aer: AER[t.aerolinea] || t.aerolinea });
    if (t.llega_fecha) llegadas.push({ f: t.llega_fecha, h: t.llega, a: t.hasta, vuelo: t.vuelo, sale: t.fecha });
    if (t.llega_fecha && t.llega_fecha !== t.fecha) add(t.llega_fecha, { ico: '🛬', hora: t.llega, tit: `Llegada a ${t.hasta}`, sub: `${AER[t.aerolinea] || t.aerolinea} ${t.vuelo} (salió el ${fl(t.fecha)})`, ok: true });
  }
  const partes = r => String(r.servicio || '').split(' · ').slice(1).filter(x => !/^d[ií]as? \d|^\d+ noches?$/.test(x));
  for (const r of reservas.filter(r => r.estado !== 'no_aplica')) {
    const p = plan(r, k), ok = r.estado === 'confirmada', f1 = ok ? r.f1 || p.f1 : p.f1, f2 = ok ? r.f2 || p.f2 : p.f2, t = tipoDe(r), pt = partes(r);
    const base = { ok, cod: ok ? r.codigo : null, link: ok && /^https?:/.test(r.link || '') ? r.link : null };
    const nombre = (ok && r.nombre) || sinAgencia(r.proveedor) || pt.join(' · ');
    if (t === 'Hotel') {
      const ciudad = pt[0] || '', est = pt.find(x => /★/.test(x)) || '';
      const sub = [ciudad, est, f1 && f2 ? `${noches(f1, f2)} noches` : '', ok ? r.nota : ''].filter(Boolean).join(' · ');
      const ci = add(f1, { ...base, ico: '🏨', hora: '15:00', sinHora: true, tit: `Check-in · ${nombre}`, sub });
      add(f2, { ...base, cod: null, ico: '🏨', hora: '07:00', sinHora: true, tit: `Check-out · ${nombre}`, sub: ciudad });
      if (f1 && f2) hoteles.push({ f1, f2, nom: nombre, ciudad, ev: ci });
    } else if (t === 'Aéreo') {
      const tr = d => tramos.find(x => x.fecha === d);
      const fila = (f, hora, rot) => { const x = tr(f); return add(f, { ...base, ico: '✈️', hora: x?.sale || hora, tit: `${rot}${x ? `${x.aer} ${x.vuelo}` : (sinAgencia(r.proveedor) || '')}`, sub: x ? `${x.desde} → ${x.hasta}${x.llega ? ` · llega ${x.llega}${x.llega_fecha && x.llega_fecha !== x.fecha ? ' del día siguiente' : ''}` : ''}` : pt.filter(y => !/ida y vuelta|interno/i.test(y)).join(' · ') }); };
      fila(f1, r.hora, esIV(r) ? 'Vuelo de ida · ' : 'Vuelo · '); if (esIV(r)) fila(f2, r.hora2, 'Vuelo de vuelta · ');
    } else {
      const ico = { Tren: '🚆', Ferry: '⛴️', Bus: '🚌', Auto: '🚗' }[t] || (PASOS.find(x => x.id === pasoDe(r)) || {}).ico || '•';
      const e = { ...base, ico, hora: r.hora, tit: nombre, sub: [pt.length && nombre !== pt.join(' · ') ? pt.join(' · ') : '', ok ? r.nota : ''].filter(Boolean).join(' · ') };
      if (/^Asistencia/.test(t) && !f1 && sale) add(sale, { ...e, hora: '00:00', sinHora: true, sub: ['Cubre todo el viaje', ok ? r.nota : ''].filter(Boolean).join(' · ') });
      else if (f1) { const ev1 = add(f1, e);
        if (ok && /traslado/i.test(t) && /aeropuerto/i.test(r.servicio + ' ' + (r.nombre || '')) && llegadas.length) {
          const l = llegadas.find(l => l.sale <= f1 && f1 <= mas(l.f, 1)) || llegadas[0];
          if (l && l.f !== f1) { ev1.warn = true; problemas.push(`El traslado "${esc(nombre)}" es el ${lindo(f1)} pero el vuelo ${l.vuelo} llega el ${lindo(l.f)}${l.h ? ' a las ' + l.h : ''}.`); }
          else if (l && r.hora && l.h && r.hora < l.h) { ev1.warn = true; problemas.push(`El traslado "${esc(nombre)}" es a las ${r.hora} y el vuelo ${l.vuelo} aterriza a las ${l.h}.`); }
        }
        if (ok && ['Excursión', 'Otro'].includes(t) && r.hora) { const l = llegadas.find(l => l.f === f1 && l.h && r.hora < l.h); if (l) { ev1.warn = true; problemas.push(`"${esc(nombre)}" es el ${lindo(f1)} a las ${r.hora} y ese día el vuelo ${l.vuelo} aterriza a las ${l.h}.`); } }
      } else add('sin', e);
    }
    if (sale && vuelve && (f1 && (f1 < sale || f1 > vuelve) || f2 && f2 > vuelve)) problemas.push(`${esc(nombre)}: tiene fechas fuera del viaje (${lindo(sale)} al ${lindo(vuelve)}).`);
  }
  // el primer hotel: si el check-in es antes de llegar, se paga una noche que no se usa
  const primero = [...hoteles].sort((a, b) => a.f1 < b.f1 ? -1 : 1)[0], ida = [...llegadas].sort((a, b) => a.f < b.f ? -1 : 1)[0];
  if (primero && ida && primero.f1 < ida.f) { if (primero.ev) primero.ev.warn = true; problemas.push(`El check-in de ${esc(primero.nom)} es el ${lindo(primero.f1)} pero llegan el ${lindo(ida.f)} (vuelo ${ida.vuelo}): ¿se está pagando una noche que no van a usar?`); }
  // noches sin hotel o con dos hoteles
  if (sale && vuelve && hoteles.length) for (let f = sale; f < vuelve; f = mas(f, 1)) {
    const h = hoteles.filter(x => x.f1 <= f && f < x.f2);
    if (!h.length) problemas.push(`La noche del ${lindo(f)} no tiene hotel.`);
    else if (h.length > 1) problemas.push(`La noche del ${lindo(f)} hay dos hoteles: ${h.map(x => esc(x.nom)).join(' y ')}.`);
  }
  const dias = [];
  if (sale && vuelve) for (let f = sale, n = 1; f <= vuelve; f = mas(f, 1), n++) dias.push([f, n]);
  for (const f of Object.keys(ev).filter(f => f !== 'sin' && !dias.some(d => d[0] === f)).sort()) dias.push([f, null]);
  dias.sort((a, b) => a[0] < b[0] ? -1 : 1);
  const fila = e => `<div style="display:grid;grid-template-columns:48px 24px 1fr auto;gap:8px;align-items:center;padding:8px 10px;margin:5px 0;background:${e.warn ? '#FDF3F4' : '#fff'};border:1px solid ${e.warn ? '#E8B4B8' : '#EEF1F4'};border-left:4px solid ${e.warn ? '#B84A53' : COLOR[e.ico] || '#C9D3DD'};border-radius:8px;${e.ok ? '' : 'opacity:.6'}">
      <span style="font-size:13px;font-weight:600;color:#1F3A4D">${e.sinHora || !e.hora ? '' : esc(e.hora)}</span><span style="font-size:17px">${e.ico}</span>
      <span><b>${esc(e.tit)}</b>${e.warn ? ' <span style="color:#B84A53;font-weight:700">⚠️</span>' : ''}${e.sub ? `<div class=mut style="font-size:13px">${esc(e.sub)}</div>` : ''}</span>
      <span style="display:flex;gap:6px;align-items:center;white-space:nowrap">${e.ok ? (e.cod ? `<span class="chip ve" style="font-size:11px">${esc(e.cod)}</span>` : '') : '<span class="chip op" style="font-size:11px">sin reservar</span>'}${e.link ? `<a href="${esc(e.link)}" target=_blank rel=noopener title="Abrir link" style="text-decoration:none">↗</a>` : ''}</span></div>`;
  const noche = f => { const h = hoteles.find(x => x.f1 <= f && f < x.f2); return h ? `🌙 Duermen en ${esc(h.ciudad || h.nom)}` : ''; };
  const html = `<div style="margin-top:8px">${dias.map(([f, n]) => `<div style="padding:10px 0;border-top:1px solid #E6EAEE">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:baseline"><b style="font-size:15px">${n ? 'Día ' + n : 'Fuera del viaje'} <span class=mut style="font-weight:400;font-size:13px">· ${lindo(f)}</span></b><span class=mut style="font-size:12px">${noche(f)}</span></div>
      ${(ev[f] || []).sort((a, b) => a.orden < b.orden ? -1 : a.orden > b.orden ? 1 : 0).map(fila).join('') || '<div class=mut style="font-size:13px;padding:4px 0">Día libre</div>'}</div>`).join('')}
    ${ev.sin ? `<div style="padding:10px 0;border-top:1px solid #E6EAEE"><b>Sin fecha</b>${ev.sin.map(fila).join('')}</div>` : ''}</div>`;
  return { html, problemas };
}

// lo que se carga además en hoteles, traslados, excursiones y lo demás
const sinAgencia = x => String(x || '').replace(/\s*\([^)]*\)\s*/g, ' ').trim();
// datos para la ficha de viaje: en hoteles y autos (se guardan en el catálogo y se completan solos la próxima vez)
const REG = ['Solo habitación', 'Con desayuno', 'Media pensión', 'Pensión completa', 'All inclusive'];
function fichaCampos(r, t, cat) {
  const i = { ...(cat?.info || {}), ...(r.info || {}) };
  const L = (lab, inner, w) => `<label style="font-size:12px;color:#6B7580;${w ? 'flex:1;min-width:' + w : ''}">${lab}<br>${inner}</label>`;
  const I = (n, v, ph, w = '220px', ty = 'text') => `<input name=i_${n} type=${ty} value="${esc(v || '')}" placeholder="${esc(ph || '')}" style="width:${w}">`;
  if (t === 'Hotel') return `<details style="width:100%;margin-top:2px"${Object.keys(i).length ? '' : ' open'}><summary style="cursor:pointer;font-size:13px;color:#376A89;font-weight:600">📄 Para la ficha de viaje${cat?.info ? ' <span class=mut style="font-weight:400">(precargado del catálogo)</span>' : ''}</summary>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px">${L('Dirección', I('direccion', i.direccion, 'Calle, ciudad, país', '100%'), '260px')}${L('Foto (link de la imagen)', I('foto', i.foto, 'https://…', '100%', 'url'), '220px')}
    ${L('Tipo de habitación', I('habitacion', i.habitacion, 'Ej: doble con vista al jardín'))}${L('Régimen', `<select name=i_regimen style="width:170px"><option value="">—</option>${REG.map(x => `<option${i.regimen === x ? ' selected' : ''}>${x}</option>`).join('')}</select>`)}
    ${L('Check-in desde', I('checkin', i.checkin || '15', '15', '70px'))}${L('Check-out hasta', I('checkout', i.checkout || '11', '11', '70px'))}
    ${L('Características / extras', `<textarea name=i_extras rows=2 style="width:100%">${esc(i.extras || '')}</textarea>`, '100%')}</div></details>`;
  if (t === 'Auto') return `<details style="width:100%;margin-top:2px" open><summary style="cursor:pointer;font-size:13px;color:#376A89;font-weight:600">📄 Para la ficha de viaje</summary>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px">${L('Lugar de retiro', I('retiro_lugar', i.retiro_lugar, 'Ej: Aeropuerto Juan Santamaría'))}${L('Devolución', I('devolucion_fecha', i.devolucion_fecha, '', '150px', 'date'))}${L('Hora', I('devolucion_hora', i.devolucion_hora, '', '100px', 'time'))}${L('Lugar de devolución', I('devolucion_lugar', i.devolucion_lugar, 'Igual que el retiro'))}
    ${L('Categoría del vehículo', I('categoria', i.categoria, 'Ej: Grupo A · Nissan March o similar'))}${L('Conductor principal', I('conductor', i.conductor, ''))}
    ${L('Condiciones (cobertura, depósito, kilometraje…)', `<textarea name=i_condiciones rows=3 style="width:100%">${esc(i.condiciones || '')}</textarea>`, '100%')}</div></details>`;
  return '';
}
const INFO = ['direccion', 'foto', 'habitacion', 'regimen', 'checkin', 'checkout', 'extras', 'retiro_lugar', 'devolucion_fecha', 'devolucion_hora', 'devolucion_lugar', 'categoria', 'conductor', 'condiciones'];
const leerInfo = b => Object.fromEntries(INFO.filter(k => String(b['i_' + k] || '').trim()).map(k => [k, String(b['i_' + k]).trim().slice(0, 600)]));

function extras(r, t) {
  const L = (lab, inner) => `<label style="font-size:12px;color:#6B7580">${lab}<br>${inner}</label>`;
  return `<div style="display:flex;gap:8px;flex-wrap:wrap;width:100%">
    ${L(t === 'Hotel' ? 'Hotel' : 'Nombre', `<input name=nombre value="${esc(r.nombre || sinAgencia(r.proveedor))}" style="width:220px"${t === 'Hotel' ? ' required' : ''}>`)}
    ${L('Link (reserva, voucher o web)', `<input name=link type=url value="${esc(/^https?:/.test(r.link || '') ? r.link : '')}" placeholder="https://…" style="width:260px">`)}
    ${L('Costo real (obligatorio)', `<input name=costo type=number step=0.01 min=0 value="${r.costo ?? ''}" placeholder="USD" style="width:110px" required>`)}
    ${L(t === 'Hotel' ? 'Notas internas' : 'Notas', `<input name=nota value="${esc(r.nota || '')}" placeholder="${t === 'Hotel' ? 'Ej: pagado con tarjeta de la agencia' : 'Ej: punto de encuentro'}" style="width:260px">`)}</div>`;
}

// tarjeta de una reserva
function fila(r, k, pax, editable, cats = []) {
  const cat = cats.find(x => x.tipo === 'Hotel' && x.nombre && (r.nombre || sinAgencia(r.proveedor)) && x.nombre.toLowerCase() === String(r.nombre || sinAgencia(r.proveedor)).toLowerCase());
  const t = tipoDe(r), p = plan(r, k), nom = String(r.servicio || '').split(' · ').slice(1).filter(x => !(p.f1 && /^d[ií]as? \d/.test(x))).join(' · ') || r.servicio;
  const cab = `<b>${r.estado === 'confirmada' ? '✓ ' : r.estado === 'no_aplica' ? '— ' : ''}${esc(t)} · ${esc(nom)}</b>${r.proveedor ? ` <span class=mut>· ${esc(r.proveedor)}</span>` : ''}${/^https?:/.test(r.link || '') ? ` <a href="${esc(r.link)}" target=_blank rel=noopener>↗</a>` : ''}`;
  const planTxt = t === 'Hotel' && p.f1 ? `Según la cotización: check-in <b>${lindo(p.f1)}</b> → check-out <b>${lindo(p.f2)}</b> (${noches(p.f1, p.f2)} noches)` : t === 'Aéreo' && p.f2 ? `Según la cotización: ida <b>${lindo(p.f1)}</b> · vuelta <b>${lindo(p.f2)}</b>` : p.f1 ? `Según la cotización: <b>${lindo(p.f1)}</b>` : '';
  const caja = (bg, bd, inner) => `<div style="padding:10px 12px;border:1px solid ${bd};background:${bg};border-radius:10px;margin-top:8px">${inner}</div>`;
  if (r.estado === 'confirmada') {
    const fechas = t === 'Hotel' ? `${lindo(r.f1)} → ${lindo(r.f2)} (${noches(r.f1, r.f2)} noches)` : [r.f1 ? lindo(r.f1) + (r.hora ? ' ' + esc(r.hora) : '') : '', r.f2 ? 'vuelta ' + lindo(r.f2) + (r.hora2 ? ' ' + esc(r.hora2) : '') : ''].filter(Boolean).join(' · ');
    return caja('#F3FAF5', '#BFDCC9', `<div class=row style="justify-content:space-between;gap:8px"><span>${cab}<div class=mut style="font-size:13px">${fechas}${r.codigo ? ` · <span class="chip ve" style="font-size:11px">Código ${esc(r.codigo)}</span>` : ''}${r.costo ? ` · costo ${plata(r.costo, k?.moneda)}` : ''}${r.pnr_id ? ' · cargado desde Amadeus' : ''}${r.nombre ? `<br><b>${esc(r.nombre)}</b>` : ''}${/^https?:/.test(r.link || '') ? ` · <a href="${esc(r.link)}" target=_blank rel=noopener>abrir link ↗</a>` : ''}${r.nota ? ` · ${esc(r.nota)}` : ''}</div></span>${editable !== false ? `<form method=post action=/reserva/${r.id}/desmarcar style=margin:0><button style="font-size:12px;padding:4px 10px">Desmarcar</button></form>` : ''}</div>${(t === 'Hotel' || t === 'Auto') && editable !== false ? `<form method=post action=/reserva/${r.id}/info style="margin:6px 0 0">${fichaCampos(r, t, cat).replace(Object.keys(r.info || {}).length ? '' : '<details', '<details')}<button style="font-size:12px;padding:4px 10px;margin-top:6px">Guardar datos de la ficha</button></form>` : ''}`);
  }
  if (r.estado === 'no_aplica') return caja('#F7F8FA', '#E1E5EA', `<div class=row style="justify-content:space-between;gap:8px"><span class=mut>${cab} · no hacía falta reservarlo</span>${editable !== false ? `<form method=post action=/reserva/${r.id}/desmarcar style=margin:0><button style="font-size:12px;padding:4px 10px">Deshacer</button></form>` : ''}</div>`);
  if (!editable) return caja('#fff', '#F0E6E1', `${cab}${planTxt ? `<div class=mut style="font-size:13px">${planTxt}</div>` : ''}`);
  const nombres = pax.length ? pax.map(x => esc(x.nombre)).join(', ') : '';
  const inp = (n, lab, v, ty = 'date', req = true) => `<label style="font-size:12px;color:#6B7580">${lab}<br><input type=${ty} name=${n} value="${esc(v || '')}"${req ? ' required' : ''} style="width:${ty === 'time' ? 110 : /desde/.test(n) ? 120 : 160}px"${/desde/.test(n) ? ' placeholder="Ej: FLR" maxlength=3 oninput="this.value=this.value.toUpperCase()"' : ''}></label>`;
  let campos;
  if (t === 'Aéreo') campos = `${inp('f1', esIV(r) ? 'Fecha de ida' : 'Fecha del vuelo', p.f1)}${inp('hora', 'Hora de salida (local)', '', 'time')}${inp('desde', 'Sale de (aeropuerto)', '', 'text')}${esIV(r) ? inp('f2', 'Fecha de vuelta', p.f2) + inp('hora2', 'Hora de salida (local)', '', 'time') + inp('desde2', 'Vuelve desde (aeropuerto)', '', 'text') : ''}${inp('numero', 'N° de vuelo', '', 'text', false)}${inp('codigo', 'Código / localizador', '', 'text')}
    <label style="display:flex;gap:6px;align-items:center;font-size:13px;width:100%;margin-top:4px"><input type=checkbox name=nombres_ok required style="width:auto"> Revisé que los nombres estén igual que en el pasaporte${nombres ? ` (${nombres})` : ''}</label>`;
  else if (t === 'Hotel') campos = `${inp('f1', 'Check-in', p.f1)}${inp('f2', 'Check-out', p.f2)}${inp('codigo', 'Código de la reserva', '', 'text')}${extras(r, 'Hotel')}${fichaCampos(r, 'Hotel', cat)}`;
  else campos = `${inp('f1', t === 'Auto' ? 'Retiro' : 'Fecha', p.f1, 'date', !!p.f1)}${inp('hora', 'Hora', '', 'time', false)}${inp('codigo', 'Código (si tiene)', '', 'text', false)}${extras(r, t)}${fichaCampos(r, t, cat)}`;
  return caja('#fff', '#F0E6E1', `${cab}${planTxt ? `<div class=mut style="font-size:13px">${planTxt}</div>` : ''}
    <form method=post action=/reserva/${r.id}/marcar class="row res-f" data-t="${esc(t)}" data-p1="${p.f1 || ''}" data-p2="${p.f2 || ''}" style="gap:8px;align-items:flex-end;flex-wrap:wrap;margin-top:8px">${campos}
      <button class=g>Reservado ✓</button></form>
    <form method=post action=/reserva/${r.id}/noaplica style="margin:4px 0 0"><button class=link style="font-size:12px;background:none;border:0;padding:0;color:#6B7580;text-decoration:underline" onclick="return confirm('¿Seguro que esto no hace falta reservarlo?')">No hace falta reservarlo</button></form>`);
}

// la tarjeta "Próximo paso: reservar todo"
function tarjeta(c, reservas, k, pasajeros, acc, verPaso, pnrs = [], vuelos = [], cats = [], ficha = null) {
  const pasos = PASOS.map(p => ({ ...p, rs: reservas.filter(r => pasoDe(r) === p.id) })).filter(p => p.rs.length);
  const vFaltan = vuelos.filter(v => !v.localizador || !v.sale);
  const pasoListo = p => p.rs.every(hecha) && (p.id !== 'vuelos' || !vFaltan.length);
  const actual = (pasos.find(p => !pasoListo(p)) || { id: 'revisar' }).id;
  const ver0 = verPaso && (verPaso === 'revisar' || verPaso === 'ficha' || pasos.some(p => p.id === verPaso)) ? verPaso : (actual === 'revisar' && ficha?.f?.revisado ? 'ficha' : actual), ver = ver0 === 'ficha' && !ficha?.f?.revisado ? 'revisar' : ver0;
  const hechas = reservas.filter(hecha).length, it = itinerario(reservas, k, pnrs);
  const idx = id => id === 'revisar' ? pasos.length : id === 'ficha' ? pasos.length + 1 : pasos.findIndex(p => p.id === id);
  const revisado = !!ficha?.f?.revisado, lim = actual === 'revisar' ? pasos.length + (revisado ? 1 : 0) : idx(actual); // hasta qué paso se puede entrar
  const barra = `<div class=row style="gap:6px;flex-wrap:wrap;margin:10px 0">${[...pasos, { id: 'revisar', nom: 'Revisar itinerario', ico: '📋' }, { id: 'ficha', nom: 'Ficha de viaje', ico: '📄' }].map((p, i) => {
    const listo = p.id === 'revisar' ? !!ficha?.f?.revisado && actual === 'revisar' : p.id === 'ficha' ? !!ficha?.f?.canva?.edit : pasoListo(p), es = p.id === ver, bloq = idx(p.id) > lim;
    return `<a href="/caso/${c.id}?paso=${p.id}#reservar" style="text-decoration:none;padding:8px 12px;border-radius:999px;font-size:14px;border:2px solid ${es ? 'var(--azul)' : listo ? '#BFDCC9' : '#E1E5EA'};background:${listo ? '#F3FAF5' : '#fff'};color:${bloq ? '#9AA3AD' : 'inherit'};font-weight:${es ? 700 : 500}">${i + 1}. ${p.ico} ${p.nom}${listo ? ' ✓' : p.rs ? ` <span class=mut style="font-size:12px">${p.rs.filter(hecha).length}/${p.rs.length}</span>` : ''}</a>`; }).join('')}</div>`;
  let cuerpo;
  if (ver === 'ficha' && ficha) {
    const falt = ficha.faltan, hot = reservas.filter(r => tipoDe(r) === 'Hotel' && r.estado === 'confirmada');
    const L = (lab, inner) => `<label style="font-size:12px;color:#6B7580">${lab}<br>${inner}</label>`;
    const cv = ficha.f.canva, err = ficha.f.error;
    cuerpo = `<h3 style="margin:6px 0 2px">📄 Ficha de viaje</h3>
      ${cv?.edit ? `<div class=aviso style="display:block;margin:8px 0;background:#F3FAF5;border-color:#BFDCC9">✓ <b>La ficha ya está creada en Canva</b> con todo lo reservado. Abrila, retocala si querés, y pasá a Saldo. Se le manda en Pre-viaje, cuando ya pagó todo.</div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin:8px 0"><a class="btn p" href="${esc(cv.edit)}" target=_blank>🎨 Abrir en Canva</a><a class=btn href="/caso/${c.id}/ficha" target=_blank>👁 Ver la ficha</a><form method=post action=/caso/${c.id}/ficha/revisado style=margin:0 onsubmit="this.querySelector('button').textContent='Armando…';this.querySelector('button').disabled=true"><button title="Si cambiaste algo en las reservas">🔁 Volver a armarla</button></form></div>`
      : `${err ? `<div class="aviso rojo" style="display:block;margin:8px 0">No se pudo armar en Canva: ${esc(err)}</div>` : ''}<p class=mut style="margin:0 0 8px;font-size:13px">Se arma sola con lo reservado.</p>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin:8px 0"><form method=post action=/caso/${c.id}/ficha/revisado style=margin:0 onsubmit="this.querySelector('button').textContent='Armando la ficha en Canva…';this.querySelector('button').disabled=true"><button class=p>🎨 Armar en Canva</button></form><a class=btn href="/caso/${c.id}/ficha" target=_blank>👁 Ver la ficha</a></div>`}
      <details style="margin-top:8px;border:1px solid #E6EAEE;border-radius:10px;padding:8px 12px"><summary style="cursor:pointer;font-weight:600">✏️ Completar datos de la ficha <span class=mut style="font-weight:400">(opcional${falt.length ? ` · faltan ${falt.length}` : ''})</span></summary>
      ${falt.length ? `<div class=aviso style="display:block;margin:8px 0"><b>Para que quede completa, falta:</b><ul style="margin:4px 0 0 18px;padding:0">${falt.map(x => `<li>${esc(x.que)}</li>`).join('')}</ul><span class=mut style="font-size:12px">Lo que falte sale como "A confirmar".</span></div>` : '<div class=aviso style="margin:8px 0">✓ La ficha tiene todo.</div>'}
      <div style="border:1px solid #E6EAEE;border-radius:10px;padding:10px 12px;margin-top:8px"><b>Portada</b><form method=post action=/caso/${c.id}/ficha style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin-top:6px">${L('Título', `<input name=titulo value="${esc(ficha.f.titulo || '')}" placeholder="${esc(k?.viaje || 'Destino')}" style="width:220px">`)}${L('Foto de portada (link de la imagen)', `<input name=portada type=url value="${esc(ficha.f.portada || '')}" placeholder="Si no, usa la foto del primer hotel" style="width:320px">`)}<button>Guardar</button></form></div>
      ${pnrs.map(x => { const e = x.data?.equipaje || {}; return `<div style="border:1px solid ${x.data?.equipaje ? '#E6EAEE' : '#E8B4B8'};border-radius:10px;padding:10px 12px;margin-top:8px"><b>✈️ Equipaje · reserva ${esc(x.localizador || '')}</b><form method=post action=/pnr/${x.id}/equipaje style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin-top:6px">${L('Artículo personal', `<input name=personal value="${esc(e.personal || '')}" placeholder="Sí, mochila/cartera" style="width:180px">`)}${L('Equipaje de cabina', `<input name=cabina value="${esc(e.cabina || '')}" placeholder="Sí, hasta 10 kg" style="width:160px">`)}${L('Equipaje despachado', `<input name=despachado value="${esc(e.despachado || '')}" placeholder="No / 1 valija de 23 kg" style="width:180px">`)}<button>Guardar</button></form></div>`; }).join('')}
      ${hot.map(r => `<div style="border:1px solid ${ficha.faltan.some(x => x.donde === 'r' + r.id) ? '#E8B4B8' : '#E6EAEE'};border-radius:10px;padding:10px 12px;margin-top:8px"><b>🏨 ${esc(r.nombre || r.servicio)}</b><form method=post action="/reserva/${r.id}/info?volver=ficha">${fichaCampos(r, 'Hotel', null).replace('<details style="width:100%;margin-top:2px">', '<details style="width:100%;margin-top:2px" open>')}<button style="margin-top:6px">Guardar</button></form></div>`).join('')}
      </details>
      <div style="margin-top:14px;padding:12px 14px;border-radius:12px;background:#F3FAF5;border:1px solid #BFDCC9;display:flex;justify-content:space-between;gap:10px;align-items:center;flex-wrap:wrap"><span><b>¿Todo ok?</b> <span class=mut>La ficha queda guardada y se manda en Pre-viaje.</span></span><form method=post action=/caso/${c.id}/ficha/lista style=margin:0><input type=hidden name=pasar value=1><button class=p>✓ Listo, pasar a Saldo</button></form></div>`;
  } else if (ver === 'revisar') {
    const pend = reservas.filter(r => !hecha(r)).length;
    cuerpo = `<h3 style="margin:6px 0 2px">📋 Así queda el viaje</h3><p class=mut style="margin:0 0 4px;font-size:13px">Armado con lo que reservaste (fechas y códigos reales). En gris, lo que falta reservar.</p>
      ${it.problemas.length ? `<div class="aviso rojo" style="display:block;margin:8px 0"><b>Revisá antes de seguir:</b><ul style="margin:4px 0 0 18px;padding:0">${it.problemas.map(x => `<li>${x}</li>`).join('')}</ul></div>` : pend ? '' : '<div class=aviso style="margin:8px 0">✓ Todo cierra: cada noche tiene su hotel y las fechas están dentro del viaje.</div>'}
      ${it.html}${pnrs.length ? `<details style="margin-top:10px"><summary class=mut style="cursor:pointer">✈️ Detalle de los aéreos (pasajeros, tickets y costo)</summary>${pnrHtml(c, pnrs, k, true)}</details>` : ''}
      <div style="margin-top:14px;padding:12px 14px;border-radius:12px;background:#F3FAF5;border:1px solid #BFDCC9;display:flex;justify-content:space-between;gap:10px;align-items:center;flex-wrap:wrap"><span><b>¿Todo ok con el itinerario?</b> <span class=mut>${it.problemas.length ? "Hay cosas marcadas en rojo: revisalas antes." : "Si está todo bien, seguí."}</span></span>${pend || vFaltan.length ? `<span class=mut>${pend ? `Faltan ${pend} cosa${pend > 1 ? 's' : ''} por reservar. ` : ''}${vFaltan.length ? `Hay ${vFaltan.length} vuelo${vFaltan.length > 1 ? 's' : ''} sin localizador o sin fecha.` : ''}</span>` : `<form method=post action=/caso/${c.id}/ficha/revisado style=margin:0 onsubmit="${it.problemas.length ? "if(!confirm('Hay cosas en rojo en el itinerario. ¿Seguir igual?'))return false;" : ''}this.querySelector('button').textContent='Armando la ficha de viaje…';this.querySelector('button').disabled=true"><button class=p>✓ Ok, armar la ficha de viaje →</button></form>`}</div>`;
  } else {
    const p = pasos.find(x => x.id === ver), bloq = idx(ver) > idx(actual), ant = pasos[idx(actual)];
    cuerpo = `<h3 style="margin:6px 0 2px">${p.ico} Paso ${idx(ver) + 1}: ${p.nom}</h3>
      ${bloq ? `<div class=aviso style="margin:6px 0">Primero terminá <b>${ant.nom}</b>, así las fechas de acá se reservan sobre lo que ya está confirmado.</div>` : `<p class=mut style="margin:0;font-size:13px">Reservá cada uno con su proveedor y cargá el código y las fechas reales. Si no coinciden con la cotización, te avisa antes de guardar.</p>`}
      ${ver === 'vuelos' ? pnrHtml(c, pnrs, k) : ''}
      ${p.rs.map(r => fila(r, k, pasajeros, !bloq, cats)).join('')}
      ${ver === 'vuelos' ? checkinsHtml(c, vuelos) : ''}
      ${!bloq ? (() => { const sig = pasos[idx(ver) + 1] || { id: 'revisar', nom: 'Revisar itinerario' }, falta = p.rs.filter(r => !hecha(r)).length + (p.id === 'vuelos' ? vFaltan.length : 0);
        return `<div style="margin-top:14px;padding:12px 14px;border-radius:12px;background:${falta ? '#F7F8FA' : '#F3FAF5'};border:1px solid ${falta ? '#E1E5EA' : '#BFDCC9'};display:flex;justify-content:space-between;gap:10px;align-items:center;flex-wrap:wrap">
          <span>${falta ? `<b>¿Todo ok?</b> <span class=mut>Falta${falta > 1 ? 'n' : ''} ${falta} cosa${falta > 1 ? 's' : ''} de este paso para seguir.</span>` : `<b>✓ ¿Todo ok con ${p.nom.toLowerCase()}?</b> <span class=mut>Si está todo bien, seguí.</span>`}</span>
          ${falta ? `<button disabled style="opacity:.5">Sí, pasar a ${sig.nom} →</button>` : `<a class="btn p" href="/caso/${c.id}?paso=${sig.id}#reservar">Sí, pasar a ${sig.nom} →</a>`}</div>`; })() : ''}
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


// ——— reservas de Amadeus (PNR) pegadas por Sol ———
const AER = { JA: 'JetSMART', AR: 'Aerolíneas Argentinas', LA: 'LATAM', G3: 'Gol', AD: 'Azul', CM: 'Copa', AV: 'Avianca', H2: 'Sky', IB: 'Iberia', UX: 'Air Europa', AZ: 'ITA Airways', AF: 'Air France', KL: 'KLM', LH: 'Lufthansa', TK: 'Turkish', EK: 'Emirates', QR: 'Qatar', AA: 'American', UA: 'United', DL: 'Delta', AM: 'Aeroméxico', FO: 'Flybondi', VY: 'Vueling', FR: 'Ryanair', U2: 'easyJet', TP: 'TAP', BA: 'British Airways', ET: 'Ethiopian' };
const fl = f => { if (!f) return ''; const [y, m, d] = f.split('-').map(Number); return `${DS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d}/${m}`; };
const plata = (n, mon) => `${mon || 'USD'} ${Number(n || 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function pnrHtml(c, pnrs, k, soloVer) {
  const form = soloVer ? '' : `<details${pnrs.length ? '' : ' open'} style="margin:10px 0;padding:10px 12px;border:1px dashed #C9D3DD;border-radius:10px;background:#FAFCFE"><summary style="cursor:pointer;font-weight:700">📋 Pegar la reserva de Amadeus</summary>
    <p class=mut style="font-size:13px;margin:6px 0">Copiá la reserva entera de Amadeus (nombres, vuelos y las líneas FA PAX de los tickets) y pegala acá. Se cargan solos los vuelos, el localizador, los horarios, los tickets y el costo, y te avisa si algo no cierra.</p>
    <form method=post action=/caso/${c.id}/pnr><textarea name=texto rows=7 required style="font-family:ui-monospace,Menlo,monospace;font-size:12px" placeholder="1.APELLIDO/NOMBRE   2.APELLIDO/NOMBRE&#10;3  JA3826 S 08MAR 1 AEPREC HK6  0453 0955  08MAR  E  JA/X7LRUS&#10;FA PAX 974-5033503686 /ETWJ/USD282.80/18NOV26/...S3/P1"></textarea><p style="margin:6px 0 0"><button class=p>Leer y guardar</button></p></form></details>`;
  return form + pnrs.map(x => {
    const d = x.data || {}, ps = d.pasajeros || [], ts = d.tramos || [], tk = d.tickets || [];
    const celda = (p, s) => { const t = tk.find(t => t.pax === p.n && t.segs.includes(s.seg)); return t ? `<div style="font-size:12px">${esc(t.ticket)}</div><div class=mut style="font-size:12px">${plata(t.monto, t.moneda)}</div>` : '<span style="color:#B84A53;font-size:12px">sin ticket</span>'; };
    const th = 'style="text-align:left;padding:5px 8px;border-bottom:2px solid #E1E5EA;font-size:12px;color:#6B7580"', td = 'style="padding:5px 8px;border-bottom:1px solid #F0F2F4;vertical-align:top"';
    return `<div style="border:1px solid #DCE3EA;border-radius:12px;padding:12px;margin:10px 0;background:#fff">
      <div class=row style="justify-content:space-between;gap:8px;flex-wrap:wrap"><b>✈️ Reserva ${esc(x.localizador || 's/localizador')} · ${esc(AER[(ts[0] || {}).aerolinea] || (ts[0] || {}).aerolinea || '')} · ${ps.length} pasajero${ps.length === 1 ? '' : 's'}</b>
        <span class=row style="gap:8px;align-items:center"><span class="chip ve">Costo ${plata(x.costo, x.moneda)}</span>${soloVer ? '' : `<form method=post action=/pnr/${x.id}/borrar style=margin:0><button style="font-size:12px;padding:4px 10px" onclick="return confirm('¿Borrar esta reserva leída? Los vuelos marcados con ella vuelven a quedar sin reservar.')">Borrar</button></form>`}</span></div>
      ${(d.avisos || []).length ? `<div class="aviso rojo" style="display:block;margin:8px 0"><b>Revisá:</b><ul style="margin:4px 0 0 18px;padding:0">${d.avisos.map(a => `<li>${esc(a)}</li>`).join('')}</ul></div>` : '<div class=aviso style="margin:8px 0">✓ Todo cierra: vuelos confirmados (HK) y cada pasajero tiene su ticket.</div>'}
      <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:14px"><tr><th ${th}>Vuelo</th><th ${th}>Fecha</th><th ${th}>Tramo</th><th ${th}>Sale</th><th ${th}>Llega</th><th ${th}>Clase</th><th ${th}>Estado</th></tr>
        ${ts.map(s => `<tr><td ${td}><b>${esc(s.vuelo)}</b></td><td ${td}>${fl(s.fecha)}</td><td ${td}>${esc(s.desde)} → ${esc(s.hasta)}</td><td ${td}>${esc(s.sale || '')}</td><td ${td}>${esc(s.llega || '')}${s.llega_fecha && s.llega_fecha !== s.fecha ? ` <span class=mut>(${fl(s.llega_fecha)})</span>` : ''}</td><td ${td}>${esc(s.clase)}</td><td ${td}>${s.estado === 'HK' ? '<span class="chip ve" style="font-size:11px">HK confirmado</span>' : `<span class="chip op" style="font-size:11px">${esc(s.estado)}</span>`}</td></tr>`).join('')}</table></div>
      <div style="overflow-x:auto;margin-top:8px"><table style="width:100%;border-collapse:collapse;font-size:14px"><tr><th ${th}>Pasajero</th>${ts.map(s => `<th ${th}>${esc(s.vuelo)} · ${fl(s.fecha)}</th>`).join('')}<th ${th} style="text-align:right">Total</th></tr>
        ${ps.map(p => `<tr><td ${td}>${p.n}. <b>${esc(p.apellido)}</b>/${esc(p.nombre)}</td>${ts.map(s => `<td ${td}>${celda(p, s)}</td>`).join('')}<td ${td} style="text-align:right">${plata(tk.filter(t => t.pax === p.n).reduce((a, t) => a + (t.monto || 0), 0), x.moneda)}</td></tr>`).join('')}
        ${tk.filter(t => !t.pax).map(t => `<tr><td ${td} colspan=${ts.length + 1}><span style="color:#B84A53">Ticket cortado ${esc(t.ticket)}</span> <span class=mut>(no dice pasajero ni vuelo)</span></td><td ${td} style="text-align:right">${plata(t.monto, t.moneda)}</td></tr>`).join('')}
        <tr><td ${td} colspan=${ts.length + 1}><b>Costo total del aéreo</b></td><td ${td} style="text-align:right"><b>${plata(x.costo, x.moneda)}</b></td></tr></table></div>
      <div class=mut style="font-size:12px;margin-top:6px">Cargado por ${esc(x.quien || '')} el ${new Date(x.creado).toLocaleDateString('es-AR')}.</div></div>`;
  }).join('') + (() => { const tot = pnrs.reduce((a, x) => a + (+x.costo || 0), 0), cot = (pnrs[pnrs.length - 1]?.data || {}).cotizado; if (!pnrs.length || !cot) return '';
    const dif = Math.round((tot - cot) * 100) / 100; return `<div style="padding:10px 12px;border-radius:10px;background:${dif > 0 ? '#FDF3F4' : '#F3FAF5'};margin:6px 0"><b>Aéreos en total: ${plata(tot, pnrs[0].moneda)}</b> · se cotizó ${plata(cot, pnrs[0].moneda)} · ${dif > 0 ? `<span style="color:#B84A53">costó ${plata(dif, pnrs[0].moneda)} más</span>` : dif < 0 ? `costó ${plata(-dif, pnrs[0].moneda)} menos` : 'igual a lo cotizado'}</div>`; })();
}

// el vuelo reservado completa su check-in (localizador y fecha) para que el aviso salga solo
async function checkins(r, b = {}) {
  if (!r.codigo) return;
  const { aerolineaDe } = require('./viaje'), info = aerolineaDe(r.proveedor);
  const tramos = esIV(r) ? [['ida', r.f1, r.hora, b.desde], ['vuelta', r.f2, r.hora2, b.desde2]] : [['intermedio', r.f1, r.hora, b.desde]];
  for (const [tr, fe, h, ap] of tramos) {
    const v = await one(`select id from vuelos where caso_id=$1 and tramo=$2 and localizador is null order by id limit 1`, [r.caso_id, tr]); if (!v) continue;
    const sale = fe ? instante(fe, h || '12:00', String(ap || '').trim().toUpperCase()).fecha : null;
    await q(`update vuelos set localizador=$2, sale=$3, numero=coalesce(nullif($4,''), numero), aerolinea=coalesce(aerolinea, $5), horas=coalesce($6, horas), aviso_en=null where id=$1`, [v.id, r.codigo, sale, String(b.numero || '').trim().toUpperCase(), info ? info.nombre : (r.proveedor || null), info ? info.horas : null]);
  }
}

// ——— check-ins: un vuelo por tramo, con su localizador, salida y cuándo abre el check-in ———
const TZ = {};
[['America/Argentina/Buenos_Aires', 'AEP EZE COR MDZ BRC IGR USH FTE SLA TUC NQN ROS MDQ CRD REL JUJ CTC PSS RES SDE LUQ RGL VDM'], ['America/Sao_Paulo', 'GRU GIG SDU CGH VCP FLN SSA REC NAT FOR MCZ BPS POA CWB IGU BSB CNF JPA AJU NVT'],
 ['America/Montevideo', 'MVD PDP'], ['America/Santiago', 'SCL'], ['America/Lima', 'LIM CUZ'], ['America/Bogota', 'BOG CTG MDE ADZ'], ['America/Panama', 'PTY'], ['America/Costa_Rica', 'SJO LIR'],
 ['America/New_York', 'MIA JFK EWR LGA MCO FLL ATL BOS IAD'], ['America/Chicago', 'ORD DFW IAH'], ['America/Los_Angeles', 'LAX SFO LAS'], ['America/Cancun', 'CUN'], ['America/Mexico_City', 'MEX'],
 ['America/Santo_Domingo', 'PUJ SDQ'], ['America/Aruba', 'AUA'], ['America/Curacao', 'CUR'], ['America/Havana', 'HAV VRA'], ['America/Asuncion', 'ASU'], ['America/La_Paz', 'VVI LPB'],
 ['Europe/Madrid', 'MAD BCN AGP PMI SVQ VLC IBZ'], ['Europe/Rome', 'FCO MXP LIN VCE FLR NAP BLQ PSA CTA'], ['Europe/Paris', 'CDG ORY NCE'], ['Europe/London', 'LHR LGW STN'], ['Europe/Amsterdam', 'AMS'],
 ['Europe/Berlin', 'FRA MUC BER'], ['Europe/Lisbon', 'LIS OPO'], ['Europe/Istanbul', 'IST'], ['Europe/Athens', 'ATH JTR JMK'], ['Europe/Zurich', 'ZRH GVA'], ['Europe/Prague', 'PRG'], ['Europe/Vienna', 'VIE'],
 ['Asia/Qatar', 'DOH'], ['Asia/Dubai', 'DXB'], ['Asia/Bangkok', 'BKK HKT'], ['Asia/Tokyo', 'NRT HND KIX'], ['Asia/Shanghai', 'PEK PVG'], ['Asia/Singapore', 'SIN']].forEach(([tz, c]) => c.split(' ').forEach(x => TZ[x] = tz));
// hora local de un aeropuerto → instante real
function instante(fecha, hora, iata) {
  const tz = TZ[iata]; const [y, m, d] = fecha.split('-').map(Number), [hh, mm] = (hora || '12:00').split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  if (!tz) return { fecha: new Date(guess + 3 * 3600e3), conocido: false };
  const off = t => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(t)).map(x => [x.type, x.value])); return Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute) - t; };
  return { fecha: new Date(guess - off(guess - off(guess))), conocido: true };
}
const enAR = d => d ? new Date(d).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';

// ida = sale de Argentina, vuelta = llega a Argentina, el resto son vuelos del medio
// (si no conozco los aeropuertos: el primero es la ida y el último, si vuelve al origen, la vuelta)
const AR = a => TZ[a] === 'America/Argentina/Buenos_Aires';
function tipoTramo(s, i, ts) {
  if (TZ[s.desde] || TZ[s.hasta]) return AR(s.desde) && !AR(s.hasta) ? 'ida' : AR(s.hasta) && !AR(s.desde) ? 'vuelta' : 'intermedio';
  return i === 0 ? 'ida' : i === ts.length - 1 && s.hasta === ts[0].desde ? 'vuelta' : 'intermedio';
}
async function sincronizarCheckins(casoId, d) {
  const { aerolineaDe } = require('./viaje'), crypto = require('crypto');
  const ts = [...d.tramos].sort((a, b) => (a.fecha + a.sale < b.fecha + b.sale ? -1 : 1));
  const apellidos = d.pasajeros.map(p => p.apellido).join(', ') || null;
  const avisos = [];
  for (const [i, s] of ts.entries()) {
    const tramo = tipoTramo(s, i, ts);
    const aer = AER[s.aerolinea] || s.aerolinea, info = aerolineaDe(aer), sale = instante(s.fecha, s.sale, s.desde);
    if (!sale.conocido) avisos.push(`No conozco el horario de ${s.desde}: tomé la hora de ${s.vuelo} como hora argentina. Revisá cuándo abre el check-in.`);
    if (!info) avisos.push(`No sé con cuánta anticipación abre el check-in de ${aer}: puse 48 h. Revisalo en el check-in.`);
    const v = await one(`select * from vuelos where caso_id=$1 and hecho_en is null and (numero=$2 or (localizador is null and tramo=$3)) order by (numero=$2) desc nulls last, id limit 1`, [casoId, s.vuelo, tramo]);
    const vals = [aer, s.vuelo, d.localizador, sale.fecha, info ? info.horas : 48, apellidos];
    if (v) await q(`update vuelos set aerolinea=$2, numero=$3, localizador=$4, sale=$5, horas=$6, apellidos=$7, tramo=$8, aviso_en=null where id=$1`, [v.id, ...vals, tramo]);
    else await q(`insert into vuelos(caso_id,tramo,aerolinea,numero,localizador,sale,horas,apellidos,token) values($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [casoId, tramo, ...vals, crypto.randomBytes(12).toString('hex')]);
  }
  // los check-ins vacíos que armó la cotización y quedaron sin usar se borran, así no queda ninguno "sin localizador"
  // (solo ida y vuelta: un viaje tiene una sola; los vuelos del medio pueden ser de otra reserva y quedan pendientes)
  const tipos = [...new Set(ts.map((s, i) => tipoTramo(s, i, ts)))].filter(t => t !== 'intermedio');
  if (tipos.length) await q(`delete from vuelos where caso_id=$1 and localizador is null and sale is null and hecho_en is null and tramo = any($2::text[])`, [casoId, tipos]);
  return avisos;
}

function checkinsHtml(c, vuelos) {
  if (!vuelos.length) return '';
  const { aerolineaDe } = require('./viaje'), T = { ida: 'Ida', vuelta: 'Vuelta', intermedio: 'Vuelo intermedio' };
  return `<h3 style="margin:16px 0 4px">🛫 Check-ins de este viaje</h3><p class=mut style="margin:0 0 6px;font-size:13px">Cuando abre el check-in te aparece la alerta en Inicio. Todos tienen que tener localizador y fecha para seguir.</p>
    ${vuelos.map(v => { const falta = !v.localizador || !v.sale, ab = v.sale ? new Date(new Date(v.sale).getTime() - (v.horas || 48) * 3600e3) : null, info = aerolineaDe(v.aerolinea);
      return `<div style="padding:8px 12px;border:1px solid ${falta ? '#E8B4B8' : '#DCE3EA'};background:${falta ? '#FDF3F4' : '#fff'};border-radius:10px;margin-top:6px;display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center">
        <span><b>${T[v.tramo] || esc(v.tramo)}</b> · ${esc([v.aerolinea, v.numero].filter(Boolean).join(' ') || 'aerolínea sin cargar')}${v.localizador ? ` · <span class="chip ve" style="font-size:11px">${esc(v.localizador)}</span>` : ''}
          <div class=mut style="font-size:13px">${v.sale ? `Sale ${enAR(v.sale)} (hora argentina)` : ''}${falta ? `<span style="color:#B84A53">${!v.localizador ? 'Falta el localizador' : ''}${!v.localizador && !v.sale ? ' y ' : ''}${!v.sale ? 'falta la fecha' : ''}</span>` : ` · <b>abre el check-in ${enAR(ab)}</b> (${v.horas || 48} h antes${info ? ' · ' + esc(info.web) : ''})`}</div></span>
        <a class=btn href="/vuelo/${v.id}" style="font-size:13px">${falta ? 'Completar' : 'Ver / cambiar'}</a></div>`; }).join('')}`;
}

// en Inicio: viajes en Reservando con vuelos sin reservar (a los 2 días, o antes si el viaje está cerca)
async function alertaInicio() {
  const cs = await q(`select c.id, c.sale, p.nombre, coalesce(c.docs_ok_en, c.actualizado) desde,
      (select array_agg(split_part(r.servicio,' · ',2) order by coalesce(r.dia,999)) from reservas r where r.caso_id=c.id and coalesce(r.tipo, split_part(r.servicio,' · ',1))='Aéreo' and r.estado<>'no_aplica' and (r.estado<>'confirmada' or r.codigo is null)) faltan,
      (select count(*) from vuelos v where v.caso_id=c.id and (v.localizador is null or v.sale is null) and v.hecho_en is null)::int sin_loc
    from casos c join personas p on p.id=c.persona_id where c.fase='venta' and c.etapa='reservando' and coalesce(c.prueba,false)=false`);
  const hoy = Date.now(), lista = cs.filter(c => (c.faltan && c.faltan.length) || c.sin_loc)
    .map(c => ({ ...c, dias: c.sale ? Math.ceil((new Date(c.sale) - hoy) / 864e5) : null, hace: Math.floor((hoy - new Date(c.desde)) / 864e5) }))
    .filter(c => c.hace >= 2 || (c.dias != null && c.dias <= 30)).sort((a, b) => (a.dias ?? 9999) - (b.dias ?? 9999));
  if (!lista.length) return '';
  const urg = c => c.dias != null && c.dias <= 30;
  return `<div class="card" style="border:2px solid ${lista.some(urg) ? '#B84A53' : '#E3A23B'};background:${lista.some(urg) ? '#FFF5F4' : '#FFFAF0'}"><h2 style="margin:0">✈️ Vuelos sin reservar · ${lista.length} viaje${lista.length > 1 ? 's' : ''}</h2>
    ${lista.map(c => { const n = (c.faltan || []).length; return `<a href="/caso/${c.id}?paso=vuelos#reservar" style="display:block;text-decoration:none;color:inherit;padding:10px 0;border-top:1px solid #EFE3D6;margin-top:8px">
      <b>${esc(c.nombre)}</b>: ${n ? `falta reservar ${n} vuelo${n > 1 ? 's' : ''} (${c.faltan.map(esc).join(', ')})` : `${c.sin_loc} check-in${c.sin_loc > 1 ? 's' : ''} sin localizador o sin fecha`}
      <div style="font-size:13px;${urg(c) ? 'color:#B84A53;font-weight:700' : 'color:#6B7580'}">${c.dias != null ? (c.dias <= 0 ? 'El viaje ya salió' : `Viajan en ${c.dias} día${c.dias > 1 ? 's' : ''}`) : 'Sin fecha de viaje'} · en Reservando hace ${c.hace} día${c.hace === 1 ? '' : 's'}</div></a>`; }).join('')}</div>`;
}

// ——— catálogo: cada cosa que se reserva queda guardada para la próxima cotización ———
const BASES = ['Hotel', 'Traslado', 'Tren', 'Ferry', 'Bus', 'Auto', 'Excursión', 'Asistencia'];
async function alCatalogo(r, k, soloInfo) {
  const t0 = tipoDe(r); if (t0 === 'Aéreo') return;
  const base = BASES.find(b => t0 === b || t0.startsWith(b + ' ')) || 'Otro', resto = base !== t0 && base !== 'Asistencia' ? t0.slice(base.length).trim() : '';
  const pt = String(r.servicio || '').split(' · ').slice(1).filter(x => !/^d[ií]as? \d|^\d+ noches?$/.test(x));
  let nombre, ciudad, agencia = (/\(([^)]+)\)/.exec(r.proveedor || '') || [])[1] || null;
  if (r.nombre) { nombre = r.nombre; ciudad = resto || (base === 'Asistencia' ? null : pt[0]) || null; }
  else if (resto) { nombre = pt.find(x => !/★/.test(x)); if (!nombre) return; ciudad = resto; agencia = agencia || (pt.length ? sinAgencia(r.proveedor) : null); } // formato viejo: "Hotel Florencia · nombre", proveedor = agencia
  else { nombre = sinAgencia(r.proveedor) || pt.join(' · '); ciudad = base === 'Asistencia' ? null : pt[0] || null; }
  if (!nombre || nombre.length < 3) return;
  const categoria = pt.find(x => /★/.test(x)) || null, pax = Math.max(1, +k?.pax || 1), n = base === 'Hotel' ? noches(r.f1, r.f2) : 0;
  const unidad = base === 'Hotel' ? 'noche' : 'persona', cu = r.costo == null ? null : Math.round((base === 'Hotel' ? r.costo / Math.max(1, n) : r.costo / pax) * 100) / 100;
  const info = r.info && base === 'Hotel' ? Object.fromEntries(['direccion', 'foto', 'habitacion', 'regimen', 'checkin', 'checkout', 'extras'].filter(x => r.info[x]).map(x => [x, r.info[x]])) : null;
  await q(`insert into catalogo(tipo, nombre, ciudad, categoria, proveedor, link, costo, moneda, unidad, costo_unidad, nota, ultimo_caso, info) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
    on conflict (lower(tipo), lower(nombre), lower(coalesce(ciudad,''))) do update set info=coalesce(catalogo.info,'{}'::jsonb) || coalesce(excluded.info,'{}'::jsonb), categoria=coalesce(excluded.categoria, catalogo.categoria), proveedor=coalesce(excluded.proveedor, catalogo.proveedor), link=coalesce(excluded.link, catalogo.link),
      costo=coalesce(excluded.costo, catalogo.costo), moneda=excluded.moneda, unidad=excluded.unidad, costo_unidad=coalesce(excluded.costo_unidad, catalogo.costo_unidad), nota=coalesce(excluded.nota, catalogo.nota),
      veces=catalogo.veces + ${soloInfo ? 0 : 1}, ultimo_caso=excluded.ultimo_caso, actualizado=now()`,
    [base, nombre, ciudad, categoria, agencia, /^https?:\/\/\S+$/.test(r.link || '') ? r.link : null, r.costo, k?.moneda || 'USD', unidad, cu, r.nota || null, r.caso_id, info && Object.keys(info).length ? JSON.stringify(info) : null]);
}

async function aereosAlCatalogo(d, casoId) {
    for (const t of d.tramos) {
    const tk = d.tickets.filter(x => x.segs.includes(t.seg) && x.monto != null), pp = tk.length ? Math.round(tk.reduce((a, x) => a + x.monto / Math.max(1, x.segs.length), 0) / tk.length * 100) / 100 : null;
    await q(`insert into catalogo(tipo, nombre, ciudad, categoria, proveedor, costo, moneda, unidad, costo_unidad, nota, ultimo_caso) values('Aéreo',$1,$2,$3,'Amadeus',$4,$5,'pasaje',$4,$6,$7)
      on conflict (lower(tipo), lower(nombre), lower(coalesce(ciudad,''))) do update set costo=coalesce(excluded.costo, catalogo.costo), costo_unidad=coalesce(excluded.costo_unidad, catalogo.costo_unidad), nota=excluded.nota, veces=catalogo.veces + 1, ultimo_caso=excluded.ultimo_caso, actualizado=now()`,
      [`${AER[t.aerolinea] || t.aerolinea} ${t.vuelo}`, `${t.desde} → ${t.hasta}`, `clase ${t.clase}`, pp, d.moneda, `Sale ${t.sale || ''}, llega ${t.llega || ''} · tarifa de ${fl(t.fecha)}`, casoId]);
  }
}

function rutas(app, { wrap, log, page }) {
  setTimeout(async () => { try {
    if (await one("select 1 from ajustes where clave='catalogo_v3'")) return;
    await q('delete from catalogo');
    for (const r of await q(`select * from reservas where estado='confirmada'`)) await alCatalogo(r, await one(`select * from cotizaciones where caso_id=$1 and estado='aceptada' order by id desc limit 1`, [r.caso_id]));
    await q("insert into ajustes(clave,valor) values('catalogo_v3','1') on conflict do nothing");
  } catch (e) { console.error('catálogo inicial', e.message); } }, 5000);
  setTimeout(async () => { try {
    if (await one("select 1 from ajustes where clave='catalogo_aereos'")) return;
    for (const x of await q('select * from pnrs order by id')) if (x.data) await aereosAlCatalogo(x.data, x.caso_id);
    await q("insert into ajustes(clave,valor) values('catalogo_aereos','1') on conflict do nothing");
  } catch (e) { console.error('catálogo inicial', e.message); } }, 5000);
  app.get('/catalogo', wrap(async (req, res) => {
    const b = String(req.query.q || '').trim(), t = String(req.query.tipo || '');
    const filas = await q(`select * from catalogo where ($1 = '' or nombre ilike '%'||$1||'%' or ciudad ilike '%'||$1||'%' or proveedor ilike '%'||$1||'%') and ($2 = '' or tipo = $2) order by tipo, ciudad nulls last, nombre`, [b, t]);
    const tipos = (await q('select tipo, count(*)::int n from catalogo group by tipo order by tipo'));
    const ICO = { 'Aéreo': '✈️', Hotel: '🏨', Traslado: '🚐', Tren: '🚆', Ferry: '⛴️', Bus: '🚌', Auto: '🚗', 'Excursión': '🎟️', Asistencia: '🛡️', Otro: '•' };
    const ORDEN = ['Aéreo', 'Hotel', 'Traslado', 'Tren', 'Ferry', 'Bus', 'Auto', 'Excursión', 'Asistencia', 'Otro'], total = (await one('select count(*)::int n from catalogo')).n;
    const NOM = { 'Aéreo': 'Aéreos', Hotel: 'Hoteles', Traslado: 'Traslados', Tren: 'Trenes', Ferry: 'Ferries', Bus: 'Buses', Auto: 'Autos', 'Excursión': 'Excursiones', Asistencia: 'Asistencia al viajero', Otro: 'Otros' };
    const url = x => /^https?:\/\/\S+$/.test(x || '') ? x : null;
    const grupos = [...new Set(filas.map(x => x.tipo))].sort((a, c) => ORDEN.indexOf(a) - ORDEN.indexOf(c));
    const item = x => `<details class=cat><summary><span>${ICO[x.tipo] || '•'} <b>${esc(x.nombre)}</b>${x.categoria ? ` <span class=mut>${esc(x.categoria)}</span>` : ''}${x.ciudad ? ` <span class=mut>· ${esc(x.ciudad)}</span>` : ''}</span>
        <span style="white-space:nowrap">${x.costo_unidad != null ? `<b>${plata(x.costo_unidad, x.moneda)}</b> <span class=mut style="font-size:12px">/${x.unidad === 'noche' ? 'noche' : x.unidad === 'pasaje' ? 'pasaje' : 'pers.'}</span>` : '<span class=mut>sin costo</span>'}</span></summary>
      <div style="padding:4px 0 10px 28px;font-size:14px;line-height:1.6">
        ${x.proveedor ? `<div><span class=mut>Reservado por:</span> ${esc(x.proveedor)}</div>` : ''}${x.nota ? `<div><span class=mut>Notas:</span> ${esc(x.nota)}</div>` : ''}
        <div><span class=mut>Último costo:</span> ${x.costo != null ? `${plata(x.costo, x.moneda)} en total` : '—'} · ${new Date(x.actualizado).toLocaleDateString('es-AR', { day: 'numeric', month: 'short', year: 'numeric' })} · usado ${x.veces} ${x.veces === 1 ? 'vez' : 'veces'}</div>
        <div>${url(x.link) ? `<a href="${esc(x.link)}" target=_blank rel=noopener>Abrir web ↗</a>` : ''}${url(x.link) && x.ultimo_caso ? ' · ' : ''}${x.ultimo_caso ? `<a href="/caso/${x.ultimo_caso}">Ver el último viaje</a>` : ''}</div></div></details>`;
    page(req, res, 'Catálogo', `<style>.cat{border-bottom:1px solid #F0F2F4}.cat summary{display:flex;justify-content:space-between;gap:10px;padding:9px 2px;cursor:pointer;list-style:none}.cat summary::-webkit-details-marker{display:none}.cat[open] summary{background:#FAFCFE}</style>
      <h1>Catálogo</h1><p class=mut>Todo lo que ya reservaron queda acá solo, con el último costo. Tocá uno para ver el detalle.</p>
      <form class=row style="gap:8px;margin:10px 0;flex-wrap:wrap"><input name=q value="${esc(b)}" placeholder="Buscar: Roma, Quirinale, Booking…" style="max-width:320px">${t ? `<input type=hidden name=tipo value="${esc(t)}">` : ''}<button>Buscar</button></form>
      <div class=row style="gap:6px;flex-wrap:wrap;margin:0 0 12px">${[['', 'Todo', '', total], ...ORDEN.map(x => [x, NOM[x] || x, ICO[x] || '•', (tipos.find(y => y.tipo === x) || {}).n || 0]).filter(x => x[3] || x[0] === t)].map(([v, nom, ico, n]) => `<a href="/catalogo?tipo=${encodeURIComponent(v)}${b ? '&q=' + encodeURIComponent(b) : ''}" style="text-decoration:none;padding:6px 12px;border-radius:999px;font-size:14px;border:2px solid ${t === v ? 'var(--azul)' : '#E1E5EA'};background:${t === v ? '#EEF4F8' : '#fff'};color:${n ? 'inherit' : '#9AA3AD'};font-weight:${t === v ? 700 : 500}">${ico} ${nom} <span class=mut style="font-size:12px">${n}</span></a>`).join('')}</div>
      ${filas.length ? grupos.map(g => `<div class=card style="padding-top:10px"><h2 style="margin:0 0 4px;font-size:17px">${ICO[g] || '•'} ${NOM[g] || esc(g)} <span class=mut style="font-weight:400;font-size:14px">${filas.filter(x => x.tipo === g).length}</span></h2>${filas.filter(x => x.tipo === g).map(item).join('')}</div>`).join('') : '<div class=card><p class=mut>Todavía no hay nada. Se va llenando solo cuando marcan cosas como reservadas.</p></div>'}`);
  }));

  app.post('/reserva/:id/marcar', wrap(async (req, res) => {
    const b = req.body, r0 = await one('select * from reservas where id=$1', [req.params.id]); if (!r0) return res.status(404).send('No existe');
    const t = tipoDe(r0), f = x => /^\d{4}-\d{2}-\d{2}$/.test(x || '') ? x : null, cod = String(b.codigo || '').trim().slice(0, 60);
    if ((t === 'Aéreo' || t === 'Hotel') && !cod) return res.redirect(`/caso/${r0.caso_id}#reservar`);
    if (t === 'Hotel' && (!f(b.f1) || !f(b.f2) || b.f2 <= b.f1)) return res.redirect(`/caso/${r0.caso_id}#reservar`);
    if (t !== 'Aéreo' && (b.costo === undefined || b.costo === '' || isNaN(+b.costo))) return res.redirect(`/caso/${r0.caso_id}#reservar`);
    const link = /^https?:\/\/\S+$/.test(String(b.link || '').trim()) ? String(b.link).trim().slice(0, 500) : null, costo = b.costo !== undefined && b.costo !== '' && !isNaN(+b.costo) ? +b.costo : null;
    const r = await one(`update reservas set estado='confirmada', codigo=nullif($2,''), f1=$3, f2=$4, hora=nullif($5,''), hora2=nullif($6,''), reservada_en=now(), reservada_por=$7,
        nombre=coalesce(nullif($8,''), nombre), link=coalesce($9, link), costo=coalesce($10, costo), nota=coalesce(nullif($11,''), nota), info=coalesce(info,'{}'::jsonb) || $12::jsonb where id=$1 returning *`,
      [r0.id, cod, f(b.f1), f(b.f2), String(b.hora || '').slice(0, 5), String(b.hora2 || '').slice(0, 5), req.session.quien, String(b.nombre || '').trim().slice(0, 150), link, costo, String(b.nota || '').trim().slice(0, 300), JSON.stringify(leerInfo(b))]);
    await log(r.caso_id, req.session.quien, `Reservado: ${r.servicio}${r.f1 ? ' · ' + lindo(r.f1) + (r.f2 ? ' → ' + lindo(r.f2) : '') : ''}${r.codigo ? ' (código ' + r.codigo + ')' : ''}.`);
    if (t === 'Aéreo') await checkins(r, b);
    else await alCatalogo(r, await one(`select * from cotizaciones where caso_id=$1 and estado='aceptada' order by id desc limit 1`, [r.caso_id]));
    res.redirect(`/caso/${r.caso_id}#reservar`);
  }));

  // Sol pega la reserva de Amadeus: se guarda todo y se marcan los vuelos
  app.post('/caso/:id/pnr', wrap(async (req, res) => {
    const c = await one('select c.*, p.nombre from casos c join personas p on p.id=c.persona_id where c.id=$1', [req.params.id]); if (!c) return res.status(404).send('No existe');
    const k = await one(`select * from cotizaciones where caso_id=$1 and estado='aceptada' order by id desc limit 1`, [c.id]);
    const texto = String(req.body.texto || '').slice(0, 50000), d = require('./pnr').leer(texto, ymd(k?.sale));
    if (!d.tramos.length) { await log(c.id, req.session.quien, 'Pegó una reserva de Amadeus pero no se encontraron vuelos en el texto.'); return res.redirect(`/caso/${c.id}?paso=vuelos&pnr=nada#reservar`); }
    // pasajeros: los compara con los del viaje y suma los que faltan
    const norm = x => String(x || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().split(/[^A-Z]+/).filter(Boolean);
    const pax = await q('select p.id, p.nombre from caso_pasajeros cp join personas p on p.id=cp.persona_id where cp.caso_id=$1', [c.id]);
    const titular = await one('select id, nombre from personas where id=$1', [c.persona_id]);
    const esta = (pp, lista) => lista.find(x => { const t = norm(x.nombre); return norm(pp.apellido).slice(0, 1).every(w => t.includes(w)) && norm(pp.nombre).slice(0, 1).every(w => t.includes(w)); }); // primer apellido y primer nombre (en WhatsApp suele faltar el segundo apellido)
    const tit = s => s.toLowerCase().replace(/(^|[ '-])\S/g, m => m.toUpperCase());
    const sumados = [];
    for (const pp of d.pasajeros) {
      if (esta(pp, pax)) continue;
      let pid = esta(pp, [titular]) ? titular.id : null;
      if (!pid) pid = (await one(`insert into personas(nombre, origen) values($1,'Pasajero') returning id`, [tit(`${pp.nombre} ${pp.apellido}`)])).id;
      await q('insert into caso_pasajeros(caso_id, persona_id) values($1,$2) on conflict do nothing', [c.id, pid]); sumados.push(tit(`${pp.nombre} ${pp.apellido}`));
    }
    for (const x of pax) if (d.pasajeros.length && !d.pasajeros.some(pp => esta(pp, [x]))) d.avisos.push(`${x.nombre} está como pasajero del viaje pero no aparece en esta reserva.`);
    if (k?.pax && d.pasajeros.length && d.pasajeros.length !== +k.pax) d.avisos.push(`La reserva tiene ${d.pasajeros.length} pasajeros y la cotización era para ${k.pax}.`);
    // costo cotizado del aéreo (lo que se vendió)
    const itemsA = (k?.items || []).filter(i => i.item === 'Aéreo');
    d.cotizado = Math.round(itemsA.reduce((a, i) => a + (+i.costo || 0), 0) * 100) / 100 || null;
    if (sumados.length) d.sumados = sumados;
    const x = await one('insert into pnrs(caso_id, texto, data, localizador, costo, moneda, quien) values($1,$2,$3,$4,$5,$6,$7) returning *', [c.id, texto, JSON.stringify(d), d.localizador, d.costo, d.moneda, req.session.quien]);
    // marca los vuelos: ida y vuelta (primero y último tramo) o cada tramo con su fecha
    const ts = [...d.tramos].sort((a, b) => (a.fecha + a.sale < b.fecha + b.sale ? -1 : 1));
    const aereos = (await q(`select * from reservas where caso_id=$1 and coalesce(tipo, split_part(servicio,' · ',1))='Aéreo' and estado<>'no_aplica' order by coalesce(dia,999), id`, [c.id]));
    const libres = aereos.filter(r => r.estado !== 'confirmada');
    const usados = new Set(), marcar = async (r, a, b) => {
      const pl = plan(r, k), costo = Math.round(d.tickets.filter(t => t.segs.some(sg => [a, b].filter(Boolean).some(s => s.seg === sg))).reduce((s, t) => s + (t.monto || 0), 0) * 100) / 100;
      const r2 = await one(`update reservas set estado='confirmada', codigo=$2, f1=$3, hora=$4, f2=$5, hora2=$6, costo=$7, pnr_id=$8, reservada_en=now(), reservada_por=$9, proveedor=$10 where id=$1 returning *`, [r.id, d.localizador, a.fecha, a.sale, b ? b.fecha : null, b ? b.sale : null, costo || null, x.id, req.session.quien, AER[a.aerolinea] || a.aerolinea]);
      if (pl.f1 && pl.f1 !== a.fecha) d.avisos.push(`${a.vuelo} sale el ${fl(a.fecha)} y en la cotización decía ${fl(pl.f1)}.`);
      if (b && pl.f2 && pl.f2 !== b.fecha) d.avisos.push(`${b.vuelo} (vuelta) sale el ${fl(b.fecha)} y en la cotización decía ${fl(pl.f2)}.`);
      [a, b].filter(Boolean).forEach(s => usados.add(s.seg)); void r2;
    };
    const iv = libres.find(esIV);
    if (iv && ts.length >= 2 && ts[ts.length - 1].hasta === ts[0].desde) await marcar(iv, ts[0], ts[ts.length - 1]);
    for (const s of ts.filter(s => !usados.has(s.seg))) { const r = libres.find(r => !esIV(r) && r.estado !== 'confirmada' && plan(r, k).f1 === s.fecha && !usados.has('r' + r.id)); if (r) { usados.add('r' + r.id); r.estado = 'confirmada'; await marcar(r, s); } }
    const resto = ts.filter(s => !usados.has(s.seg));
    if (resto.length) { // vuelos que no estaban en la cotización: se agregan como reservas nuevas, ya confirmadas
      const vuelta = resto.length >= 2 && resto[resto.length - 1].hasta === resto[0].desde;
      const grupos = vuelta ? [[resto[0], resto[resto.length - 1]], ...resto.slice(1, -1).map(s => [s])] : resto.map(s => [s]);
      for (const [a, b] of grupos) {
        const r = await one(`insert into reservas(caso_id, servicio, tipo, proveedor) values($1,$2,'Aéreo',$3) returning *`, [c.id, `Aéreo · ${a.desde} – ${a.hasta}${b ? ` / ${b.desde} – ${b.hasta} · Ida y vuelta` : ''}`, AER[a.aerolinea] || a.aerolinea]);
        await marcar(r, a, b);
      }
    }
    d.avisos.push(...await sincronizarCheckins(c.id, d));
    await q('update pnrs set data=$2 where id=$1', [x.id, JSON.stringify(d)]);
    await aereosAlCatalogo(d, c.id);
    await log(c.id, req.session.quien, `Cargó la reserva de Amadeus ${d.localizador || ''}: ${d.tramos.map(s => `${s.vuelo} ${s.desde}-${s.hasta} ${fl(s.fecha)}`).join(', ')} · ${d.pasajeros.length} pasajeros · costo ${plata(d.costo, d.moneda)}.${sumados.length ? ' Pasajeros sumados: ' + sumados.join(', ') + '.' : ''}${d.avisos.length ? ' Para revisar: ' + d.avisos.join(' ') : ''}`);
    res.redirect(`/caso/${c.id}?paso=vuelos#reservar`);
  }));
  app.post('/pnr/:id/borrar', wrap(async (req, res) => {
    const x = await one('delete from pnrs where id=$1 returning *', [req.params.id]); if (!x) return res.redirect('/');
    await q(`update reservas set estado='pendiente', codigo=null, f1=null, f2=null, hora=null, hora2=null, costo=null, pnr_id=null, reservada_en=null where pnr_id=$1`, [x.id]);
    if (x.localizador) await q(`delete from vuelos where caso_id=$1 and localizador=$2 and hecho_en is null`, [x.caso_id, x.localizador]);
    await log(x.caso_id, req.session.quien, `Borró la reserva de Amadeus ${x.localizador || ''}.`);
    res.redirect(`/caso/${x.caso_id}?paso=vuelos#reservar`);
  }));
  app.post('/reserva/:id/info', wrap(async (req, res) => {
    const r = await one(`update reservas set info=coalesce(info,'{}'::jsonb) || $2::jsonb where id=$1 returning *`, [req.params.id, JSON.stringify(leerInfo(req.body))]); if (!r) return res.status(404).send('No existe');
    await alCatalogo({ ...r }, await one(`select * from cotizaciones where caso_id=$1 and estado='aceptada' order by id desc limit 1`, [r.caso_id]), true);
    res.redirect(`/caso/${r.caso_id}?paso=${req.query.volver || pasoDe(r)}#reservar`);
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

module.exports = { tarjeta, rutas, alertaInicio, tipoDe, PASOS, plan, itinerario, AER };
