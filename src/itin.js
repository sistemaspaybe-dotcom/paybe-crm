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
const CATS = ['Aéreo', 'Hotel', 'Traslado', 'Excursión', 'Asistencia', 'Otro'];
// traslado: el detalle dice cómo (transfer, tren, ferry, bus, auto)
const MEDIOS = ['Transfer', 'Tren', 'Ferry', 'Bus', 'Auto'];
const TRAMOS = ['Ida y vuelta', 'Ida', 'Vuelta', 'Interno'];
// adicionales: van en todas las opciones (se suman al terrestre)
const ADIC = ['Asistencia al viajero', 'Visa', 'Seguro de cancelación', 'Alquiler de auto', 'Traslado', 'Excursión', 'Otro'];
const CLASE_TIPO = { tur: 'Aéreo turista', pre: 'Aéreo premium economy', bus: 'Aéreo business' };
const catDe = t => /^Aéreo/.test(t || '') ? 'Aéreo' : /^Hotel/.test(t || '') ? 'Hotel' : ['Traslado', 'Tren', 'Ferry', 'Bus', 'Auto'].includes(t) ? 'Traslado' : (CATS.includes(t) ? t : 'Otro');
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
// planilla inicial: vacía, con una fila para el día 1 (Sol la arma desde cero)
function inicial(d = {}, ciudades = []) {
  const primero = String((ciudades || []).find(x => x.nombre)?.nombre || d.nombre || '').split(/\s*(?:[.,;+\/]|\s(?:y|e)\s)\s*/i).filter(Boolean)[0] || '';
  const sal = String(d.salida || '').trim() || 'Buenos Aires', cap = x => x ? x[0].toUpperCase() + x.slice(1) : x;
  return { v: 4, lineas: [{ dia: 1, lugar: primero ? `${cap(sal)} – ${cap(primero)}` : '', tipo: 'Aéreo turista', tramo: 'Ida y vuelta', por: 'persona', margen: 5 }], m_aereo: 5, m_terr: 20, extras: '', eleccion: {} };
}
// para usar una cotización vieja como base: se copia la planilla sin precios (hay que consultarlos de nuevo)
function sinPrecios(it0) {
  const it = JSON.parse(JSON.stringify(normalizar(it0)));
  for (const l of it.lineas || []) { delete l.costo; delete l.elegido; }
  it.eleccion = {};
  return it;
}

const grupoDe = l => l.adic ? `adic|${String(l.nombre || '').toLowerCase()}|${l.tipo}` : `${l.dia}|${String(l.lugar || '').toLowerCase()}|${l.tipo}`;
// en cada grupo (mismo día, lugar y tipo) va la que Sol marcó, o la más barata
function usadas(it) {
  const g = new Map();
  for (const l of it.lineas || []) { const k = grupoDe(l); if (!g.has(k)) g.set(k, []); g.get(k).push(l); }
  const out = [];
  for (const ls of g.values()) out.push(ls.find(l => l.elegido) || ls.filter(l => num(l.costo)).sort((a, b) => num(a.costo) - num(b.costo))[0] || ls[0]);
  return out;
}
const ppDe = (l, n) => (num(l.costo) || 0) / (l.por === 'persona' ? 1 : n);
// margen de cada fila (viene predefinido: aéreo 5%, el resto 20%; Sol lo puede cambiar o poner directo el precio de venta)
const mrg = (l, it) => l.margen != null ? numM(l.margen) : claseDe(l.tipo) ? numM(it.m_aereo ?? 5) : numM(it.m_terr ?? 20);
const vtaDe = (l, n, it) => ppDe(l, n) * (1 + mrg(l, it) / 100);
// precios por persona de cada opción
function precios(it0, pax) {
  const it = normalizar(it0), n = Math.max(Number(pax) || 1, 1), u = usadas(it), r = { aereo: {}, terr: {} };
  const otros = u.filter(l => !claseDe(l.tipo) && !estDe(l.tipo)), cC = otros.reduce((a, l) => a + ppDe(l, n), 0), pC = otros.reduce((a, l) => a + vtaDe(l, n, it), 0);
  for (const k of Object.keys(CLASES)) { const ls = u.filter(l => claseDe(l.tipo) === k); if (ls.some(l => num(l.costo))) r.aereo[k] = { c: ls.reduce((a, l) => a + ppDe(l, n), 0), p: ls.reduce((a, l) => a + vtaDe(l, n, it), 0) }; }
  for (const s of Object.keys(ESTRELLAS)) { const ls = u.filter(l => estDe(l.tipo) === s); if (ls.some(l => num(l.costo))) r.terr[s] = { c: ls.reduce((a, l) => a + ppDe(l, n), 0) + cC, p: ls.reduce((a, l) => a + vtaDe(l, n, it), 0) + pC }; }
  if (!Object.keys(r.terr).length && cC) r.terr.sin = { c: cC, p: pC }; // sin hoteles (ej. solo excursiones)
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
  const de = (l, item, m) => ({ item, detalle: [l.lugar, l.tramo, l.nombre, estDe(l.tipo) ? `${estDe(l.tipo)}★` : '', estDe(l.tipo) ? `${(l.hasta || l.dia) - l.dia + 1} noche${(l.hasta || l.dia) > l.dia ? 's' : ''}` : ''].filter(Boolean).join(' · '), proveedor: l.proveedor || '', costo: num(l.costo), margen: numM(m), por: l.por === 'persona' ? 'persona' : 'grupo', uso: 'incluido', ...(l.link ? { link: l.link } : {}), dia: l.dia, ...(l.hasta ? { hasta: l.hasta } : {}) });
  const out = [];
  if (el.aereo) out.push(...u.filter(l => claseDe(l.tipo) === el.aereo).map(l => de(l, 'Aéreo', mrg(l, it))));
  if (el.est && el.est !== 'sin') out.push(...u.filter(l => estDe(l.tipo) === el.est).map(l => de(l, 'Hotel', mrg(l, it))));
  for (const t of ['Traslado', 'Tren', 'Ferry', 'Bus', 'Auto', 'Excursión', 'Asistencia', 'Otro']) out.push(...u.filter(l => !l.adic && l.tipo === t).map(l => de(l, t, mrg(l, it))));
  out.push(...u.filter(l => l.adic).map(l => ({ ...de(l, l.tipo, mrg(l, it)), detalle: l.nombre || '', dia: undefined })));
  for (const l of String(it.extras || '').split('\n').map(x => x.trim()).filter(Boolean)) out.push({ item: l, detalle: '', uso: 'incluido' });
  return out;
}

