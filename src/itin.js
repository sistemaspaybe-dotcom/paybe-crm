// Cotización por itinerario (call con Sol, 14/12): un solo itinerario por tramos ("Días 1–5 · Roma"),
// el aéreo en turista / premium economy / business y el terrestre en 3, 4 o 5 estrellas.
// El cliente ve el itinerario una vez y al pie las tablas de precios por persona.
const { esc } = require('./views');

const CLASES = { tur: 'Turista', pre: 'Premium economy', bus: 'Business' };
const ESTRELLAS = { 3: 'Alojamiento 3★', 4: 'Alojamiento 4★', 5: 'Alojamiento 5★' };
const REGIMEN = { sin: 'Sin comidas', desayuno: 'Con desayuno', media: 'Media pensión', completa: 'Pensión completa', all: 'All inclusive' };
const num = v => { const n = Number(String(v ?? '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) && n > 0 ? n : null; };
const numM = v => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const iso = v => { if (!v) return null; const d = new Date(v); return isNaN(d) ? null : d.toISOString().slice(0, 10); };
const sumar = (f, n) => { const d = new Date(f + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// siempre con el año, para que no se reserve un año mal
const fechaL = f => f ? new Date(f + 'T12:00:00Z').toLocaleDateString('es-AR', { day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '';

// itinerario inicial: las ciudades del destino con sus noches
function inicial(d, ciudades) {
  const cs = (ciudades || []).filter(x => x.nombre);
  const tramos = (cs.length ? cs : [{ nombre: d.nombre, dias: d.dias }]).map(x => ({ ciudad: x.nombre, noches: Number(x.dias) || (cs.length <= 1 ? Number(d.dias) || null : null), h: {}, exc: [] }));
  return { tramos, aereo: { op: { tur: { margen: 5 }, pre: { margen: 5 }, bus: { margen: 5 } } }, terr: { por: 'grupo', op: { 3: { margen: 20 }, 4: { margen: 20 }, 5: { margen: 20 } } }, extras: '', eleccion: {} };
}
// para usar una cotización vieja como base: se copia la estructura, no los precios (hay que consultarlos de nuevo)
function sinPrecios(it) {
  const x = JSON.parse(JSON.stringify(it));
  for (const o of Object.values(x.aereo?.op || {})) { delete o.costo; delete o.nota; }
  for (const o of Object.values(x.terr?.op || {})) { delete o.costo; delete o.nota; }
  for (const t of x.tramos || []) for (const e of t.exc || []) delete e.fecha;
  x.eleccion = {};
  return x;
}

// días y fechas de cada tramo: Día 1 es la salida
function conDias(it, sale) {
  let dia = 1;
  return (it.tramos || []).map(t => {
    const n = Number(t.noches) || 0, desde = dia, hasta = n ? dia + n - 1 : dia;
    const fd = sale ? sumar(sale, desde - 1) : null, fh = sale && n ? sumar(sale, desde - 1 + n) : null;
    dia += n || 0;
    return { ...t, desde, hasta, fd, fh };
  });
}
const textoDias = t => t.desde === t.hasta ? `Día ${t.desde}` : `Días ${t.desde}–${t.hasta}`;

// precios por persona de cada opción
function precios(it, pax) {
  const n = Math.max(Number(pax) || 1, 1), r = { aereo: {}, terr: {} };
  for (const k of Object.keys(CLASES)) { const o = it.aereo?.op?.[k]; if (o && num(o.costo)) { const c = num(o.costo); r.aereo[k] = { c, p: c * (1 + numM(o.margen) / 100) }; } }
  for (const k of Object.keys(ESTRELLAS)) { const o = it.terr?.op?.[k]; if (o && num(o.costo)) { const c = num(o.costo) / (it.terr.por === 'persona' ? 1 : n); r.terr[k] = { c, p: c * (1 + numM(o.margen) / 100) }; } }
  return r;
}
// la opción elegida (o la primera que tenga precio)
function eleccion(it, pr) {
  const e = it.eleccion || {};
  const aereo = e.aereo === 'none' ? null : pr.aereo[e.aereo] ? e.aereo : Object.keys(CLASES).find(x => pr.aereo[x]) || null; // 'none': eligió sin aéreo (el orden de jsonb no sirve: va el de CLASES)
  const est = pr.terr[e.est] ? e.est : (pr.terr[4] ? '4' : Object.keys(ESTRELLAS).find(x => pr.terr[x])) || null;
  return { aereo, est };
}
function totales(it, pax) {
  const pr = precios(it, pax), el = eleccion(it, pr), a = pr.aereo[el.aereo] || { c: 0, p: 0 }, t = pr.terr[el.est] || { c: 0, p: 0 };
  const costo = Math.round(a.c + t.c), precio = Math.round(a.p + t.p);
  return { pr, el, costo, precio, pct: precio ? Math.round((precio - costo) / precio * 1000) / 10 : 0 };
}

// lo que queda como ítems de la cotización (Lo que confirmó, Reservando, check-ins): en el orden en que se reserva
function items(it, pax) {
  const { pr, el } = totales(it, pax), out = [], ts = it.tramos || [];
  if (el.aereo) { const o = it.aereo.op[el.aereo];
    out.push({ item: 'Aéreo', detalle: [it.aereo.detalle, CLASES[el.aereo], it.aereo.internos ? 'Vuelos internos: ' + it.aereo.internos : ''].filter(Boolean).join(' · '), costo: num(o.costo), margen: numM(o.margen), por: 'persona', uso: 'incluido', ...(it.aereo.vuelo ? { vuelo: it.aereo.vuelo } : {}), ...(it.aereo.carry ? { carry: true } : {}), ...(it.aereo.valija ? { valija: true } : {}) }); }
  if (el.est) for (const t of ts) { const h = t.h?.[el.est]; if (h?.nombre) out.push({ item: 'Hotel', detalle: `${t.ciudad}: ${h.nombre} (${el.est}★)${t.noches ? ` · ${t.noches} noches` : ''}`, uso: 'incluido', ...(t.regimen ? { regimen: t.regimen } : {}) }); }
  for (const t of ts) if (t.traslado) out.push({ item: 'Traslado', detalle: `${t.ciudad}: ${t.traslado}`, uso: 'incluido' });
  for (const t of ts) for (const e of t.exc || []) if (e.texto) out.push({ item: 'Excursión', detalle: `${t.ciudad}: ${e.texto}${e.fecha ? ' · ' + fechaL(e.fecha) : ''}`, uso: 'incluido', ...(e.fecha ? { fecha: e.fecha } : {}) });
  for (const l of String(it.extras || '').split('\n').map(x => x.trim()).filter(Boolean)) out.push({ item: l, detalle: '', uso: 'incluido' });
  void pr; return out;
}

// lo que manda el formulario del cotizador
function leer(b) {
  const arr = v => [].concat(v ?? []);
  const ids = arr(b.tramo_id);
  const tramos = ids.map(id => ({
    ciudad: String(b['t_ciudad_' + id] || '').trim(), noches: num(b['t_noches_' + id]),
    h: Object.fromEntries(['3', '4', '5'].map(s => [s, { nombre: String(b[`t_h${s}_` + id] || '').trim() }]).filter(([, v]) => v.nombre)),
    regimen: REGIMEN[b['t_reg_' + id]] ? b['t_reg_' + id] : null, traslado: String(b['t_tras_' + id] || '').trim() || null,
    exc: arr(b['t_exc_' + id]).map((x, i) => ({ texto: String(x).trim(), fecha: iso(arr(b['t_excf_' + id])[i]) })).filter(e => e.texto),
  })).filter(t => t.ciudad);
  const op = (pre, keys) => Object.fromEntries(keys.map(k => [k, { costo: num(b[`${pre}_${k}_c`]), margen: numM(b[`${pre}_${k}_m`]), nota: String(b[`${pre}_${k}_n`] || '').trim() || null }]));
  return {
    tramos,
    aereo: { detalle: String(b.a_detalle || '').trim() || null, internos: String(b.a_internos || '').trim() || null, vuelo: ['directo', 'escala'].includes(b.a_vuelo) ? b.a_vuelo : null, carry: !!b.a_carry, valija: !!b.a_valija, op: op('a', ['tur', 'pre', 'bus']) },
    terr: { por: b.t_por === 'persona' ? 'persona' : 'grupo', op: op('e', ['3', '4', '5']) },
    extras: String(b.extras || '').trim(),
    eleccion: { aereo: CLASES[b.el_aereo] ? b.el_aereo : b.el_aereo === 'none' ? 'none' : null, est: ESTRELLAS[b.el_est] ? b.el_est : null },
  };
}

// pantalla interna: el itinerario y los precios
function editor(it, { sale, pax, mon }) {
  const ts = conDias(it, sale);
  const fila = (t, i) => `<div class=tramo data-id=${i}><input type=hidden name=tramo_id value=${i}>
    <div class=t-head><span class=t-dias></span><input name=t_ciudad_${i} value="${esc(t.ciudad || '')}" placeholder="Ciudad (ej. Roma)" class=t-ciudad><input name=t_noches_${i} value="${t.noches || ''}" placeholder="noches" inputmode=numeric class=t-noches><span class="t-fechas mut"></span><button type=button class=t-x onclick="this.closest('.tramo').remove();itin()" title="Sacar este tramo">🗑</button></div>
    <div class=t-body>
      <div class=t-row><span class=t-lab>🏨 Alojamiento</span>${['3', '4', '5'].map(s => `<input name=t_h${s}_${i} value="${esc(t.h?.[s]?.nombre || '')}" placeholder="Hotel ${s}★">`).join('')}<select name=t_reg_${i} style="width:auto"><option value="">Régimen…</option>${Object.entries(REGIMEN).map(([v, x]) => `<option value=${v}${t.regimen === v ? ' selected' : ''}>${x}</option>`).join('')}</select></div>
      <div class=t-row><span class=t-lab>🚐 Traslados</span><input name=t_tras_${i} value="${esc(t.traslado || '')}" placeholder="Ej. aeropuerto–hotel, tren a Florencia" style="flex:1"></div>
      <div class=t-row style="align-items:flex-start"><span class=t-lab>🎟️ Excursiones</span><div class=t-excs style="flex:1">${(t.exc || []).map(e => exc(i, e)).join('')}<button type=button onclick="otraExc(this,${i})" style="padding:4px 10px;font-size:12px">+ Excursión</button></div></div>
    </div></div>`;
  const exc = (i, e = {}) => `<div class=t-exc><input name=t_exc_${i} value="${esc(e.texto || '')}" placeholder="Ej. Coliseo y Foro, con guía" style="flex:1"><input type=date name=t_excf_${i} value="${e.fecha || ''}" title="Fecha exacta (para reservar)"><button type=button onclick="this.parentNode.remove()" style="padding:4px 8px">✕</button></div>`;
  const opA = it.aereo?.op || {}, opT = it.terr?.op || {}, el = it.eleccion || {};
  const precioFila = (pre, k, nombre, o) => `<tr data-op="${pre}_${k}"><td><b>${nombre}</b></td><td><input name=${pre}_${k}_c value="${o.costo ?? ''}" inputmode=decimal class=pc style="text-align:right;width:110px"></td><td><input name=${pre}_${k}_m value="${o.margen ?? ''}" inputmode=decimal class=pm style="text-align:right;width:60px"></td><td class=pp style="text-align:right;font-weight:700;white-space:nowrap"></td><td><input name=${pre}_${k}_n value="${esc(o.nota || '')}" placeholder="Qué usaste para calcularlo (interno)" style="font-size:13px"></td></tr>`;
  return `<style>.tramo{border:1px solid #E1E5EA;border-radius:12px;margin-top:10px;background:#FCFCFD}.t-head{display:flex;gap:8px;align-items:center;padding:10px 12px;border-bottom:1px solid #EEF0F2;flex-wrap:wrap}.t-dias{font-weight:800;color:#2B5C7A;min-width:88px}.t-ciudad{flex:1;min-width:160px;font-weight:600}.t-noches{width:80px;text-align:center}.t-fechas{font-size:13px}.t-x{padding:4px 8px}.t-body{padding:8px 12px}.t-row{display:flex;gap:6px;align-items:center;margin:6px 0;flex-wrap:wrap}.t-row input{min-width:0;flex:1}.t-lab{width:110px;font-size:13px;font-weight:600}.t-exc{display:flex;gap:6px;margin-bottom:6px}.t-exc input[type=date]{width:160px;flex:none}.ptab td{padding:6px 8px}.ptab th{font-size:11px}</style>
  <input type=hidden name=modo_itin value=1>
  <div class=card><div class=row style="justify-content:space-between"><h2 style="margin:0">🗺️ Itinerario</h2><span class=row><label style="margin:0">Para</label><input name=pax id=pax value="${pax}" inputmode=numeric style="width:60px;text-align:center"><span class=mut>personas</span><label style="margin:0 0 0 10px">Moneda</label><select name=moneda id=moneda style="width:auto"><option value=USD${mon === 'USD' ? ' selected' : ''}>Dólares</option><option value=ARS${mon === 'ARS' ? ' selected' : ''}>Pesos</option></select></span></div>
    <p class=mut style="margin:6px 0 0;font-size:13px">Un tramo por ciudad: los días y las fechas (con el año) se calculan solos desde la fecha de salida${sale ? '' : ' (cargala abajo, en Condiciones)'}. Cargá el hotel de cada categoría que vayas a ofrecer.</p>
    <div id=tramos>${ts.map(fila).join('')}</div>
    <button type=button onclick="otroTramo()" style="margin-top:10px">+ Otro tramo (ciudad)</button>
    <div style="margin-top:12px"><label>Incluye además <span class=mut>(una cosa por línea: asistencia al viajero, visa, seguro…)</span></label><textarea name=extras rows=2>${esc(it.extras || '')}</textarea></div>
    <template id=tpl-tramo>${fila({ ciudad: '', noches: '', h: {}, exc: [] }, 'NN')}</template><template id=tpl-exc>${exc('NN')}</template></div>
  <div class=card><h2 style="margin:0">💵 Precios por persona</h2><p class=mut style="margin:4px 0 0;font-size:13px">Consultá los precios en las webs de los proveedores. Las opciones que dejes vacías no salen en la propuesta.</p>
    <h3 style="margin:14px 0 4px">✈️ Aéreo</h3><div class=row style="gap:8px;flex-wrap:wrap"><input name=a_detalle value="${esc(it.aereo?.detalle || '')}" placeholder="Ruta y aerolínea (ej. EZE–FCO ida y vuelta, ITA)" style="flex:2;min-width:240px"><input name=a_internos value="${esc(it.aereo?.internos || '')}" placeholder="Vuelos internos (si hay)" style="flex:1;min-width:180px"><select name=a_vuelo style="width:auto"><option value="">Vuelo…</option><option value=directo${it.aereo?.vuelo === 'directo' ? ' selected' : ''}>Directo</option><option value=escala${it.aereo?.vuelo === 'escala' ? ' selected' : ''}>Con escala corta</option></select><label style="margin:0;display:flex;gap:4px;align-items:center;font-weight:500"><input type=checkbox name=a_carry value=1 style="width:auto"${it.aereo?.carry ? ' checked' : ''}> Carry on</label><label style="margin:0;display:flex;gap:4px;align-items:center;font-weight:500"><input type=checkbox name=a_valija value=1 style="width:auto"${it.aereo?.valija ? ' checked' : ''}> Valija</label></div>
    <table class=ptab style="margin-top:6px"><tr><th>Clase</th><th>Costo neto pp</th><th>Margen %</th><th style="text-align:right">Precio pp</th><th>Nota interna</th></tr>${Object.entries(CLASES).map(([k, n]) => precioFila('a', k, n, opA[k] || {})).join('')}</table>
    <h3 style="margin:16px 0 4px">🏨 Paquete terrestre <span class=mut style="font-size:13px;font-weight:500">(alojamiento, traslados, excursiones y lo que incluya)</span></h3><div class=row style="gap:8px"><span class=mut style="font-size:13px">El costo que cargás es</span><select name=t_por id=t_por style="width:auto"><option value=grupo${it.terr?.por !== 'persona' ? ' selected' : ''}>de todo el grupo</option><option value=persona${it.terr?.por === 'persona' ? ' selected' : ''}>por persona</option></select></div>
    <table class=ptab style="margin-top:6px"><tr><th>Categoría</th><th>Costo neto</th><th>Margen %</th><th style="text-align:right">Precio pp</th><th>Nota interna</th></tr>${Object.entries(ESTRELLAS).map(([k, n]) => precioFila('e', k, n, opT[k] || {})).join('')}</table>
    <div class=row style="gap:8px;margin-top:14px;padding:10px 12px;background:#F4F7FA;border-radius:10px;flex-wrap:wrap"><b>Opción propuesta / elegida:</b><select name=el_aereo id=el_aereo style="width:auto"><option value=none${el.aereo === 'none' ? ' selected' : ''}>Sin aéreo</option>${Object.entries(CLASES).map(([k, n]) => `<option value=${k}${(el.aereo || 'tur') === k ? ' selected' : ''}>${n}</option>`).join('')}</select><span>+</span><select name=el_est id=el_est style="width:auto">${Object.entries(ESTRELLAS).map(([k, n]) => `<option value=${k}${(el.est || '4') === k ? ' selected' : ''}>${n}</option>`).join('')}</select><span class=mut style="font-size:13px">Con esta se calculan el precio, la seña y el repaso. Cuando el cliente elija otra, cambiala acá.</span></div></div>`;
}
// el script del editor: días/fechas de cada tramo y precios en vivo
function script(sale) {
  return `<script>
  const SALE=${JSON.stringify(sale || null)};let nTr=Math.max(0,...[...document.querySelectorAll('.tramo')].map(t=>+t.dataset.id||0))+1;
  const fL=f=>new Date(f+'T12:00:00Z').toLocaleDateString('es-AR',{day:'numeric',month:'numeric',year:'numeric',timeZone:'UTC'});
  const sumar=(f,n)=>{const d=new Date(f+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)};
  function salida(){const s=document.querySelector('[name=sale]');return (s&&s.value)||SALE}
  function itin(){let dia=1;const s=salida();document.querySelectorAll('#tramos .tramo').forEach(t=>{const n=parseInt(t.querySelector('.t-noches').value)||0,d0=dia,d1=n?dia+n-1:dia;
    t.querySelector('.t-dias').textContent=d0===d1?'Día '+d0:'Días '+d0+'–'+d1;t.querySelector('.t-fechas').textContent=s&&n?fL(sumar(s,d0-1))+' → '+fL(sumar(s,d0-1+n))+' · '+n+' noche'+(n>1?'s':''):(n?n+' noches':'');dia+=n});
    calc()}
  function otroTramo(){const h=document.getElementById('tpl-tramo').innerHTML.replaceAll('NN',nTr++);document.getElementById('tramos').insertAdjacentHTML('beforeend',h);itin()}
  function otraExc(b,i){b.insertAdjacentHTML('beforebegin',document.getElementById('tpl-exc').innerHTML.replaceAll('NN',i))}
  function validez(n){const x=new Date();x.setDate(x.getDate()+n);valida.value=x.toLocaleDateString('en-CA')}
  const f=n=>(moneda.value==='ARS'?'$ ':'USD ')+Math.round(n).toLocaleString('es-AR');const num=v=>parseFloat(String(v||'').replace(/\\./g,'').replace(',','.'))||0;
  function calc(){const np=Math.max(parseInt(pax.value)||1,1),P={};document.querySelectorAll('tr[data-op]').forEach(tr=>{const k=tr.dataset.op,c0=num(tr.querySelector('.pc').value),c=k[0]==='e'&&t_por.value==='grupo'?c0/np:c0,m=parseFloat(String(tr.querySelector('.pm').value).replace(',','.'))||0,p=c*(1+m/100);
      tr.querySelector('.pp').textContent=c?f(p):'';P[k]={c,p}});
    const a=P['a_'+el_aereo.value]||{c:0,p:0},t=P['e_'+el_est.value]||{c:0,p:0},c=a.c+t.c,p=a.p+t.p,mg=p-c,pct=p?mg/p*100:0;
    r_costo.textContent=f(c);r_margen.textContent=f(mg)+' pp · '+pct.toFixed(1)+'%';r_precio.textContent=f(p);r_tot.textContent=f(p*np)+' ('+np+' pers.)';r_ctot.textContent=f(c*np);r_alerta.style.display=p&&pct<10?'':'none';
    if(window.f_opc)f_opc.style.display='none';r_presu.style.display='none';r_total.textContent=p?'Seña: '+f(p*(parseFloat(document.querySelector('[name=sena_pct]').value)||0)/100)+' por persona':''}
  document.addEventListener('input',e=>{if(e.target.closest('.tramo')||e.target.name==='sale')itin();else calc()});document.addEventListener('change',e=>{if(e.target.name==='sale')itin();else calc()});itin();
  </script>`;
}

// lo que ve el cliente: el itinerario una vez y al pie las tablas de precios
function cliente(it, k, $) {
  const ts = conDias(it, iso(k.sale)), pr = precios(it, k.pax || 1);
  const lineas = ts.map(t => `<li style="margin-bottom:8px"><b>${textoDias(t)} · ${esc(t.ciudad)}</b>${t.fd ? ` <span class=mut>(${fechaL(t.fd)} → ${fechaL(t.fh)} · ${t.noches} noche${t.noches > 1 ? 's' : ''})</span>` : t.noches ? ` <span class=mut>(${t.noches} noches)</span>` : ''}
    ${['3', '4', '5'].some(s => pr.terr[s] && t.h?.[s]?.nombre) ? `<div style="font-size:14px">🏨 ${['3', '4', '5'].filter(s => pr.terr[s] && t.h?.[s]?.nombre).map(s => `${s}★ ${esc(t.h[s].nombre)}`).join(' · ')}${t.regimen ? ` <span class=mut>(${REGIMEN[t.regimen].toLowerCase()})</span>` : ''}</div>` : ''}
    ${t.traslado ? `<div style="font-size:14px">🚐 ${esc(t.traslado)}</div>` : ''}${(t.exc || []).map(e => `<div style="font-size:14px">🎟️ ${esc(e.texto)}${e.fecha ? ` <span class=mut>(${fechaL(e.fecha)})</span>` : ''}</div>`).join('')}</li>`).join('');
  const extras = String(it.extras || '').split('\n').map(x => x.trim()).filter(Boolean);
  const aereoTxt = [it.aereo?.detalle, it.aereo?.vuelo === 'directo' ? 'vuelo directo' : it.aereo?.vuelo === 'escala' ? 'con escala corta' : '', it.aereo?.carry || it.aereo?.valija ? 'incluye ' + [it.aereo.carry ? 'carry on' : '', it.aereo.valija ? 'valija en bodega' : ''].filter(Boolean).join(' y ') : '', it.aereo?.internos ? 'vuelos internos: ' + it.aereo.internos : ''].filter(Boolean).join(' · ');
  const el = eleccion(it, pr), ej = pr.aereo[el.aereo] && pr.terr[el.est] ? `Por ejemplo, ${CLASES[el.aereo].toLowerCase()} + ${el.est}★: <b>${$(Math.round(pr.aereo[el.aereo].p + pr.terr[el.est].p))}</b> por persona.` : '';
  const tabla = (tit, filas) => filas.length ? `<table style="width:100%;border-collapse:collapse;margin-top:10px"><tr><th style="text-align:left;padding:6px 8px;border-bottom:2px solid #E1E5EA">${tit}</th><th style="text-align:right;padding:6px 8px;border-bottom:2px solid #E1E5EA">Precio</th></tr>${filas.map(([n, p]) => `<tr><td style="padding:6px 8px;border-bottom:1px solid #F0F2F4">${n}</td><td style="text-align:right;padding:6px 8px;border-bottom:1px solid #F0F2F4"><b>${$(Math.round(p))}</b></td></tr>`).join('')}</table>` : '';
  return `<h3>Itinerario</h3><ul style="padding-left:18px">${lineas}</ul>
    ${extras.length ? `<h3>Incluye además</h3><ul>${extras.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
    <h3>Precios por persona</h3>${aereoTxt ? `<p class=mut style="margin:0">✈️ ${esc(aereoTxt)}</p>` : ''}
    ${tabla('Aéreo por persona', Object.keys(CLASES).filter(x => pr.aereo[x]).map(x => [CLASES[x], pr.aereo[x].p]))}
    ${tabla('Paquete terrestre por persona', Object.keys(ESTRELLAS).filter(x => pr.terr[x]).map(x => [ESTRELLAS[x], pr.terr[x].p]))}
    <p style="margin-top:10px">El precio final por persona es el aéreo que elijas más el paquete terrestre. ${ej}</p>`;
}
// cómo se nombra la opción elegida (para el repaso y Lo que confirmó)
const nombreEleccion = (it, pax) => { const { el } = totales(it, pax); return [el.aereo ? 'Aéreo ' + CLASES[el.aereo].toLowerCase() : '', el.est ? `alojamiento ${el.est}★` : ''].filter(Boolean).join(' + '); };

module.exports = { CLASES, ESTRELLAS, inicial, sinPrecios, conDias, textoDias, precios, eleccion, totales, items, leer, editor, script, cliente, nombreEleccion, fechaL };
