// Documentación de viaje (ficha / vouchers): se arma sola con lo reservado (vuelos de Amadeus, hoteles, auto,
// traslados y excursiones) con el diseño de Paybe. Sol la revisa y completa en Reservando y se le manda al cliente
// cuando termina de pagar. Se ve en /caso/:id/ficha (equipo) y en /f/:token (cliente), y se descarga como PDF.
const crypto = require('crypto');
const { q, one } = require('./db');
const { esc } = require('./views');

const MES = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];
const MESL = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
const ymd = d => !d ? null : d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10);
const P = f => { const [y, m, d] = f.split('-').map(Number); return { y, m, d }; };
const dm = f => f ? `${String(P(f).d).padStart(2, '0')}/${String(P(f).m).padStart(2, '0')}` : '';
const corto = f => f ? `${String(P(f).d).padStart(2, '0')}.${String(P(f).m).padStart(2, '0')}.${String(P(f).y).slice(2)}` : '';
const largo = f => f ? `${String(P(f).d).padStart(2, '0')} ${MESL[P(f).m - 1]}` : 'A CONFIRMAR';
const rango = (a, b) => !a || !b ? '' : P(a).m === P(b).m ? `${String(P(a).d).padStart(2, '0')}–${String(P(b).d).padStart(2, '0')} ${MES[P(b).m - 1]}` : `${String(P(a).d).padStart(2, '0')} ${MES[P(a).m - 1]} – ${String(P(b).d).padStart(2, '0')} ${MES[P(b).m - 1]}`;
const noches = (a, b) => a && b ? Math.round((Date.parse(b) - Date.parse(a)) / 864e5) : 0;
const tit = s => String(s || '').toLowerCase().replace(/(^|[\s'-])\S/g, m => m.toUpperCase());
const url = x => /^https?:\/\/\S+$/.test(x || '') ? x : null;

// aeropuertos: nombre grande + detalle chico (como en la ficha de Costa Rica)
const AP = {
  AEP: ['Aeroparque', 'Buenos Aires, Argentina'], EZE: ['Ezeiza', 'Buenos Aires, Argentina'], COR: ['Córdoba', 'Argentina'], MDZ: ['Mendoza', 'Argentina'], BRC: ['Bariloche', 'Argentina'], IGR: ['Iguazú', 'Argentina'], USH: ['Ushuaia', 'Argentina'], FTE: ['El Calafate', 'Argentina'], SLA: ['Salta', 'Argentina'],
  LIM: ['Lima', 'Jorge Chávez Aep, Perú'], CUZ: ['Cusco', 'Perú'], SJO: ['San José', 'Juan Santamaría Aep, Costa Rica'], LIR: ['Liberia', 'Costa Rica'], PTY: ['Panamá', 'Tocumen Aep, Panamá'], BOG: ['Bogotá', 'El Dorado Aep, Colombia'], CTG: ['Cartagena', 'Colombia'], MDE: ['Medellín', 'Colombia'], SCL: ['Santiago', 'Chile'],
  MVD: ['Montevideo', 'Carrasco Aep, Uruguay'], PDP: ['Punta del Este', 'Uruguay'], GRU: ['São Paulo', 'Guarulhos Aep, Brasil'], GIG: ['Río de Janeiro', 'Galeão Aep, Brasil'], REC: ['Recife', 'Guararapes Aep, Brasil'], SSA: ['Salvador', 'Brasil'], FLN: ['Florianópolis', 'Brasil'], MCZ: ['Maceió', 'Brasil'], NAT: ['Natal', 'Brasil'], FOR: ['Fortaleza', 'Brasil'],
  MIA: ['Miami', 'Miami Intl, EE.UU.'], JFK: ['Nueva York', 'JFK, EE.UU.'], EWR: ['Nueva York', 'Newark, EE.UU.'], MCO: ['Orlando', 'EE.UU.'], CUN: ['Cancún', 'México'], MEX: ['Ciudad de México', 'México'], PUJ: ['Punta Cana', 'Rep. Dominicana'], SDQ: ['Santo Domingo', 'Rep. Dominicana'], AUA: ['Aruba', 'Reina Beatrix Aep'], HAV: ['La Habana', 'Cuba'],
  MAD: ['Madrid', 'Barajas Aep, España'], BCN: ['Barcelona', 'El Prat Aep, España'], FCO: ['Roma', 'Fiumicino Aep, Italia'], MXP: ['Milán', 'Malpensa Aep, Italia'], VCE: ['Venecia', 'Marco Polo Aep, Italia'], FLR: ['Florencia', 'Peretola Aep, Italia'], NAP: ['Nápoles', 'Italia'], CDG: ['París', 'Charles de Gaulle, Francia'], LHR: ['Londres', 'Heathrow, Reino Unido'],
  AMS: ['Ámsterdam', 'Schiphol, Países Bajos'], FRA: ['Fráncfort', 'Alemania'], LIS: ['Lisboa', 'Portugal'], IST: ['Estambul', 'Turquía'], ATH: ['Atenas', 'Grecia'], DOH: ['Doha', 'Qatar'], DXB: ['Dubái', 'Emiratos Árabes'], BKK: ['Bangkok', 'Tailandia'], NRT: ['Tokio', 'Narita, Japón'], HND: ['Tokio', 'Haneda, Japón'], PEK: ['Pekín', 'China'], PVG: ['Shanghái', 'China'],
};
const AR = new Set(['AEP', 'EZE', 'COR', 'MDZ', 'BRC', 'IGR', 'USH', 'FTE', 'SLA', 'TUC', 'NQN', 'ROS', 'MDQ']);
const ap = c => AP[c] || [c, ''];

// todo lo que hace falta para armar la ficha
async function datos(casoId) {
  const c = await one('select c.*, p.nombre from casos c join personas p on p.id=c.persona_id where c.id=$1', [casoId]); if (!c) return null;
  const k = await one(`select * from cotizaciones where caso_id=$1 and estado='aceptada' order by id desc limit 1`, [casoId]);
  const [reservas, pnrs, pax] = await Promise.all([
    q(`select * from reservas where caso_id=$1 and estado='confirmada' order by coalesce(f1, '9999'), coalesce(dia, 999), id`, [casoId]),
    q('select * from pnrs where caso_id=$1 order by id', [casoId]),
    q('select p.nombre from caso_pasajeros cp join personas p on p.id=cp.persona_id where cp.caso_id=$1 order by cp.creado', [casoId]),
  ]);
  const tipo = r => r.tipo || String(r.servicio || '').split(' · ')[0];
  const pasajeros = pax.length ? pax.map(x => x.nombre) : [c.nombre];
  const f = c.ficha || {};
  return { c, k, reservas, pnrs, tipo, pasajeros, f, sale: ymd(k?.sale || c.sale), vuelve: ymd(k?.vuelve || c.vuelve) };
}

// lo que le falta a la ficha para estar completa (se muestra en el paso "Ficha de viaje")
function faltantes(d) {
  const out = [];
  if (!url(d.f.portada) && !d.reservas.some(r => url(r.info?.foto))) out.push({ que: 'la foto de portada', donde: 'portada' });
  for (const r of d.reservas.filter(r => d.tipo(r) === 'Hotel')) {
    const i = r.info || {}, n = r.nombre || 'un hotel', fl = [!i.direccion && 'dirección', !url(i.foto) && 'foto', !i.habitacion && 'tipo de habitación', !i.regimen && 'régimen'].filter(Boolean);
    if (fl.length) out.push({ que: `${fl.join(', ')} de ${n}`, donde: 'r' + r.id });
  }
  for (const x of d.pnrs) if (!x.data?.equipaje) out.push({ que: `el equipaje de la reserva ${x.localizador || ''}`, donde: 'p' + x.id });
  return out;
}

// trayectos de vuelo: tramos seguidos (conexiones) forman un trayecto
function trayectos(pnrs) {
  const ts = []; for (const x of pnrs) for (const t of (x.data?.tramos || [])) ts.push({ ...t, pnr: x });
  ts.sort((a, b) => (a.fecha + (a.sale || '') < b.fecha + (b.sale || '') ? -1 : 1));
  const gs = [];
  for (const t of ts) {
    const g = gs[gs.length - 1], prev = g && g[g.length - 1];
    const lleg = prev && Date.parse(`${prev.llega_fecha || prev.fecha}T${prev.llega || '00:00'}:00Z`), sal = Date.parse(`${t.fecha}T${t.sale || '00:00'}:00Z`);
    if (prev && prev.hasta === t.desde && prev.pnr.id === t.pnr.id && sal - lleg < 24 * 3600e3 && sal >= lleg) { t.escala = Math.round((sal - lleg) / 60e3); g.push(t); } else gs.push([t]);
  }
  return gs.map((g, i) => ({ tramos: g, titulo: i === 0 && AR.has(g[0].desde) ? 'Vuelos de ida' : AR.has(g[g.length - 1].hasta) && i === gs.length - 1 ? 'Vuelos de regreso' : `Vuelo ${ap(g[0].desde)[0]} → ${ap(g[g.length - 1].hasta)[0]}` }));
}

const CSS = `
@page{size:A4;margin:0}*{box-sizing:border-box}body{margin:0;background:#E9E4E2;font-family:Arial,Helvetica,sans-serif;color:#1F3A4D}
.pg{width:210mm;min-height:297mm;margin:16px auto;background:#FFF6F4;padding:16mm 18mm 0;position:relative;display:flex;flex-direction:column;box-shadow:0 2px 12px rgba(0,0,0,.08)}
.hd{display:flex;justify-content:space-between;align-items:center;padding-bottom:9mm;border-bottom:1px solid #E7B8B9}.hd img{height:16mm;width:auto}.hd .sec{color:#D8626B;font-size:9.5pt;letter-spacing:.22em;font-weight:700;text-align:right;text-transform:uppercase}
.ft{margin-top:auto;border-top:1px solid #EAD7D4;padding:6mm 0 8mm;display:flex;gap:5mm;font-size:8pt;align-items:center;white-space:nowrap}.ft b{letter-spacing:.18em}.ft a{color:#1F3A4D}.ft .n{margin-left:auto;font-weight:700}
h1.t{font-family:Georgia,'Times New Roman',serif;font-size:34pt;margin:12mm 0 8mm;letter-spacing:-.01em}
.lbl{color:#376A89;font-size:9pt;letter-spacing:.2em;font-weight:700;text-transform:uppercase}.lbl.c{color:#D8626B;font-size:11pt}
.box{background:#F9E8E6;padding:6mm 7mm}.g2{display:grid;grid-template-columns:1fr 1fr;gap:5mm}.g3{display:grid;grid-template-columns:1fr 1fr 1fr;gap:5mm}
.big{font-size:15pt;font-weight:700;margin-top:3mm}.v{font-size:12.5pt;margin-top:3mm}.mut{color:#7A8794}
.cov{padding-top:16mm}.cov .foto{height:118mm;background:#D9E4EA center/cover;margin:10mm 0 14mm}.cov h1{font-family:Georgia,serif;font-size:52pt;margin:6mm 0 12mm;text-transform:uppercase;letter-spacing:.01em;line-height:1}
.it{display:grid;grid-template-columns:14mm 1fr 52mm 28mm;padding:6mm 0;border-bottom:1px solid #F0DCD9;align-items:baseline}.it .n{color:#D8626B;font-weight:700}.it .c{font-size:15pt;font-weight:700;text-transform:uppercase}.it .r{text-align:right}
.tr{margin-top:6mm}.tr .rt{display:flex;justify-content:space-between;align-items:center;margin:6mm 0 3mm}.tr .rt .a{font-size:27pt;font-weight:700;text-transform:uppercase}.tr .rt .x{color:#D8626B;font-size:20pt}
.tr .sub{display:flex;justify-content:space-between;font-size:10.5pt}.tr .hs{display:flex;justify-content:space-between;font-weight:700;font-size:12pt;margin-top:6mm}
.esc{color:#D8626B;font-size:10pt;letter-spacing:.2em;font-weight:700;margin:7mm 0 1mm;text-transform:uppercase}
.hn{font-family:Georgia,serif;font-size:28pt;font-weight:700;text-transform:uppercase;margin:3mm 0 5mm;line-height:1.1}.hf{height:78mm;background:#D9E4EA center/cover;margin:7mm 0 6mm}
.row{display:grid;grid-template-columns:62mm 1fr;padding:3.5mm 0;border-bottom:1px solid #F0DCD9;font-size:11pt}.row b{font-weight:700}
.li{display:grid;grid-template-columns:26mm 1fr auto;gap:4mm;padding:4.5mm 0;border-bottom:1px solid #F0DCD9;font-size:11pt;align-items:baseline}
@media print{body{background:none}.pg{margin:0;box-shadow:none;page-break-after:always;break-after:page;height:297mm}.no{display:none!important}}
`;

function html(d, { publico, imprimir } = {}) {
  const { c, k, reservas, pnrs, tipo, pasajeros, f, sale, vuelve } = d;
  const destino = f.titulo || k?.viaje || 'Tu viaje';
  const hoteles = reservas.filter(r => tipo(r) === 'Hotel').sort((a, b) => (a.f1 || '') < (b.f1 || '') ? -1 : 1);
  const autos = reservas.filter(r => tipo(r) === 'Auto');
  const otros = reservas.filter(r => !['Hotel', 'Aéreo', 'Auto'].includes(tipo(r)));
  const portada = url(f.portada) || hoteles.map(r => url(r.info?.foto)).find(Boolean);
  const ciudad = r => String(r.servicio || '').split(' · ')[1] || '';
  let n = 0;
  const pagina = (sec, body) => { n++; return `<section class=pg><div class=hd><img src="/logo.png" alt="Paybe Turismo"><div class=sec>Documentación de viaje &nbsp;/&nbsp; ${sec}</div></div>${body}
    <div class=ft><b>PAYBE TURISMO</b><span><a href="https://wa.me/5491153272067"><b style="letter-spacing:0">WhatsApp</b> +54 9 11 53272067</a></span><span><a href="mailto:sol@paybe.com.ar"><b style="letter-spacing:0">Email</b> sol@paybe.com.ar</a></span><span><b style="letter-spacing:0">Instagram</b> @paybe.turismo</span><span class=n>${String(n + 1).padStart(2, '0')}</span></div></section>`; };

  const cov = `<section class="pg cov"><img src="/logo.png" alt="Paybe Turismo" style="height:22mm;width:auto;align-self:flex-start;margin-bottom:9mm"><div style="border-top:1px solid #E7B8B9"></div>
    <div class=foto style="${portada ? `background-image:url('${esc(portada)}')` : ''}">${portada ? '' : '<div style="height:100%;display:flex;align-items:center;justify-content:center;color:#7A8794">Foto de portada</div>'}</div>
    <div class=lbl style="font-size:15pt">Documentación de viaje</div><h1>${esc(destino)}</h1><div style="border-top:1px solid #F0DCD9;padding-top:10mm" class=g2>
    <div><div class=lbl>Pasajeros</div><div style="font-size:15pt;margin-top:5mm;line-height:1.35">${pasajeros.map(esc).join('<br>')}</div></div>
    <div><div class=lbl>Fechas de viaje</div><div style="font-size:15pt;margin-top:5mm">${sale && vuelve ? `${corto(sale)} al ${corto(vuelve)}` : 'A confirmar'}</div></div></div></section>`;

  const exc = otros.filter(r => tipo(r) === 'Excursión').map(r => r.nombre).filter(Boolean);
  const tras = [...autos.map(r => `Auto: ${r.nombre || 'alquiler'}`), ...otros.filter(r => ['Traslado', 'Tren', 'Ferry', 'Bus'].includes(tipo(r))).map(r => r.nombre || ciudad(r))].filter(Boolean);
  const gs = trayectos(pnrs);
  const vuelosTxt = gs.length ? gs.map(g => g.tramos.length > 1 ? `${g.titulo} con ${g.tramos.length - 1 === 1 ? 'una escala' : g.tramos.length - 1 + ' escalas'}` : g.titulo).join(' · ') : reservas.some(r => tipo(r) === 'Aéreo') ? 'Incluidos' : 'No contratados';
  const resumen = pagina('Resumen', `<h1 class=t>Itinerario</h1>
    ${hoteles.map((r, i) => `<div class=it><span class=n>${String(i + 1).padStart(2, '0')}</span><span class=c>${esc(ciudad(r))}</span><span>${rango(r.f1, r.f2)}</span><span class=r>[${noches(r.f1, r.f2)} noche${noches(r.f1, r.f2) === 1 ? '' : 's'}]</span></div>`).join('') || '<p class=mut>Sin alojamientos.</p>'}
    <div class="lbl c" style="margin:12mm 0 6mm">Servicios del viaje</div><div class=g2>
      <div class=box><div class=lbl>Vuelos</div><div class=v>${esc(vuelosTxt)}</div></div>
      <div class=box><div class=lbl>Alojamiento</div><div class=v>${hoteles.length ? `${hoteles.length} alojamiento${hoteles.length > 1 ? 's' : ''} · ${noches(hoteles[0].f1, hoteles[hoteles.length - 1].f2)} noches` : 'No contratado'}</div></div>
      <div class=box><div class=lbl>Traslados / auto</div><div class=v>${tras.length ? esc(tras.join(' · ')) : 'No contratado'}</div></div>
      <div class=box><div class=lbl>Experiencias</div><div class=v>${exc.length ? esc(exc.join(' · ')) : 'No contratado'}</div></div></div>`);

  const eq = x => x.pnr.data?.equipaje || {};
  const vuelos = gs.map(g => { const p = g.tramos[0].pnr, e = eq(g.tramos[0]), ps = (p.data?.pasajeros || []).map(x => tit(`${x.nombre} ${x.apellido}`));
    return pagina('Vuelos', `<h1 class=t>${esc(g.titulo)}</h1>${g.tramos.map((t, i) => `${t.escala != null ? `<div class=esc>Escala · Aeropuerto de ${esc(ap(t.desde)[0])} · ${String(Math.floor(t.escala / 60)).padStart(2, '0')}:${String(t.escala % 60).padStart(2, '0')}hs de conexión</div>` : ''}
      <div class="box tr"><div class=lbl style="font-size:11pt">Tramo ${String(i + 1).padStart(2, '0')} &nbsp;·&nbsp; ${esc((require('./reservas').AER || {})[t.aerolinea] || t.aerolinea)} &nbsp;·&nbsp; ${esc(t.vuelo)}</div>
        <div class=rt><span class=a>${esc(ap(t.desde)[0])}</span><span class=x>→</span><span class=a>${esc(ap(t.hasta)[0])}</span></div>
        <div class=sub><span>${esc(ap(t.desde)[1])}</span><span>${esc(ap(t.hasta)[1])}</span></div>
        <div class=hs><span>Salida &nbsp;${dm(t.fecha)}, ${esc(t.sale || '')}hs</span><span>Llegada &nbsp;${dm(t.llega_fecha || t.fecha)}, ${esc(t.llega || '')}hs</span></div></div>`).join('')}
      <div class=g2 style="margin-top:10mm"><div><div class=lbl>Código de reserva</div><div class=big>${esc(p.localizador || '—')}</div></div><div><div class=lbl>Pasajeros</div><div class=v style="line-height:1.35">${(ps.length ? ps : pasajeros).map(esc).join('<br>')}</div></div></div>
      <div class="lbl c" style="margin:9mm 0 4mm">Equipaje</div><div class="box g3"><div><div class=lbl>Artículo personal</div><div class=big style="font-size:12.5pt">${esc(e.personal || 'A confirmar')}</div></div><div><div class=lbl>Equipaje de cabina</div><div class=big style="font-size:12.5pt">${esc(e.cabina || 'A confirmar')}</div></div><div><div class=lbl>Equipaje despachado</div><div class=big style="font-size:12.5pt">${esc(e.despachado || 'A confirmar')}</div></div></div>`); }).join('');

  const auto = autos.map(r => { const i = r.info || {};
    return pagina('Alquiler de auto', `<h1 class=t>Auto de alquiler</h1><div class="box g2"><div><div class=lbl>Empresa de alquiler</div><div class=big>${esc(r.nombre || '—')}</div></div><div><div class=lbl>Código de reserva</div><div class=big>${esc(r.codigo || '—')}</div></div></div>
      <div class=g2 style="margin-top:6mm"><div class=box><div class=lbl>Retiro</div><div class=big style="font-size:20pt">${dm(r.f1).replace('/', '.')}${r.hora ? ' · ' + esc(r.hora) + 'hs' : ''}</div><div class=v style="font-size:10.5pt">${esc(i.retiro_lugar || '')}</div></div>
        <div class=box><div class=lbl>Devolución</div><div class=big style="font-size:20pt">${dm(i.devolucion_fecha || r.f2).replace('/', '.')}${i.devolucion_hora ? ' · ' + esc(i.devolucion_hora) + 'hs' : ''}</div><div class=v style="font-size:10.5pt">${esc(i.devolucion_lugar || i.retiro_lugar || '')}</div></div></div>
      <div class=g2 style="margin-top:8mm"><div><div class=lbl>Categoría del vehículo</div><div class=v>${esc(i.categoria || 'A confirmar')}</div></div><div><div class=lbl>Conductor principal</div><div class=v>${esc(i.conductor || pasajeros[0] || '')}</div></div></div>
      ${i.condiciones || r.nota ? `<div class="lbl c" style="margin:9mm 0 2mm">Condiciones de la reserva</div><div style="font-size:11pt;line-height:1.6;white-space:pre-line">${esc(i.condiciones || r.nota)}</div>` : ''}`); }).join('');

  const hotel = hoteles.map(r => { const i = r.info || {}, dir = i.direccion || '';
    return pagina('Alojamiento', `<div class=lbl style="font-size:11pt;margin-top:8mm">Alojamiento ${esc(ciudad(r))}</div><div class=hn>${esc(r.nombre || 'Hotel')}</div>
      ${dir ? `<div style="font-size:13pt">${esc(dir)}</div><a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(dir + ' ' + (r.nombre || ''))}" style="display:inline-block;margin-top:5mm;color:#376A89;font-weight:700;font-size:12pt">Abrir dirección en Google Maps ↗</a>` : '<div class=mut>Dirección a confirmar</div>'}
      <div class=g2 style="margin-top:6mm"><div class=box><div class=lbl>Check-in</div><div class=big style="font-size:20pt">${largo(r.f1)}</div><div class=mut style="margin-top:3mm">Desde las ${esc(i.checkin || '15')}hs</div></div><div class=box><div class=lbl>Check-out</div><div class=big style="font-size:20pt">${largo(r.f2)}</div><div class=mut style="margin-top:3mm">Hasta las ${esc(i.checkout || '11')}hs</div></div></div>
      <div class=g2 style="margin-top:6mm"><div><div class=lbl>Tipo de habitación</div><div class=v>${esc(i.habitacion || 'A confirmar')}</div></div><div><div class=lbl>Régimen alimenticio</div><div class=v>${esc(i.regimen || 'A confirmar')}</div></div></div>
      ${url(i.foto) ? `<div class=hf style="background-image:url('${esc(i.foto)}')"></div>` : '<div style="height:10mm"></div>'}
      ${i.extras ? `<div class=box><div class="lbl c">Características / extras</div><div class=v style="line-height:1.4">${esc(i.extras)}</div></div>` : ''}
      ${r.codigo ? `<div class=mut style="margin-top:4mm;font-size:10pt">Código de reserva: <b style="color:#1F3A4D">${esc(r.codigo)}</b></div>` : ''}`); }).join('');

  const serv = otros.length ? pagina('Servicios', `<h1 class=t>Traslados y experiencias</h1>${otros.sort((a, b) => ((a.f1 || '9') + (a.hora || '')) < ((b.f1 || '9') + (b.hora || '')) ? -1 : 1).map(r => `<div class=li><span><b>${r.f1 ? dm(r.f1) : ''}</b>${r.hora ? `<br><span class=mut>${esc(r.hora)}hs</span>` : ''}</span><span><b>${esc(r.nombre || String(r.servicio).split(' · ').slice(1).join(' · '))}</b>${r.nota ? `<br><span class=mut>${esc(r.nota)}</span>` : ''}${/^Asistencia/.test(tipo(r)) && sale && vuelve ? `<br><span class=mut>Cubre del ${dm(sale)} al ${dm(vuelve)}</span>` : ''}</span><span>${r.codigo ? `<span class=lbl style="letter-spacing:.08em">Código</span><br><b>${esc(r.codigo)}</b>` : ''}</span></div>`).join('')}`) : '';

  const barra = publico ? `<div class=no style="position:sticky;top:0;background:#1F3A4D;color:#fff;padding:10px 16px;display:flex;justify-content:center;gap:10px;z-index:9"><button onclick="print()" style="font:600 14px Arial;padding:8px 16px;border-radius:8px;border:0;background:#D8626B;color:#fff;cursor:pointer">Descargar PDF</button></div>`
    : `<div class=no style="position:sticky;top:0;background:#1F3A4D;color:#fff;padding:10px 16px;display:flex;justify-content:space-between;gap:10px;z-index:9;align-items:center;font:14px Arial"><a href="/caso/${c.id}?paso=ficha#reservar" style="color:#fff">← Volver a la ficha del cliente</a><span>Así la ve ${esc(c.nombre)}</span><button onclick="print()" style="font:600 14px Arial;padding:8px 16px;border-radius:8px;border:0;background:#D8626B;color:#fff;cursor:pointer">Descargar PDF</button></div>`;
  return `<!doctype html><html lang=es><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Documentación de viaje · ${esc(destino)} · Paybe Turismo</title><link rel=icon type=image/png href="/favicon.png"><style>${CSS}</style></head><body>${barra}${cov}${resumen}${vuelos}${auto}${hotel}${serv}<script>(()=>{const z=()=>{const w=innerWidth/830;document.querySelectorAll('section.pg').forEach(p=>p.style.zoom=w<1?w:'')};z();addEventListener('resize',z);addEventListener('beforeprint',()=>document.querySelectorAll('section.pg').forEach(p=>p.style.zoom=''));addEventListener('afterprint',z)})()</script>${imprimir ? '<script>addEventListener("load",()=>setTimeout(print,600))</script>' : ''}</body></html>`;
}

async function token(casoId) {
  const c = await one('select ficha_token from casos where id=$1', [casoId]); if (c?.ficha_token) return c.ficha_token;
  const t = crypto.randomBytes(12).toString('hex'); await q('update casos set ficha_token=$2 where id=$1', [casoId, t]); return t;
}

function publica(app, { wrap }) {
  app.get('/f/:token', wrap(async (req, res) => {
    const c = await one('select id from casos where ficha_token=$1', [req.params.token]); if (!c) return res.status(404).send('Este link ya no existe.');
    res.send(html(await datos(c.id), { publico: true }));
  }));
}

function rutas(app, { wrap, log }) {
  app.get('/caso/:id/ficha', wrap(async (req, res) => { const d = await datos(req.params.id); if (!d) return res.status(404).send('No existe'); res.send(html(d, { imprimir: req.query.pdf })); }));
  // portada y título de la ficha
  app.post('/caso/:id/ficha', wrap(async (req, res) => {
    const c = await one('select * from casos where id=$1', [req.params.id]); if (!c) return res.status(404).send('No existe');
    const f = { ...(c.ficha || {}), portada: url(String(req.body.portada || '').trim()) || null, titulo: String(req.body.titulo || '').trim().slice(0, 60) || null };
    await q('update casos set ficha=$2 where id=$1', [c.id, JSON.stringify(f)]);
    res.redirect(`/caso/${c.id}?paso=ficha#reservar`);
  }));
  // Sol la revisó: queda lista para mandar
  app.post('/caso/:id/ficha/lista', wrap(async (req, res) => {
    const c = await one('select * from casos where id=$1', [req.params.id]); if (!c) return res.status(404).send('No existe');
    const lista = req.body.deshacer ? null : { por: req.session.quien, cuando: new Date().toISOString() };
    await q('update casos set ficha=$2 where id=$1', [c.id, JSON.stringify({ ...(c.ficha || {}), lista })]);
    await log(c.id, req.session.quien, lista ? 'Revisó la ficha de viaje: lista para mandar cuando termine de pagar.' : 'Volvió a abrir la ficha de viaje para editarla.');
    if (req.body.pasar && c.fase === 'venta' && c.etapa === 'reservando') return res.redirect(307, `/caso/${c.id}/reservado`);
    res.redirect(`/caso/${c.id}?paso=ficha#reservar`);
  }));
  // ok al itinerario: queda revisado y se arma la ficha en Canva (si está conectado)
  app.post('/caso/:id/ficha/revisado', wrap(async (req, res) => {
    const c = await one('select * from casos where id=$1', [req.params.id]); if (!c) return res.status(404).send('No existe');
    await q('update casos set ficha=$2 where id=$1', [c.id, JSON.stringify({ ...(c.ficha || {}), revisado: { por: req.session.quien, cuando: new Date().toISOString() }, error: null })]);
    await log(c.id, req.session.quien, 'Revisó el itinerario: está todo ok.');
    const cv = require('./canva');
    if (await cv.conectado()) {
      try { await cv.importar(c.id); await log(c.id, req.session.quien, 'Se armó la ficha de viaje en Canva.'); }
      catch (e) { const f = (await one('select ficha from casos where id=$1', [c.id])).ficha || {}; await q('update casos set ficha=$2 where id=$1', [c.id, JSON.stringify({ ...f, error: e.message })]); }
    }
    res.redirect(`/caso/${c.id}?paso=ficha#reservar`);
  }));
  // se le manda al cliente (por el chat del CRM o "ya se la mandé" si fue por afuera)
  app.post('/caso/:id/ficha/enviar', wrap(async (req, res) => {
    const c = await one('select * from casos where id=$1', [req.params.id]); if (!c) return res.status(404).send('No existe');
    let por = 'afuera del CRM';
    if (req.body.enviar) { try { por = await require('./canales').enviar(c.id, String(req.body.texto || '').trim()); } catch (e) { await log(c.id, 'CRM', 'No se pudo mandar la ficha de viaje: ' + e.message); return res.redirect('/caso/' + c.id); } }
    await q('update casos set ficha=$2 where id=$1', [c.id, JSON.stringify({ ...(c.ficha || {}), enviada: { por: req.session.quien, canal: por, cuando: new Date().toISOString() } })]);
    await log(c.id, req.session.quien, `Se le mandó la documentación de viaje (${por}).`);
    res.redirect('/caso/' + c.id);
  }));
  // equipaje de una reserva de Amadeus
  app.post('/pnr/:id/equipaje', wrap(async (req, res) => {
    const x = await one('select * from pnrs where id=$1', [req.params.id]); if (!x) return res.status(404).send('No existe');
    const e = Object.fromEntries(['personal', 'cabina', 'despachado'].map(k => [k, String(req.body[k] || '').trim().slice(0, 80)]));
    await q('update pnrs set data=$2 where id=$1', [x.id, JSON.stringify({ ...(x.data || {}), equipaje: e })]);
    res.redirect(`/caso/${x.caso_id}?paso=ficha#reservar`);
  }));
}

module.exports = { datos, faltantes, html, token, publica, rutas, trayectos, ap, AR, dm, corto, largo, rango, noches, tit, url };