// lo que manda el formulario del cotizador
function leer(b) {
  const arr = v => [].concat(v ?? []);
  const lineas = arr(b.ln_id).map(id => {
    const dia = Math.max(parseInt(b['ln_dia_' + id]) || 1, 1), hasta = parseInt(b['ln_hasta_' + id]) || null;
    if (b['ln_adic_' + id]) { const t = ADIC.includes(b['ln_cat_' + id]) ? b['ln_cat_' + id] : 'Otro', link = String(b['ln_link_' + id] || '').trim();
      return { adic: true, dia: 0, lugar: '', tipo: t, nombre: String(b['ln_nombre_' + id] || '').trim() || null, proveedor: String(b['ln_prov_' + id] || '').trim() || null, costo: num(b['ln_costo_' + id]), ...(String(b['ln_m_' + id] ?? '').trim() !== '' ? { margen: numM(b['ln_m_' + id]) } : {}),
        por: b['ln_por_' + id] === 'grupo' ? 'grupo' : 'persona', ...(link ? { link: /^https?:\/\//i.test(link) ? link : 'https://' + link } : {}), ...(b['ln_el_' + id] ? { elegido: true } : {}) }; }
    const cat = CATS.includes(b['ln_cat_' + id]) ? b['ln_cat_' + id] : 'Otro', det = String(b['ln_det_' + id] || '');
    const tipo = cat === 'Aéreo' ? CLASE_TIPO[b['ln_clase_' + id]] || 'Aéreo turista' : cat === 'Hotel' ? (/^[345]★$/.test(det) ? 'Hotel ' + det : 'Hotel 4★') : cat === 'Traslado' ? (MEDIOS.includes(det) && det !== 'Transfer' ? det : 'Traslado') : cat;
    const tramo = cat === 'Aéreo' && TRAMOS.includes(det) ? det : null;
    const link = String(b['ln_link_' + id] || '').trim();
    return { dia, ...(hasta && hasta > dia ? { hasta } : {}), lugar: String(b['ln_lugar_' + id] || '').trim(), tipo, ...(tramo ? { tramo } : {}), proveedor: String(b['ln_prov_' + id] || '').trim() || null, nombre: String(b['ln_nombre_' + id] || '').trim() || null,
      costo: num(b['ln_costo_' + id]), ...(String(b['ln_m_' + id] ?? '').trim() !== '' ? { margen: numM(b['ln_m_' + id]) } : {}), por: b['ln_por_' + id] === 'persona' ? 'persona' : 'grupo', ...(link ? { link: /^https?:\/\//i.test(link) ? link : 'https://' + link } : {}), ...(b['ln_el_' + id] ? { elegido: true } : {}) };
  }).filter(l => l.adic || l.lugar || l.proveedor || l.nombre || l.costo).sort((a, b2) => a.dia - b2.dia);
  const vistos = new Set(); for (const l of lineas) if (l.elegido) { const k = grupoDe(l); if (vistos.has(k)) delete l.elegido; else vistos.add(k); } // una sola ✓ por grupo
  return { v: 4, lineas, m_aereo: 5, m_terr: 20, extras: String(b.extras || '').trim(),
    eleccion: { aereo: CLASES[b.el_aereo] ? b.el_aereo : b.el_aereo === 'none' ? 'none' : null, est: ESTRELLAS[b.el_est] || b.el_est === 'sin' ? b.el_est : null } };
}

// pantalla interna: la planilla por día
function editor(it0, { pax, mon }) {
  const it = normalizar(it0), el = it.eleccion || {};
  const fila = (l, i) => `<tr class=ln data-id=${i}><td><input type=hidden name=ln_id value=${i}><input name=ln_dia_${i} value="${l.dia || ''}" class=dia inputmode=numeric></td>
    <td><input name=ln_hasta_${i} value="${l.hasta || ''}" class=hasta inputmode=numeric placeholder="—" title="Última noche en ese hotel"><div class=noches></div></td>
    <td><input name=ln_lugar_${i} value="${esc(l.lugar || '')}" class=lugar placeholder="Roma · o Bs As – Roma"></td>
    <td><select name=ln_cat_${i} class=cat onchange="detalle(this)">${CATS.map(t => `<option${catDe(l.tipo) === t ? ' selected' : ''}>${t}</option>`).join('')}</select><input type=hidden class=tipo value="${esc(l.tipo || '')}"></td>
    <td class=detc><select name=ln_det_${i} class=det data-v="${esc(catDe(l.tipo) === 'Hotel' ? (estDe(l.tipo) || '4') + '★' : catDe(l.tipo) === 'Traslado' ? (l.tipo === 'Traslado' ? 'Transfer' : l.tipo) : l.tramo || '')}"></select><select name=ln_clase_${i} class=clase>${Object.entries(CLASES).map(([k, n]) => `<option value=${k}${claseDe(l.tipo) === k ? ' selected' : ''}>${n}</option>`).join('')}</select></td>
    <td><input name=ln_prov_${i} value="${esc(l.proveedor || '')}" placeholder="Proveedor"><input type=hidden name=ln_nombre_${i} value="${esc(l.nombre || '')}"></td>
    <td><input name=ln_costo_${i} value="${l.costo ?? ''}" class=costo inputmode=decimal placeholder="Costo"></td>
    <td><select name=ln_por_${i} class=por><option value=grupo${l.por !== 'persona' ? ' selected' : ''}>grupo</option><option value=persona${l.por === 'persona' ? ' selected' : ''}>c/u</option></select></td>
    <td><div class=row style="gap:3px;flex-wrap:nowrap"><input name=ln_link_${i} value="${esc(l.link || '')}" placeholder="Link" inputmode=url>${/^https?:\/\//.test(l.link || '') ? `<a href="${esc(l.link)}" target=_blank rel=noopener title="Abrir">↗</a>` : ''}</div></td>
    <td><input name=ln_m_${i} value="${l.margen ?? (claseDe(l.tipo) ? 5 : 20)}" class=mg inputmode=decimal title="Margen %"></td>
    <td><input class=vta inputmode=decimal placeholder="Venta" title="Lo que le cobrás (cambialo y se ajusta el margen)"></td>
    <td style="text-align:center"><input type=checkbox name=ln_el_${i} value=1 class=el${l.elegido ? ' checked' : ''} title="Usar esta opción (si cargaste varias para lo mismo con ⧉). Si no marcás ninguna, va la más barata"></td>
    <td style="white-space:nowrap"><button type=button onclick="otraOpcion(this)" title="Agregar otra opción para lo mismo (otro proveedor u otro precio) y comparar">⧉</button><button type=button onclick="this.closest('tr').remove();calc()" title="Borrar esta fila">🗑</button></td></tr>`;
  let nAd = 1000;
  const filaAd = (l, i0) => { const i = i0 ?? nAd++; return `<tr class="ln ad" data-id=${i}><td><input type=hidden name=ln_id value=${i}><input type=hidden name=ln_adic_${i} value=1><input type=hidden class=dia value=0><input type=hidden class=hasta value=""><input type=hidden class=lugar value=""><select class=det style="display:none"></select><select class=clase style="display:none"></select><input type=hidden class=tipo value="${esc(l.tipo)}"><div class=noches style="display:none"></div>
      <select name=ln_cat_${i} class=cat>${ADIC.map(t => `<option${l.tipo === t ? ' selected' : ''}>${t}</option>`).join('')}</select></td>
    <td><input name=ln_nombre_${i} value="${esc(l.nombre || '')}" class=nom placeholder="Ej. Assist Card 20 días"></td>
    <td><input name=ln_prov_${i} value="${esc(l.proveedor || '')}" placeholder="Proveedor"></td>
    <td><input name=ln_costo_${i} value="${l.costo ?? ''}" class=costo inputmode=decimal placeholder="Costo"></td>
    <td><select name=ln_por_${i} class=por><option value=persona${l.por !== 'grupo' ? ' selected' : ''}>c/u</option><option value=grupo${l.por === 'grupo' ? ' selected' : ''}>grupo</option></select></td>
    <td><input name=ln_link_${i} value="${esc(l.link || '')}" placeholder="Link" inputmode=url></td>
    <td><input name=ln_m_${i} value="${l.margen ?? 20}" class=mg inputmode=decimal></td>
    <td><input class=vta inputmode=decimal placeholder="Venta"></td>
    <td style="text-align:center"><input type=checkbox name=ln_el_${i} value=1 class=el${l.elegido ? ' checked' : ''}></td>
    <td style="white-space:nowrap"><button type=button onclick="otraOpcion(this)" title="Agregar otra opción para lo mismo (otro proveedor u otro precio) y comparar">⧉</button><button type=button onclick="this.closest('tr').remove();calc()" title="Borrar esta fila">🗑</button></td></tr>`; };
  const ls0 = (it.lineas || []).filter(l => !l.adic), ls = ls0.length ? ls0 : [{ dia: 1, tipo: 'Aéreo turista', por: 'persona' }];
  return `<style>.plan{width:100%;min-width:990px;border-collapse:collapse}.plan th{font-size:10px;text-align:left;padding:4px 2px;letter-spacing:.02em}.plan td{padding:3px 2px;border-top:1px solid #F0F2F4;vertical-align:middle}.plan input,.plan select{font-size:13px;padding:6px 6px;width:100%;min-width:0}.plan .dia,.plan .hasta{width:42px;text-align:center}.plan .lugar{width:130px}.plan .cat{width:100px}.plan .detc{width:128px;min-width:118px}.plan .detc select{margin:1px 0}.plan [name^=ln_prov_]{width:105px}.plan .costo,.plan .vta{text-align:right;width:78px}.plan .vta{font-weight:700}.plan .por{width:62px}.plan [name^=ln_link_]{width:64px}.plan .mg{width:48px;text-align:right}.plan .noches{font-size:10px;color:#5A6670;text-align:center;white-space:nowrap}.plan button{padding:4px 6px;font-size:12px}.plan tr.no{opacity:.45}#adic .nom{width:100%}.ptab td{padding:6px 10px}</style>
  <input type=hidden name=modo_itin value=1>
  <div class=card><div class=row style="justify-content:space-between"><h2 style="margin:0">🗓️ Armado por día</h2><span class=row><label style="margin:0">Para</label><input name=pax id=pax value="${pax}" inputmode=numeric style="width:60px;text-align:center"><span class=mut>personas</span><label style="margin:0 0 0 10px">Moneda</label><select name=moneda id=moneda style="width:auto"><option value=USD${mon === 'USD' ? ' selected' : ''}>Dólares</option><option value=ARS${mon === 'ARS' ? ' selected' : ''}>Pesos</option></select></span></div>
    
    <div style="overflow-x:auto;margin-top:8px"><table class=plan id=plan><tr><th title="Día del viaje (el 1 es el de salida)">Día</th><th title="Solo hoteles: la última noche en ese hotel. Con «+ Día siguiente, mismos hoteles» se completa solo">Hasta</th><th title="Ciudad, o el tramo si es un vuelo o traslado (Buenos Aires – Roma)">Destino / tramo</th><th>Categoría</th><th title="Aéreo: ida y vuelta, ida, vuelta o interno, y la clase. Hotel: las estrellas. Traslado: transfer, tren, ferry, bus o auto">Detalle</th><th>Proveedor</th><th title="El costo neto. En hoteles, el total de todas las noches">Costo</th><th title="Si el costo es de todo el grupo o de cada persona (c/u)">Por</th><th>Link</th><th title="Viene puesto: 5% aéreo, 20% el resto">Margen %</th><th title="Lo que le cobrás. Si la cambiás, se ajusta el margen">Venta</th><th title="Si cargaste varias opciones para lo mismo (con ⧉), marcá cuál usás. Si no marcás ninguna, va la más barata">Usar</th><th></th></tr>${ls.map(fila).join('')}</table></div>
    <div id=revision class=aviso style="margin-top:8px;display:none"></div>
    <div class=row style="gap:8px;margin-top:8px"><button type=button id=bFila onclick="otraFila()" title="Otra cosa ese mismo día: excursión, tren, traslado…">➕ Agregar al día 1</button><button type=button id=bMismo class=p onclick="mismosHoteles()" title="Siguen en el mismo lugar: los hoteles suman una noche solos">🛏️ Día 2: siguen en el mismo hotel</button><button type=button id=bOtro onclick="otroLugar()" title="Cambian de lugar: se agregan el traslado y el hotel del lugar nuevo">🧳 Día 2: se mueven a otro lugar</button><span class=mut id=fechasPlan style="font-size:13px"></span></div><div id=avisoDia class=aviso style="margin-top:8px;display:none"></div>
    <h3 style="margin:18px 0 4px">➕ Adicionales <span class=mut style="font-size:13px;font-weight:500">(van en todas las opciones: asistencia, visa, seguro…)</span></h3>
    <div style="overflow-x:auto"><table class=plan id=adic><tr><th>Servicio</th><th>Detalle</th><th>Proveedor</th><th>Costo</th><th>Por</th><th>Link</th><th>Margen %</th><th>Venta</th><th title="Si cargaste varias opciones para lo mismo, marcá cuál usás">Usar</th><th></th></tr>${[...(it.lineas || []).filter(l => l.adic), ...String(it.extras || '').split('\n').map(x => x.trim()).filter(Boolean).map(x => ({ adic: true, tipo: 'Otro', nombre: x, por: 'persona' }))].map(l => filaAd(l)).join('')}</table></div>
    <button type=button onclick="otroAdicional()" style="margin-top:6px">+ Adicional</button><template id=tpl-ad>${filaAd({ adic: true, tipo: 'Otro', por: 'persona' }, 'NN')}</template>
    <template id=tpl-ln>${fila({ dia: '', tipo: 'Hotel 4★', por: 'grupo' }, 'NN')}</template></div>
  <div class=card><h2 style="margin:0">💵 Precios por persona</h2>
    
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
  const DET={'Aéreo':${JSON.stringify(TRAMOS)},'Hotel':['3★','4★','5★'],'Traslado':${JSON.stringify(MEDIOS)}},CT={tur:'Aéreo turista',pre:'Aéreo premium economy',bus:'Aéreo business'};
  // el detalle cambia según la categoría: aéreo (ida y vuelta, ida, vuelta + la clase) u hotel (3, 4 o 5 estrellas)
  function detalle(sel,ini){const tr=sel.closest('tr'),d=tr.querySelector('.det'),cl=tr.querySelector('.clase'),c=sel.value,o=DET[c]||[],v=ini?d.dataset.v:d.value;
    d.innerHTML=o.map(x=>'<option'+(x===v?' selected':'')+'>'+x+'</option>').join('');if(!o.includes(v)&&c==='Hotel')d.value='4★';if(!o.includes(v)&&c==='Traslado')d.value='Transfer';d.style.display=o.length?'':'none';cl.style.display=c==='Aéreo'?'':'none';
    if(c!=='Aéreo'&&c!=='Hotel')tr.querySelector('.detc').dataset.vacio=1;tipoFila(tr);if(!ini){tr.querySelector('.por').value=c==='Aéreo'?'persona':'grupo';tr.querySelector('.mg').value=c==='Aéreo'?5:20}}
  function tipoFila(tr){const c=tr.querySelector('.cat').value,d=tr.querySelector('.det').value,cl=tr.querySelector('.clase').value;tr.querySelector('.tipo').value=c==='Aéreo'?CT[cl]:c==='Hotel'?'Hotel '+d:c==='Traslado'?(d&&d!=='Transfer'?d:'Traslado'):c}
  document.querySelectorAll('#plan .cat').forEach(s=>detalle(s,true));
  function filaNueva(tr){const tmp=document.createElement('tbody');tmp.innerHTML=document.getElementById('tpl-ln').innerHTML.replaceAll('NN',nLn++);const nu=tmp.firstElementChild;
    if(tr){['dia','hasta','lugar','cat','por','mg'].forEach(c=>{const a=tr.querySelector('.'+c),b=nu.querySelector('.'+c);if(a&&b)b.value=a.value});nu.querySelector('.det').dataset.v=tr.querySelector('.det').value;nu.querySelector('.clase').value=tr.querySelector('.clase').value}detalle(nu.querySelector('.cat'),true);return nu}
  function otraOpcion(b){const tr=b.closest('tr');if(tr.classList.contains('ad')){const nu=tr.cloneNode(true),n=nLn++;nu.dataset.id=n;nu.querySelectorAll('[name]').forEach(e=>{e.name=e.name.replace(/_\\d+$/,'_'+n);if(e.name==='ln_id')e.value=n;if(/^ln_(prov|costo|link)_/.test(e.name))e.value='';if(e.type==='checkbox')e.checked=false});tr.after(nu);calc();return}const nu=filaNueva(tr);tr.after(nu);nu.querySelector('[name^=ln_prov_]').focus();calc()}
  const filas=()=>[...document.querySelectorAll('#plan tr.ln')],dI=t=>parseInt(t.querySelector('.dia').value)||0,hI=t=>parseInt(t.querySelector('.hasta').value)||dI(t),esH=t=>t.querySelector('.cat').value==='Hotel';
  const ultimoDia=()=>Math.max(1,...filas().map(t=>esH(t)?hI(t):dI(t)));
  function agregar(nu){const fs=filas();fs.length?fs[fs.length-1].after(nu):document.querySelector('#plan tbody').appendChild(nu);detalle(nu.querySelector('.cat'),true);return nu}
  function otraFila(){const fs=filas(),ult=fs[fs.length-1],nu=filaNueva(ult);nu.querySelector('.hasta').value='';nu.querySelector('.cat').value='Excursión';nu.querySelector('.por').value='persona';nu.querySelector('.mg').value=20;agregar(nu);nu.querySelector('.lugar').focus();calc()}
  // un día más en los mismos hoteles: los hoteles que llegan hasta el último día suman una noche
  // aviso (no frena): pasar al día siguiente sin hotel para la noche del día actual
  function avisoSinHotel(D){const hay=filas().some(t=>esH(t)&&dI(t)<=D&&hI(t)>=D);if(hay)return;const a=document.getElementById('avisoDia');a.textContent='⚠️ El día '+D+' no tiene hotel cargado. Si duermen ahí, sumá el hotel de esa noche.';a.style.display='';clearTimeout(a._t);a._t=setTimeout(()=>a.style.display='none',8000)}
  function mismosHoteles(){avisoSinHotel(ultimoDia());const D=ultimoDia(),hs=filas().filter(t=>esH(t)&&hI(t)===D);if(!hs.length)return otroLugar();hs.forEach(t=>t.querySelector('.hasta').value=D+1);calc()}
  // un día más en otro lugar: el traslado para llegar y un hotel ahí (de la misma categoría que el anterior)
  function otroLugar(){avisoSinHotel(ultimoDia());const D=ultimoDia(),N=D+1,ant=filas().filter(esH).sort((a,b)=>hI(b)-hI(a))[0],de=ant?ant.querySelector('.lugar').value:'';
    const tr=filaNueva(null);tr.querySelector('.dia').value=N;tr.querySelector('.cat').value='Traslado';tr.querySelector('.lugar').value=de?de+' – ':'';tr.querySelector('.mg').value=20;agregar(tr);
    const h=filaNueva(null);h.querySelector('.dia').value=N;h.querySelector('.cat').value='Hotel';h.querySelector('.det').dataset.v=ant?ant.querySelector('.det').value:'4★';h.querySelector('.mg').value=20;agregar(h);
    tr.querySelector('.lugar').focus();calc()}
  function otroAdicional(){const tmp=document.createElement('tbody');tmp.innerHTML=document.getElementById('tpl-ad').innerHTML.replaceAll('NN',nLn++);document.querySelector('#adic tbody').appendChild(tmp.firstElementChild);calc()}
  function validez(n){const x=new Date();x.setDate(x.getDate()+n);valida.value=x.toLocaleDateString('en-CA')}
  function calc(){document.querySelectorAll('#plan tr.ln').forEach(tipoFila);document.querySelectorAll('tr.ad').forEach(t=>t.querySelector('.tipo').value=t.querySelector('.cat').value);const np=Math.max(parseInt(pax.value)||1,1),G={};
    const rows=[...document.querySelectorAll('tr.ln')];rows.forEach(tr=>{const k=tr.classList.contains('ad')?'adic|'+tr.querySelector('.nom').value.toLowerCase()+'|'+tr.querySelector('.cat').value:tr.querySelector('.dia').value+'|'+tr.querySelector('.lugar').value.toLowerCase()+'|'+tr.querySelector('.tipo').value;(G[k]=G[k]||[]).push(tr)});
    const us=[];Object.values(G).forEach(g=>{const m=g.find(t=>t.querySelector('.el').checked)||g.filter(t=>num(t.querySelector('.costo').value)).sort((a,b)=>num(a.querySelector('.costo').value)-num(b.querySelector('.costo').value))[0]||g[0];g.forEach(t=>{const no=g.length>1&&t!==m&&num(t.querySelector('.costo').value)>0;t.classList.toggle('no',no);t.title=no?'Otra opción para lo mismo: no se usa (va la marcada con ✓ o la más barata)':''});us.push(m)});
    const pp=t=>num(t.querySelector('.costo').value)/(t.querySelector('.por').value==='persona'?1:np),tipo=t=>t.querySelector('.tipo').value,mgF=t=>parseFloat(String(t.querySelector('.mg').value).replace(',','.'))||0,vt=t=>pp(t)*(1+mgF(t)/100);
    rows.forEach(t=>{const c=num(t.querySelector('.costo').value),v=t.querySelector('.vta');if(document.activeElement!==v)v.value=c?Math.round(c*(1+mgF(t)/100)):'';const n=t.querySelector('.noches');n.textContent=t.querySelector('.cat').value==='Hotel'?(hI(t)-dI(t)+1)+' noche'+(hI(t)>dI(t)?'s':''):''});
    const ot=us.filter(t=>!clase(tipo(t))&&!est(tipo(t))),cC=ot.reduce((a,t)=>a+pp(t),0),pC=ot.reduce((a,t)=>a+vt(t),0),A={},T={};
    Object.keys(CL).forEach(k=>{const ls=us.filter(t=>clase(tipo(t))===k);if(ls.some(t=>num(t.querySelector('.costo').value)))A[k]={c:ls.reduce((a,t)=>a+pp(t),0),p:ls.reduce((a,t)=>a+vt(t),0)}});
    Object.keys(ES).forEach(k=>{const ls=us.filter(t=>est(tipo(t))===k);if(ls.some(t=>num(t.querySelector('.costo').value)))T[k]={c:ls.reduce((a,t)=>a+pp(t),0)+cC,p:ls.reduce((a,t)=>a+vt(t),0)+pC}});
    if(!Object.keys(T).length&&cC)T.sin={c:cC,p:pC};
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
    // los botones dicen a qué día van
    const U=ultimoDia();bFila.textContent='➕ Agregar al día '+U;bMismo.textContent='🛏️ Día '+(U+1)+': siguen en el mismo hotel';bOtro.textContent='🧳 Día '+(U+1)+': se mueven a otro lugar';
    fechasPlan.textContent=s?'Día '+U+' = '+fL(sumar(s,U-1))+(U>1?' · día 1 = '+fL(s):''):'Cargá la fecha de salida (abajo) para ver la fecha de cada día'}
  // si cambia la venta de una fila, se ajusta su margen
  // ✓: una sola por grupo (mismo día, lugar y tipo): al marcar una se desmarcan las otras
  const clave=tr=>tr.classList.contains('ad')?'adic|'+tr.querySelector('.nom').value.toLowerCase()+'|'+tr.querySelector('.cat').value:tr.querySelector('.dia').value+'|'+tr.querySelector('.lugar').value.trim().toLowerCase()+'|'+tr.querySelector('.tipo').value;
  document.addEventListener('change',e=>{if(!e.target.classList.contains('el')||!e.target.checked)return;const tr=e.target.closest('tr'),k=clave(tr);document.querySelectorAll('tr.ln').forEach(t=>{if(t!==tr&&clave(t)===k)t.querySelector('.el').checked=false});calc()});
  document.addEventListener('input',e=>{if(e.target.classList.contains('vta')){const tr=e.target.closest('tr'),c=num(tr.querySelector('.costo').value),v=num(e.target.value);if(c&&v)tr.querySelector('.mg').value=Math.round((v/c-1)*1000)/10}calc()});document.addEventListener('change',calc);calc();
  </script>`;
}

// lo que ve el cliente: a alto nivel (el día por día y los proveedores quedan para Sol): el recorrido con sus noches,
// qué incluye y al pie las tablas de precios por persona
function cliente(it0, k, $) {
  const it = normalizar(it0), pr = precios(it, k.pax || 1), u = usadas(it), sale = iso(k.sale);
  // el recorrido: cada lugar con sus noches, según los hoteles
  const tramos = [];
  for (const l of u.filter(x => estDe(x.tipo)).sort((a, b) => a.dia - b.dia)) { const h = l.hasta || l.dia;
    let t = tramos.find(x => x.lugar.toLowerCase() === String(l.lugar || '').toLowerCase() && x.desde === l.dia);
    if (!t) { t = { lugar: l.lugar || '', desde: l.dia, hasta: h }; tramos.push(t); } t.hasta = Math.max(t.hasta, h); }
  const recorrido = tramos.filter(t => t.lugar).map(t => { const n = t.hasta - t.desde + 1; return `<b>${esc(t.lugar)}</b> <span class=mut>(${n} noche${n > 1 ? 's' : ''})</span>`; }).join(' → ');
  const noches = tramos.reduce((a, t) => a + (t.hasta - t.desde + 1), 0);
  const uniq = a => [...new Set(a.filter(Boolean))];
  const aereos = u.filter(l => claseDe(l.tipo)), tram = uniq(aereos.map(l => l.tramo)), internos = aereos.some(l => l.tramo === 'Interno');
  const de = t => uniq(u.filter(l => !l.adic && l.tipo === t).map(l => l.lugar));
  const inc = [];
  if (aereos.length) inc.push(`✈️ Vuelos ${tram.includes('Ida y vuelta') || (tram.includes('Ida') && tram.includes('Vuelta')) ? 'de ida y vuelta' : tram.includes('Ida') ? 'de ida' : tram.includes('Vuelta') ? 'de vuelta' : ''}${internos ? ' y vuelos internos' : ''}${aereos[0]?.lugar ? ` (${esc(aereos[0].lugar)}${aereos.length > 1 && !internos ? '…' : ''})` : ''}`);
  if (noches) inc.push(`🏨 Alojamiento: ${noches} noche${noches > 1 ? 's' : ''}, en la categoría que elijas`);
  if (de('Traslado').length) inc.push('🚐 Traslados');
  for (const [t, ic] of [['Tren', '🚆'], ['Ferry', '⛴️'], ['Bus', '🚌']]) if (de(t).length) inc.push(`${ic} ${t}: ${de(t).map(esc).join(', ')}`);
  if (de('Auto').length) inc.push('🚗 Alquiler de auto');
  // la excursión se nombra con lo que cargó Sol en Proveedor (sin lo que va entre paréntesis, que suele ser la agencia)
  const exc = uniq(u.filter(l => !l.adic && l.tipo === 'Excursión').map(l => l.nombre || String(l.proveedor || '').replace(/\s*\([^)]*\)\s*/g, ' ').trim() || l.lugar));
  if (exc.length) inc.push(`🎟️ Excursiones: ${exc.map(esc).join(', ')}`);
  for (const l of u.filter(l => l.adic)) inc.push(`✔️ ${esc(l.tipo === 'Otro' ? l.nombre || 'Otro' : l.tipo)}`);
  for (const x of String(it.extras || '').split('\n').map(x => x.trim()).filter(Boolean)) inc.push('✔️ ' + esc(x));
  // precios pensados para el cliente: una tarjeta por opción con el total (por persona y para todo el grupo),
  // con el vuelo más económico; las otras clases de vuelo van abajo como "cuánto suma"
  const pax = Math.max(1, +k.pax || 1), R = x => Math.round(x);
  const clases = Object.keys(CLASES).filter(x => pr.aereo[x]), ests = [...Object.keys(ESTRELLAS), 'sin'].filter(x => pr.terr[x]);
  const base = clases[0], pa = base ? pr.aereo[base].p : 0;
  const total = pp => `<div style="font-size:22px;font-weight:700;margin-top:4px">${$(R(pp))} <span style="font-size:14px;font-weight:400">por persona</span></div>${pax > 1 ? `<div style="margin-top:2px">Total para ${pax} personas: <b>${$(R(pp * pax))}</b></div>` : ''}`;
  const card = (tit, sub, pp) => `<div style="border:1px solid #E1E5EA;border-radius:12px;padding:12px 14px;margin-top:10px"><div style="font-weight:600">${tit}</div>${sub ? `<div class=mut style="font-size:13px">${sub}</div>` : ''}${total(pp)}</div>`;
  const vuelo = base ? `con vuelo en ${CLASES[base].toLowerCase()}` : '';
  const cards = ests.length
    ? ests.map((e, i) => card(e === 'sin' ? 'Paquete' : `Opción ${i + 1}: hoteles ${e}★`, [vuelo, 'todo lo que figura en "Qué incluye"'].filter(Boolean).join(' · '), pa + pr.terr[e].p)).join('')
    : clases.map(c => card(`Vuelo en ${CLASES[c].toLowerCase()}`, '', pr.aereo[c].p)).join('');
  const upg = ests.length && clases.length > 1 ? `<h3>¿Querés volar en otra clase?</h3><p class=mut style="margin-top:-4px">A cualquiera de las opciones de arriba se le suma:</p><table style="width:100%;border-collapse:collapse">${clases.slice(1).map(c => { const d = pr.aereo[c].p - pa; return `<tr><td style="padding:6px 8px;border-bottom:1px solid #F0F2F4">${CLASES[c]}</td><td style="text-align:right;padding:6px 8px;border-bottom:1px solid #F0F2F4"><b>+ ${$(R(d))}</b> por persona${pax > 1 ? ` <span class=mut>(+ ${$(R(d * pax))} en total)</span>` : ''}</td></tr>`; }).join('')}</table>` : '';
  void sale;
  return `${recorrido ? `<h3>Recorrido</h3><p>${recorrido}</p>` : ''}
    ${inc.length ? `<h3>Qué incluye</h3><ul>${inc.map(x => `<li>${x}</li>`).join('')}</ul>` : ''}
    <h3>Opciones y precios</h3>${cards}${upg}`;
}
// el cotizador de Sol en modo lectura: todas las filas que cargó, con sus opciones, costos y lo que se usa
function vista(it0, { pax = 1, $ }) {
  const it = normalizar(it0), n = Math.max(1, +pax || 1), u = new Set(usadas(it)), pr = precios(it, n);
  const det = l => { const c = catDe(l.tipo); return c === 'Aéreo' ? [l.tramo, CLASES[claseDe(l.tipo)]].filter(Boolean).join(' · ') : c === 'Hotel' ? estDe(l.tipo) + '★' : c === 'Traslado' ? (l.tipo === 'Traslado' ? 'Transfer' : l.tipo) : ''; };
  const td = (x, st = '') => `<td style="padding:6px 8px;border-bottom:1px solid #F0F2F4;${st}">${x ?? ''}</td>`;
  const fila = l => { const usa = u.has(l), gris = !usa && num(l.costo); return `<tr style="${gris ? 'color:#9AA3AD' : ''}">${l.adic ? '' : td(l.dia) + td(l.hasta && l.hasta !== l.dia ? l.hasta : '—')}${td(esc(l.adic ? (l.tipo === 'Otro' ? '' : l.tipo) : l.lugar || ''))}${l.adic ? td(esc(l.nombre || '')) : td(catDe(l.tipo)) + td(esc(det(l)))}${td(esc(l.proveedor || ''))}${td(num(l.costo) ? $(num(l.costo)) : '—', 'text-align:right')}${td(l.por === 'persona' ? 'c/u' : 'grupo')}${td(mrg(l, it) + '%', 'text-align:right')}${td(num(l.costo) ? $(Math.round(vtaDe(l, n, it))) + ' <span class=mut style="font-size:11px">pp</span>' : '—', 'text-align:right')}${td(usa ? '✓' : '', 'text-align:center')}${td(l.link ? `<a href="${esc(l.link)}" target=_blank rel=noopener>↗</a>` : '')}</tr>`; };
  const th = cols => `<tr>${cols.map(c => `<th style="text-align:left;padding:6px 8px;border-bottom:2px solid #E1E5EA;font-size:12px;text-transform:uppercase;color:#6B7580">${c}</th>`).join('')}</tr>`;
  const ls = (it.lineas || []).filter(l => !l.adic).sort((a, b) => a.dia - b.dia), ad = (it.lineas || []).filter(l => l.adic);
  const tabla = (tit, filas) => filas.length ? `<table style="border-collapse:collapse;margin-top:6px"><tr><th style="text-align:left;padding:4px 10px">${tit}</th><th style="text-align:right;padding:4px 10px">Costo</th><th style="text-align:right;padding:4px 10px">Precio</th></tr>${filas.map(([nm, x]) => `<tr><td style="padding:4px 10px">${nm}</td><td style="text-align:right;padding:4px 10px">${$(Math.round(x.c))}</td><td style="text-align:right;padding:4px 10px"><b>${$(Math.round(x.p))}</b></td></tr>`).join('')}</table>` : '';
  return `<div class=card><h2 style="margin:0 0 6px">📅 Armado por día</h2><div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:14px">${th(['Día', 'Hasta', 'Destino / tramo', 'Categoría', 'Detalle', 'Proveedor', 'Costo', 'Por', 'Margen', 'Venta', 'Usar', 'Link'])}${ls.map(fila).join('') || '<tr><td colspan=12 class=mut style="padding:8px">Sin filas cargadas.</td></tr>'}</table></div>
    ${ad.length ? `<h3 style="margin-top:14px">Adicionales</h3><div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:14px">${th(['Servicio', 'Detalle', 'Proveedor', 'Costo', 'Por', 'Margen', 'Venta', 'Usar', 'Link'])}${ad.map(fila).join('')}</table></div>` : ''}
    <p class=mut style="font-size:13px;margin-top:8px">En gris, las alternativas que no se usan (se usa la marcada con ✓ o, si no hay ninguna, la más barata).</p></div>
    <div class=card><h2 style="margin:0 0 6px">💲 Precios por persona</h2><div class=row style="gap:30px;flex-wrap:wrap;align-items:flex-start">${tabla('Aéreo', Object.keys(CLASES).filter(x => pr.aereo[x]).map(x => [CLASES[x], pr.aereo[x]]))}${tabla('Terrestre', [...Object.keys(ESTRELLAS), 'sin'].filter(x => pr.terr[x]).map(x => [ESTRELLAS[x] || 'Terrestre', pr.terr[x]]))}</div></div>`;
}
// cómo se nombra la opción elegida (para el repaso y Lo que confirmó)
const nombreEleccion = (it, pax) => { const { el } = totales(it, pax); return [el.aereo ? 'Aéreo ' + CLASES[el.aereo].toLowerCase() : '', el.est && el.est !== 'sin' ? `alojamiento ${el.est}★` : ''].filter(Boolean).join(' + '); };

module.exports = { CLASES, ESTRELLAS, TIPOS, CATS, normalizar, inicial, sinPrecios, precios, eleccion, totales, items, leer, editor, script, cliente, vista, nombreEleccion, fechaL };
