// Cotización por itinerario (call con Sol, 14/12): Sol arma una planilla por día, como la suya:
// día · lugar · tipo (aéreo por clase, hotel 3/4/5★, excursión, tren…) · proveedor · precio · link.
// Puede cargar varios proveedores para lo mismo y marcar cuál usa (si no marca, va el más barato).
// El hotel se carga una vez para varios días ("del día 1 al 4"). El cliente ve el itinerario una vez
// y al pie las tablas: aéreo por clase y terrestre por categoría de hotel, por persona.
const { esc } = require('./views');

const CLASES = { tur: 'Turista', pre: 'Premium economy', bus: 'Business' };
const ESTRELLAS = { 3: 'Alojamiento 3★', 4: 'Alojamiento 4★', 5: 'Alojamiento 5★' };
const TIPOS = ['Aéreo turista', 'Aéreo premium economy', 'Aéreo business', 'Hotel 3★', 'Hotel 4★', 'Hotel 5★', 'Traslado', 'Tren', 'Ferry', 'Bus', 'Excursión', 'Auto', 'Asistencia', 'Otro'];
// en la planilla: Categoría (aéreo, hotel, tren…) y Detalle (ida y vuelta / ida / vuelta y la clase; 3★, 4★, 5★)
const CATS = ['Aéreo', 'Hotel', 'Traslado', 'Tren', 'Ferry', 'Bus', 'Excursión', 'Auto', 'Asistencia', 'Otro'];
const TRAMOS = ['Ida y vuelta', 'Ida', 'Vuelta', 'Interno'];
const CLASE_TIPO = { tur: 'Aéreo turista', pre: 'Aéreo premium economy', bus: 'Aéreo business' };
const catDe = t => /^Aéreo/.test(t || '') ? 'Aéreo' : /^Hotel/.test(t || '') ? 'Hotel' : (CATS.includes(t) ? t : 'Otro');
const claseDe = t => ({ 'Aéreo turista': 'tur', 'Aéreo premium economy': 'pre', 'Aéreo business': 'bus' })[t] || null;
const estDe = t => (String(t || '').match(/^Hotel ([345])★$/) || [])[1] || null;
const num = v => { const n = Number(String(v ?? '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) && n > 0 ? n : null; };
const numM = v => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const iso = v => { if (!v) return null; const d = new Date(v); return isNaN(d) ? null : d.toISOString().slice(0, 10); };
const sumar = (f, n) => { const d = new Date(f + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// siempre con el año, para que no se reserve un año mal
const fechaL = f => f ? new Date(f + 'T12:00:00Z').toLocaleDateString('es-AR', { day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '';

// las versiones de la primera tanda (por tramos) se pasan a filas
function normalizar(it) {
  if (!it || it.lineas) return it;
  const L = []; let dia = 1;
  for (const [k, o] of Object.entries(it.aereo?.op || {})) if (o?.costo) L.push({ dia: 1, lugar: it.aereo.detalle || 'Aéreo', tipo: { tur: 'Aéreo turista', pre: 'Aéreo premium economy', bus: 'Aéreo business' }[k], costo: o.costo, por: 'persona' });
  for (const t of it.tramos || []) { const n = Number(t.noches) || 1;
    for (const s of ['3', '4', '5']) if (t.h?.[s]?.nombre) L.push({ dia, hasta: dia + n - 1, lugar: t.ciudad, tipo: `Hotel ${s}★`, nombre: t.h[s].nombre, por: 'grupo' });
    if (t.traslado) L.push({ dia, lugar: t.ciudad, tipo: 'Traslado', nombre: t.traslado, por: 'grupo' });
    for (const e of t.exc || []) L.push({ dia, lugar: t.ciudad, tipo: 'Excursión', nombre: e.texto, por: 'grupo' });
    dia += n; }
  return { lineas: L, m_aereo: 5, m_terr: 20, extras: it.extras || '', eleccion: it.eleccion || {} };
}
// planilla inicial: el aéreo y un hotel de cada categoría por ciudad, con sus días
function inicial(d, ciudades) {
  const partir = n => String(n || '').split(/\s*(?:[.,;+\/]|\s(?:y|e)\s)\s*/i).map(x => x.trim()).filter(Boolean).map(x => x[0].toUpperCase() + x.slice(1));
  const cs0 = (ciudades || []).filter(x => x.nombre);
  // "italia y bcn" son dos lugares: cada uno con sus hoteles
  const cs = cs0.flatMap(c => { const ps = partir(c.nombre); return ps.length > 1 ? ps.map(n => ({ nombre: n, dias: null })) : [{ ...c, nombre: ps[0] || c.nombre }]; }), L = [];
  const lista = cs.length ? cs : partir(d.nombre).map(n => ({ nombre: n, dias: null }));
  if (lista.length === 1 && !lista[0].dias) lista[0].dias = d.dias;
  // lo que siempre tiene que estar: el vuelo (ida y vuelta, o ida a la primera ciudad y vuelta desde la última),
  // un hotel por cada noche y cómo se pasa de un lugar al otro
  const sal = d.salida || 'Buenos Aires', ult = lista[lista.length - 1].nombre;
  if (lista.length > 1) L.push({ dia: 1, lugar: `${sal} – ${lista[0].nombre}`, tipo: 'Aéreo turista', tramo: 'Ida', por: 'persona' });
  else L.push({ dia: 1, lugar: `${sal} – ${lista[0].nombre}`, tipo: 'Aéreo turista', tramo: 'Ida y vuelta', por: 'persona' });
  let dia = 1;
  lista.forEach((c, j) => { const n = Number(c.dias) || null;
    if (j > 0) L.push({ dia, lugar: `${lista[j - 1].nombre} – ${c.nombre}`, tipo: 'Traslado', por: 'grupo' });
    for (const s of ['3', '4', '5']) L.push({ dia, ...(n ? { hasta: dia + n - 1 } : {}), lugar: c.nombre, tipo: `Hotel ${s}★`, por: 'grupo' });
    dia += n || 1; });
  if (lista.length > 1) L.push({ dia, lugar: `${ult} – ${sal}`, tipo: 'Aéreo turista', tramo: 'Vuelta', por: 'persona' });
  return { lineas: L, m_aereo: 5, m_terr: 20, extras: '', eleccion: {} };
}
// para usar una cotización vieja como base: se copia la planilla sin precios (hay que consultarlos de nuevo)
function sinPrecios(it0) {
  const it = JSON.parse(JSON.stringify(normalizar(it0)));
  for (const l of it.lineas || []) { delete l.costo; delete l.elegido; }
  it.eleccion = {};
  return it;
}

const grupoDe = l => `${l.dia}|${String(l.lugar || '').toLowerCase()}|${l.tipo}`;
// en cada grupo (mismo día, lugar y tipo) va la que Sol marcó, o la más barata
function usadas(it) {
  const g = new Map();
  for (const l of it.lineas || []) { const k = grupoDe(l); if (!g.has(k)) g.set(k, []); g.get(k).push(l); }
  const out = [];
  for (const ls of g.values()) out.push(ls.find(l => l.elegido) || ls.filter(l => num(l.costo)).sort((a, b) => num(a.costo) - num(b.costo))[0] || ls[0]);
  return out;
}
const ppDe = (l, n) => (num(l.costo) || 0) / (l.por === 'persona' ? 1 : n);
// precios por persona de cada opción
function precios(it0, pax) {
  const it = normalizar(it0), n = Math.max(Number(pax) || 1, 1), u = usadas(it), r = { aereo: {}, terr: {} };
  const comun = u.filter(l => !claseDe(l.tipo) && !estDe(l.tipo)).reduce((a, l) => a + ppDe(l, n), 0);
  for (const k of Object.keys(CLASES)) { const ls = u.filter(l => claseDe(l.tipo) === k); if (ls.some(l => num(l.costo))) { const c = ls.reduce((a, l) => a + ppDe(l, n), 0); r.aereo[k] = { c, p: c * (1 + numM(it.m_aereo) / 100) }; } }
  for (const s of Object.keys(ESTRELLAS)) { const ls = u.filter(l => estDe(l.tipo) === s); if (ls.some(l => num(l.costo))) { const c = ls.reduce((a, l) => a + ppDe(l, n), 0) + comun; r.terr[s] = { c, p: c * (1 + numM(it.m_terr) / 100) }; } }
  if (!Object.keys(r.terr).length && comun) r.terr.sin = { c: comun, p: comun * (1 + numM(it.m_terr) / 100) }; // sin hoteles (ej. solo excursiones)
  return r;
}
// la opción elegida (o la primera que tenga precio, en el orden de siempre)
function eleccion(it0, pr) {
  const e = normalizar(it0).eleccion || {};
  const aereo = e.aereo === 'none' ? null : pr.aereo[e.aereo] ? e.aereo : Object.keys(CLASES).find(x => pr.aereo[x]) || null;
  const est = pr.terr[e.est] ? e.est : (pr.terr[4] ? '4' : [...Object.keys(ESTRELLAS), 'sin'].find(x => pr.terr[x])) || null;
  return { aereo, est };
}
function totales(it, pax) {
  const pr = precios(it, pax), el = eleccion(it, pr), a = pr.aereo[el.aereo] || { c: 0, p: 0 }, t = pr.terr[el.est] || { c: 0, p: 0 };
  const costo = Math.round(a.c + t.c), precio = Math.round(a.p + t.p);
  return { pr, el, costo, precio, pct: precio ? Math.round((precio - costo) / precio * 1000) / 10 : 0 };
}
const diasTxt = l => l.hasta && l.hasta > l.dia ? `días ${l.dia} a ${l.hasta}` : `día ${l.dia}`;
// lo que queda como ítems de la cotización (Lo que confirmó, Reservando, check-ins), en el orden en que se reserva
function items(it0, pax) {
  const it = normalizar(it0), { el } = totales(it, pax), u = usadas(it);
  const de = (l, item, m) => ({ item, detalle: [l.lugar, l.tramo, l.nombre, l.proveedor ? `(${l.proveedor})` : '', diasTxt(l)].filter(Boolean).join(' · '), proveedor: l.proveedor || '', costo: num(l.costo), margen: numM(m), por: l.por === 'persona' ? 'persona' : 'grupo', uso: 'incluido', ...(l.link ? { link: l.link } : {}), dia: l.dia, ...(l.hasta ? { hasta: l.hasta } : {}) });
  const out = [];
  if (el.aereo) out.push(...u.filter(l => claseDe(l.tipo) === el.aereo).map(l => de(l, 'Aéreo', it.m_aereo)));
  if (el.est && el.est !== 'sin') out.push(...u.filter(l => estDe(l.tipo) === el.est).map(l => de(l, 'Hotel', it.m_terr)));
  for (const t of ['Traslado', 'Tren', 'Ferry', 'Bus', 'Auto', 'Excursión', 'Asistencia', 'Otro']) out.push(...u.filter(l => l.tipo === t).map(l => de(l, t, it.m_terr)));
  for (const l of String(it.extras || '').split('\n').map(x => x.trim()).filter(Boolean)) out.push({ item: l, detalle: '', uso: 'incluido' });
  return out;
}

// lo que manda el formulario del cotizador
function leer(b) {
  const arr = v => [].concat(v ?? []);
  const lineas = arr(b.ln_id).map(id => {
    const dia = Math.max(parseInt(b['ln_dia_' + id]) || 1, 1), hasta = parseInt(b['ln_hasta_' + id]) || null;
    const cat = CATS.includes(b['ln_cat_' + id]) ? b['ln_cat_' + id] : 'Otro', det = String(b['ln_det_' + id] || '');
    const tipo = cat === 'Aéreo' ? CLASE_TIPO[b['ln_clase_' + id]] || 'Aéreo turista' : cat === 'Hotel' ? (/^[345]★$/.test(det) ? 'Hotel ' + det : 'Hotel 4★') : cat;
    const tramo = cat === 'Aéreo' && TRAMOS.includes(det) ? det : null;
    const link = String(b['ln_link_' + id] || '').trim();
    return { dia, ...(hasta && hasta > dia ? { hasta } : {}), lugar: String(b['ln_lugar_' + id] || '').trim(), tipo, ...(tramo ? { tramo } : {}), proveedor: String(b['ln_prov_' + id] || '').trim() || null, nombre: String(b['ln_nombre_' + id] || '').trim() || null,
      costo: num(b['ln_costo_' + id]), por: b['ln_por_' + id] === 'persona' ? 'persona' : 'grupo', ...(link ? { link: /^https?:\/\//i.test(link) ? link : 'https://' + link } : {}), ...(b['ln_el_' + id] ? { elegido: true } : {}) };
  }).filter(l => l.lugar || l.proveedor || l.nombre || l.costo).sort((a, b2) => a.dia - b2.dia);
  return { lineas, m_aereo: numM(b.m_aereo), m_terr: numM(b.m_terr), extras: String(b.extras || '').trim(),
    eleccion: { aereo: CLASES[b.el_aereo] ? b.el_aereo : b.el_aereo === 'none' ? 'none' : null, est: ESTRELLAS[b.el_est] || b.el_est === 'sin' ? b.el_est : null } };
}

// pantalla interna: la planilla por día
function editor(it0, { pax, mon }) {
  const it = normalizar(it0), el = it.eleccion || {};
  const fila = (l, i) => `<tr class=ln data-id=${i}><td><input type=hidden name=ln_id value=${i}><input name=ln_dia_${i} value="${l.dia || ''}" class=dia inputmode=numeric></td>
    <td><input name=ln_hasta_${i} value="${l.hasta || ''}" class=hasta inputmode=numeric placeholder="—" title="Hasta qué día (el hotel se carga una vez para todas las noches)"></td>
    <td><select name=ln_cat_${i} class=cat onchange="detalle(this)">${CATS.map(t => `<option${catDe(l.tipo) === t ? ' selected' : ''}>${t}</option>`).join('')}</select><input type=hidden class=tipo value="${esc(l.tipo || '')}"></td>
    <td class=detc><select name=ln_det_${i} class=det data-v="${esc(catDe(l.tipo) === 'Hotel' ? (estDe(l.tipo) || '4') + '★' : l.tramo || '')}"></select><select name=ln_clase_${i} class=clase>${Object.entries(CLASES).map(([k, n]) => `<option value=${k}${claseDe(l.tipo) === k ? ' selected' : ''}>${n}</option>`).join('')}</select></td>
    <td><input name=ln_lugar_${i} value="${esc(l.lugar || '')}" class=lugar placeholder="Roma o Bs As – Roma"></td>
    <td><input name=ln_prov_${i} value="${esc(l.proveedor || '')}" placeholder="Proveedor u hotel"><input type=hidden name=ln_nombre_${i} value="${esc(l.nombre || '')}"></td>
    <td><input name=ln_costo_${i} value="${l.costo ?? ''}" class=costo inputmode=decimal placeholder="Costo"></td>
    <td><select name=ln_por_${i} class=por><option value=grupo${l.por !== 'persona' ? ' selected' : ''}>grupo</option><option value=persona${l.por === 'persona' ? ' selected' : ''}>c/u</option></select></td>
    <td><div class=row style="gap:3px;flex-wrap:nowrap"><input name=ln_link_${i} value="${esc(l.link || '')}" placeholder="Link" inputmode=url>${/^https?:\/\//.test(l.link || '') ? `<a href="${esc(l.link)}" target=_blank rel=noopener title="Abrir">↗</a>` : ''}</div></td>
    <td style="text-align:center"><input type=checkbox name=ln_el_${i} value=1 class=el${l.elegido ? ' checked' : ''} title="La que se usa (si no marcás ninguna, va la más barata)"></td>
    <td style="white-space:nowrap"><button type=button onclick="otraOpcion(this)" title="Otro proveedor para lo mismo">⧉</button><button type=button onclick="this.closest('tr').remove();calc()" title="Borrar">🗑</button></td></tr>`;
  const ls = it.lineas?.length ? it.lineas : [{ dia: 1, tipo: 'Aéreo turista', por: 'persona' }];
  return `<style>.plan{width:100%;border-collapse:collapse;min-width:1050px}.plan th{font-size:11px;text-align:left;padding:4px}.plan td{padding:3px;border-top:1px solid #F0F2F4;vertical-align:middle}.plan input,.plan select{font-size:13px;padding:6px 7px;width:100%;min-width:0}.plan .dia,.plan .hasta{width:46px;text-align:center}.plan .costo{text-align:right;width:95px}.plan .por{width:72px}.plan .cat{width:118px}.plan .detc{min-width:150px}.plan .detc select{margin:1px 0}.plan .lugar{width:150px}.plan button{padding:4px 7px;font-size:12px}.plan tr.no{opacity:.45}.ptab td{padding:6px 10px}</style>
  <input type=hidden name=modo_itin value=1>
  <div class=card><div class=row style="justify-content:space-between"><h2 style="margin:0">🗓️ Armado por día</h2><span class=row><label style="margin:0">Para</label><input name=pax id=pax value="${pax}" inputmode=numeric style="width:60px;text-align:center"><span class=mut>personas</span><label style="margin:0 0 0 10px">Moneda</label><select name=moneda id=moneda style="width:auto"><option value=USD${mon === 'USD' ? ' selected' : ''}>Dólares</option><option value=ARS${mon === 'ARS' ? ' selected' : ''}>Pesos</option></select></span></div>
    <p class=mut style="margin:6px 0 0;font-size:13px">Una fila por cosa. El <b>hotel se carga una vez</b>: día de entrada y "hasta" el último día (1 a 4 = 4 noches), y el costo es el total de esas noches. Con ⧉ sumás <b>otro proveedor</b> para lo mismo; ✓ marca cuál usás (si no marcás, va el más barato). Consultá los precios en las webs de los proveedores.</p>
    <div style="overflow-x:auto;margin-top:8px"><table class=plan id=plan><tr><th>Día</th><th>Hasta</th><th>Categoría</th><th>Detalle</th><th>Lugar</th><th>Proveedor / hotel</th><th>Costo</th><th>Por</th><th>Link</th><th>✓</th><th></th></tr>${ls.map(fila).join('')}</table></div>
    <div id=revision class=aviso style="margin-top:8px;display:none"></div>
    <div class=row style="gap:8px;margin-top:8px"><button type=button onclick="otraFila()">+ Fila</button><button type=button onclick="otraFila(true)">+ Día siguiente</button><span class=mut id=fechasPlan style="font-size:13px"></span></div>
    <div style="margin-top:12px"><label>Incluye además, sin precio aparte <span class=mut>(uno por línea: visa, seguro…)</span></label><textarea name=extras rows=2>${esc(it.extras || '')}</textarea></div>
    <template id=tpl-ln>${fila({ dia: '', tipo: 'Hotel 4★', por: 'grupo' }, 'NN')}</template></div>
  <div class=card><h2 style="margin:0">💵 Precios por persona</h2>
    <div class=row style="gap:14px;margin-top:8px;flex-wrap:wrap"><label style="margin:0">Margen aéreo %</label><input name=m_aereo value="${it.m_aereo ?? 5}" inputmode=decimal style="width:70px;text-align:right"><label style="margin:0">Margen terrestre %</label><input name=m_terr value="${it.m_terr ?? 20}" inputmode=decimal style="width:70px;text-align:right"></div>
    <div class=grid style="margin-top:8px"><div><table class=ptab id=tabA><tr><th>Aéreo por persona</th><th style="text-align:right">Costo</th><th style="text-align:right">Precio</th></tr></table></div><div><table class=ptab id=tabT><tr><th>Terrestre por persona</th><th style="text-align:right">Costo</th><th style="text-align:right">Precio</th></tr></table><p class=mut style="font-size:12px;margin:4px 0 0">Cada categoría suma su hotel más todo lo demás (traslados, trenes, excursiones…).</p></div></div>
    <div class=row style="gap:8px;margin-top:14px;padding:10px 12px;background:#F4F7FA;border-radius:10px;flex-wrap:wrap"><b>Opción propuesta / elegida:</b><select name=el_aereo id=el_aereo style="width:auto"><option value=none${el.aereo === 'none' ? ' selected' : ''}>Sin aéreo</option>${Object.entries(CLASES).map(([k, n]) => `<option value=${k}${(el.aereo || 'tur') === k ? ' selected' : ''}>${n}</option>`).join('')}</select><span>+</span><select name=el_est id=el_est style="width:auto">${Object.entries(ESTRELLAS).map(([k, n]) => `<option value=${k}${(el.est || '4') === k ? ' selected' : ''}>${n}</option>`).join('')}<option value=sin${el.est === 'sin' ? ' selected' : ''}>Sin hotel</option></select><span class=mut style="font-size:13px">Con esta se calculan el precio, la seña y el repaso. Cuando el cliente elija otra, cambiala acá.</span></div></div>`;
}
// el script: precios en vivo, otro proveedor, día siguiente y fechas
function script(sale, noches) {
  return `<script>
  const NOCHES=${Number(noches) || 0},SALE=${JSON.stringify(sale || null)},CL=${JSON.stringify(CLASES)},ES=${JSON.stringify(ESTRELLAS)};let nLn=Math.max(0,...[...document.querySelectorAll('tr.ln')].map(t=>+t.dataset.id||0))+1;
  const fL=f=>new Date(f+'T12:00:00Z').toLocaleDateString('es-AR',{day:'numeric',month:'numeric',year:'numeric',timeZone:'UTC'});const sumar=(f,n)=>{const d=new Date(f+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)};
  const f=n=>(moneda.value==='ARS'?'$ ':'USD ')+Math.round(n).toLocaleString('es-AR');const num=v=>parseFloat(String(v||'').replace(/\\./g,'').replace(',','.'))||0;
  const clase=t=>({'Aéreo turista':'tur','Aéreo premium economy':'pre','Aéreo business':'bus'})[t]||null,est=t=>(String(t).match(/^Hotel ([345])★$/)||[])[1]||null;
  const DET={'Aéreo':${JSON.stringify(TRAMOS)},'Hotel':['3★','4★','5★']},CT={tur:'Aéreo turista',pre:'Aéreo premium economy',bus:'Aéreo business'};
  // el detalle cambia según la categoría: aéreo (ida y vuelta, ida, vuelta + la clase) u hotel (3, 4 o 5 estrellas)
  function detalle(sel,ini){const tr=sel.closest('tr'),d=tr.querySelector('.det'),cl=tr.querySelector('.clase'),c=sel.value,o=DET[c]||[],v=ini?d.dataset.v:d.value;
    d.innerHTML=o.map(x=>'<option'+(x===v?' selected':'')+'>'+x+'</option>').join('');if(!o.includes(v)&&c==='Hotel')d.value='4★';d.style.display=o.length?'':'none';cl.style.display=c==='Aéreo'?'':'none';
    if(c!=='Aéreo'&&c!=='Hotel')tr.querySelector('.detc').dataset.vacio=1;tipoFila(tr);if(!ini){const p=tr.querySelector('.por');p.value=c==='Aéreo'?'persona':'grupo'}}
  function tipoFila(tr){const c=tr.querySelector('.cat').value,d=tr.querySelector('.det').value,cl=tr.querySelector('.clase').value;tr.querySelector('.tipo').value=c==='Aéreo'?CT[cl]:c==='Hotel'?'Hotel '+d:c}
  document.querySelectorAll('#plan .cat').forEach(s=>detalle(s,true));
  function filaNueva(tr){const tmp=document.createElement('tbody');tmp.innerHTML=document.getElementById('tpl-ln').innerHTML.replaceAll('NN',nLn++);const nu=tmp.firstElementChild;
    if(tr){['dia','hasta','lugar','cat','por'].forEach(c=>{const a=tr.querySelector('.'+c),b=nu.querySelector('.'+c);if(a&&b)b.value=a.value});nu.querySelector('.det').dataset.v=tr.querySelector('.det').value;nu.querySelector('.clase').value=tr.querySelector('.clase').value}detalle(nu.querySelector('.cat'),true);return nu}
  function otraOpcion(b){const tr=b.closest('tr'),nu=filaNueva(tr);tr.after(nu);nu.querySelector('[name^=ln_prov_]').focus();calc()}
  function otraFila(sig){const filas=[...document.querySelectorAll('#plan tr.ln')],ult=filas[filas.length-1],nu=filaNueva(ult);
    if(ult){const d=parseInt(ult.querySelector('.dia').value)||1;nu.querySelector('.dia').value=sig?d+1:d;nu.querySelector('.hasta').value='';if(sig){nu.querySelector('.cat').value='Excursión';detalle(nu.querySelector('.cat'))}}else nu.querySelector('.dia').value=1;
    ult?ult.after(nu):document.querySelector('#plan tbody').appendChild(nu);nu.querySelector('.lugar').focus();calc()}
  function validez(n){const x=new Date();x.setDate(x.getDate()+n);valida.value=x.toLocaleDateString('en-CA')}
  function calc(){document.querySelectorAll('#plan tr.ln').forEach(tipoFila);const np=Math.max(parseInt(pax.value)||1,1),mA=num(document.querySelector('[name=m_aereo]').value),mT=num(document.querySelector('[name=m_terr]').value),G={};
    const rows=[...document.querySelectorAll('#plan tr.ln')];rows.forEach(tr=>{const k=tr.querySelector('.dia').value+'|'+tr.querySelector('.lugar').value.toLowerCase()+'|'+tr.querySelector('.tipo').value;(G[k]=G[k]||[]).push(tr)});
    const us=[];Object.values(G).forEach(g=>{const m=g.find(t=>t.querySelector('.el').checked)||g.filter(t=>num(t.querySelector('.costo').value)).sort((a,b)=>num(a.querySelector('.costo').value)-num(b.querySelector('.costo').value))[0]||g[0];g.forEach(t=>t.classList.toggle('no',g.length>1&&t!==m));us.push(m)});
    const pp=t=>num(t.querySelector('.costo').value)/(t.querySelector('.por').value==='persona'?1:np),tipo=t=>t.querySelector('.tipo').value;
    const comun=us.filter(t=>!clase(tipo(t))&&!est(tipo(t))).reduce((a,t)=>a+pp(t),0),A={},T={};
    Object.keys(CL).forEach(k=>{const ls=us.filter(t=>clase(tipo(t))===k);if(ls.some(t=>num(t.querySelector('.costo').value))){const c=ls.reduce((a,t)=>a+pp(t),0);A[k]={c,p:c*(1+mA/100)}}});
    Object.keys(ES).forEach(k=>{const ls=us.filter(t=>est(tipo(t))===k);if(ls.some(t=>num(t.querySelector('.costo').value))){const c=ls.reduce((a,t)=>a+pp(t),0)+comun;T[k]={c,p:c*(1+mT/100)}}});
    if(!Object.keys(T).length&&comun)T.sin={c:comun,p:comun*(1+mT/100)};
    const tab=(el,o,N)=>{el.querySelectorAll('tr.v').forEach(x=>x.remove());Object.keys(o).forEach(k=>el.insertAdjacentHTML('beforeend','<tr class=v><td>'+(N[k]||'Sin hotel')+'</td><td style="text-align:right" class=mut>'+f(o[k].c)+'</td><td style="text-align:right"><b>'+f(o[k].p)+'</b></td></tr>'));if(!Object.keys(o).length)el.insertAdjacentHTML('beforeend','<tr class=v><td class=mut colspan=3>Cargá costos en la planilla</td></tr>')};
    tab(tabA,A,CL);tab(tabT,T,ES);
    const a=A[el_aereo.value]||{c:0,p:0},t=T[el_est.value]||{c:0,p:0},c=a.c+t.c,p=a.p+t.p,mg=p-c,pct=p?mg/p*100:0;
    r_costo.textContent=f(c);r_margen.textContent=f(mg)+' pp · '+pct.toFixed(1)+'%';r_precio.textContent=f(p);r_tot.textContent=f(p*np)+' ('+np+' pers.)';r_ctot.textContent=f(c*np);r_alerta.style.display=p&&pct<10?'':'none';
    if(window.f_opc)f_opc.style.display='none';r_presu.style.display='none';r_total.textContent=p?'Seña: '+f(p*(parseFloat(document.querySelector('[name=sena_pct]').value)||0)/100)+' por persona':'';
    const s=(document.querySelector('[name=sale]')||{}).value||SALE,max=Math.max(0,...rows.map(t=>parseInt(t.querySelector('.hasta').value)||parseInt(t.querySelector('.dia').value)||0));
    // revisión: cada noche con hotel, el vuelo de ida y de vuelta, y cómo se pasa de un lugar al otro
    const cat=t=>t.querySelector('.cat').value,det=t=>t.querySelector('.det').value,dia=t=>parseInt(t.querySelector('.dia').value)||0,hasta=t=>parseInt(t.querySelector('.hasta').value)||dia(t);
    const hot=rows.filter(t=>cat(t)==='Hotel'),noches=NOCHES||Math.max(0,...hot.map(hasta)),cub=new Set();hot.forEach(t=>{for(let x=dia(t);x<=hasta(t);x++)cub.add(x)});
    const faltan=[];for(let x=1;x<=noches;x++)if(!cub.has(x))faltan.push(x);
    const av=rows.filter(t=>cat(t)==='Aéreo'),ida=av.some(t=>['Ida y vuelta','Ida'].includes(det(t))),vta=av.some(t=>['Ida y vuelta','Vuelta'].includes(det(t)));
    const lug=[];hot.slice().sort((a,b)=>dia(a)-dia(b)).forEach(t=>{const l=t.querySelector('.lugar').value.trim().toLowerCase();if(l&&(!lug.length||lug[lug.length-1].l!==l))lug.push({l,d:dia(t),n:t.querySelector('.lugar').value.trim()})});
    const mov=['Traslado','Tren','Ferry','Bus','Auto'],sinMov=lug.slice(1).filter((x,i)=>!rows.some(t=>dia(t)===x.d&&(mov.includes(cat(t))||(cat(t)==='Aéreo'&&det(t)==='Interno')))).map((x,i)=>x.n);
    const msj=[];if(faltan.length)msj.push('Noches sin hotel: '+(faltan.length>6?faltan.slice(0,6).join(', ')+'…':faltan.join(', '))+(NOCHES?' (el viaje tiene '+NOCHES+' noches)':''));if(!ida)msj.push('Falta el vuelo de ida');if(!vta)msj.push('Falta el vuelo de vuelta');if(sinMov.length)msj.push('Falta cómo llegan a '+sinMov.join(', ')+' (traslado, tren, ferry, bus o vuelo interno)');
    revision.style.display=msj.length?'':'none';revision.innerHTML='⚠️ '+msj.join(' · ');
    fechasPlan.textContent=s&&max?'Día 1 = '+fL(s)+' · día '+max+' = '+fL(sumar(s,max-1)):(max?'Cargá la fecha de salida (abajo) para ver la fecha de cada día':'')}
  document.addEventListener('input',calc);document.addEventListener('change',calc);calc();
  </script>`;
}

// lo que ve el cliente: el itinerario una vez (por tramos de días) y al pie las tablas de precios
function cliente(it0, k, $) {
  const it = normalizar(it0), pr = precios(it, k.pax || 1), u = usadas(it), sale = iso(k.sale);
  const fd = d => sale ? fechaL(sumar(sale, d - 1)) : '';
  // tramos: los días que cubre cada hotel (de las categorías ofrecidas) en un lugar
  const tramos = [];
  for (const l of u.filter(x => estDe(x.tipo) && pr.terr[estDe(x.tipo)])) { const h = l.hasta || l.dia;
    let t = tramos.find(x => x.lugar.toLowerCase() === String(l.lugar).toLowerCase() && x.desde === l.dia);
    if (!t) { t = { lugar: l.lugar, desde: l.dia, hasta: h, h: {} }; tramos.push(t); }
    t.hasta = Math.max(t.hasta, h); if (l.nombre || l.proveedor) t.h[estDe(l.tipo)] = l.nombre || l.proveedor; }
  tramos.sort((a, b) => a.desde - b.desde);
  const otros = u.filter(l => !estDe(l.tipo) && !claseDe(l.tipo) && (l.nombre || l.lugar));
  const ICON = { Traslado: '🚐', Tren: '🚆', Ferry: '⛴️', Bus: '🚌', Excursión: '🎟️', Auto: '🚗', Asistencia: '🛡️' };
  const evento = (l, t) => `<div style="font-size:14px">${ICON[l.tipo] || '•'} <b>Día ${l.dia}${sale ? ` (${fd(l.dia)})` : ''}:</b> ${esc([l.tipo === 'Otro' || String(l.nombre || '').toLowerCase().includes(l.tipo.toLowerCase()) ? '' : l.tipo, l.nombre, t && t.lugar.toLowerCase() === String(l.lugar).toLowerCase() ? '' : l.lugar].filter(Boolean).join(' · '))}</div>`;
  const usados = new Set();
  const lineas = tramos.map(t => { const ev = otros.filter(l => l.dia >= t.desde && l.dia <= t.hasta && !usados.has(l)); ev.forEach(l => usados.add(l)); const n = t.hasta - t.desde + 1;
    return `<li style="margin-bottom:10px"><b>${t.desde === t.hasta ? 'Día ' + t.desde : `Días ${t.desde}–${t.hasta}`} · ${esc(t.lugar)}</b> <span class=mut>(${sale ? `${fd(t.desde)} → ${fechaL(sumar(sale, t.hasta))} · ` : ''}${n} noche${n > 1 ? 's' : ''})</span>
      ${Object.keys(t.h).length ? `<div style="font-size:14px">🏨 ${['3', '4', '5'].filter(s => t.h[s]).map(s => `${s}★ ${esc(t.h[s])}`).join(' · ')}</div>` : ''}${ev.map(l => evento(l, t)).join('')}</li>`; }).join('');
  const sueltos = otros.filter(l => !usados.has(l));
  const rutas = [...new Set(u.filter(l => claseDe(l.tipo) && (l.lugar || l.nombre)).map(l => [l.lugar, l.tramo ? l.tramo.toLowerCase() : '', l.nombre].filter(Boolean).join(' · ')))];
  const extras = String(it.extras || '').split('\n').map(x => x.trim()).filter(Boolean);
  const el = eleccion(it, pr), ej = pr.aereo[el.aereo] && pr.terr[el.est] ? `Por ejemplo, ${CLASES[el.aereo].toLowerCase()} + ${el.est === 'sin' ? 'terrestre' : el.est + '★'}: <b>${$(Math.round(pr.aereo[el.aereo].p + pr.terr[el.est].p))}</b> por persona.` : '';
  const tabla = (tit, filas) => filas.length ? `<table style="width:100%;border-collapse:collapse;margin-top:10px"><tr><th style="text-align:left;padding:6px 8px;border-bottom:2px solid #E1E5EA">${tit}</th><th style="text-align:right;padding:6px 8px;border-bottom:2px solid #E1E5EA">Precio</th></tr>${filas.map(([nm, p]) => `<tr><td style="padding:6px 8px;border-bottom:1px solid #F0F2F4">${nm}</td><td style="text-align:right;padding:6px 8px;border-bottom:1px solid #F0F2F4"><b>${$(Math.round(p))}</b></td></tr>`).join('')}</table>` : '';
  return `<h3>Itinerario</h3>${rutas.length ? `<p style="margin:0 0 6px">✈️ ${rutas.map(esc).join(' · ')}</p>` : ''}<ul style="padding-left:18px">${lineas}${sueltos.length ? `<li>${sueltos.map(l => evento(l)).join('')}</li>` : ''}</ul>
    ${extras.length ? `<h3>Incluye además</h3><ul>${extras.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
    <h3>Precios por persona</h3>
    ${tabla('Aéreo por persona', Object.keys(CLASES).filter(x => pr.aereo[x]).map(x => [CLASES[x], pr.aereo[x].p]))}
    ${tabla('Paquete terrestre por persona', [...Object.keys(ESTRELLAS), 'sin'].filter(x => pr.terr[x]).map(x => [ESTRELLAS[x] || 'Paquete terrestre', pr.terr[x].p]))}
    ${Object.keys(pr.aereo).length && Object.keys(pr.terr).length ? `<p style="margin-top:10px">El precio final por persona es el aéreo que elijas más el paquete terrestre. ${ej}</p>` : ''}`;
}
// cómo se nombra la opción elegida (para el repaso y Lo que confirmó)
const nombreEleccion = (it, pax) => { const { el } = totales(it, pax); return [el.aereo ? 'Aéreo ' + CLASES[el.aereo].toLowerCase() : '', el.est && el.est !== 'sin' ? `alojamiento ${el.est}★` : ''].filter(Boolean).join(' + '); };

module.exports = { CLASES, ESTRELLAS, TIPOS, CATS, normalizar, inicial, sinPrecios, precios, eleccion, totales, items, leer, editor, script, cliente, nombreEleccion, fechaL };
