// salidas grupales (ej. China–Japón): un grupo junta varias consultas, cada una con su chat, sus pasajeros y sus pagos
const { q, one } = require('./db');
const { esc, fecha, dinero } = require('./views');
const { FASES } = require('./flow');
const PAX = require('./pax');

// lo que pagó cada consulta, en la moneda de su viaje (los pagos en otra moneda, con su tipo de cambio)
const cuentas = async ids => {
  if (!ids.length) return {};
  const ks = await q(`select distinct on (k.caso_id) k.caso_id, k.precio_pp, k.pax, c.adultos, c.menores, c.cuantos, k.moneda from cotizaciones k join casos c on c.id=k.caso_id where k.caso_id = any($1::int[]) and k.estado='aceptada' order by k.caso_id, k.id desc`, [ids]);
  const ps = await q('select caso_id, monto, moneda, tipo_cambio from pagos where caso_id = any($1::int[])', [ids]);
  const out = {};
  for (const id of ids) {
    const k = ks.find(x => x.caso_id === id), mon = k?.moneda || 'USD';
    const pagado = ps.filter(p => p.caso_id === id).reduce((a, p) => a + ((p.moneda || 'USD') === mon ? Number(p.monto) || 0 : p.tipo_cambio ? (mon === 'USD' ? p.monto / p.tipo_cambio : p.monto * p.tipo_cambio) : 0), 0);
    out[id] = { mon, total: k?.precio_pp ? Math.round(k.precio_pp * (k.pax || (Number(k.adultos) || 0) + (Number(k.menores) || 0) || String(k.cuantos || '').match(/\d+/g)?.reduce((a, x) => a + Number(x), 0) || 1)) : null, pagado: Math.round(pagado) };
  }
  return out;
};

module.exports = (app, { wrap, page, log }) => {
  app.get('/grupos', wrap(async (req, res) => {
    const gs = await q(`select g.*, (select count(*) from casos c where c.grupo_id=g.id) consultas, (select count(*) from caso_pasajeros cp join casos c on c.id=cp.caso_id where c.grupo_id=g.id) pax from grupos g order by g.creado desc`);
    page(req, res, 'Grupos', `<h1>Grupos</h1><p class=mut>Para las salidas grupales: cada persona escribe por su chat y paga lo suyo, y acá se ve todo el grupo junto.</p>
      <div class=card><table><tr><th>Grupo</th><th>Consultas</th><th>Pasajeros</th><th>Creado</th></tr>${gs.map(g => `<tr><td><a href="/grupo/${g.id}"><b>${esc(g.nombre)}</b></a></td><td>${g.consultas}</td><td>${g.pax}</td><td class=mut>${fecha(g.creado)}</td></tr>`).join('') || '<tr><td class=mut>Todavía no hay grupos.</td></tr>'}</table>
      <form method=post action=/grupos class=row style="margin-top:12px"><input name=nombre placeholder="Ej. Salida grupal China–Japón abril" required style="max-width:380px"><button class=p>+ Crear grupo</button></form></div>`, '/grupos');
  }));
  app.post('/grupos', wrap(async (req, res) => {
    const nombre = String(req.body.nombre || '').trim(); if (!nombre) return res.redirect('/grupos');
    const g = await one('insert into grupos(nombre) values($1) returning id', [nombre.slice(0, 200)]);
    res.redirect('/grupo/' + g.id);
  }));
  app.get('/grupo/:id', wrap(async (req, res) => {
    const g = await one('select * from grupos where id=$1', [req.params.id]); if (!g) return res.status(404).send('No existe');
    const cs = await q(`select c.*, p.nombre from casos c join personas p on p.id=c.persona_id where c.grupo_id=$1 order by p.nombre`, [g.id]);
    const pax = await q(`select p.*, cp.caso_id from caso_pasajeros cp join personas p on p.id=cp.persona_id join casos c on c.id=cp.caso_id where c.grupo_id=$1 order by p.nombre`, [g.id]);
    const cu = await cuentas(cs.map(c => c.id));
    const libres = await q(`select c.id, p.nombre, c.destino from casos c join personas p on p.id=c.persona_id where c.grupo_id is null and c.fase <> 'baja' order by c.actualizado desc nulls last limit 300`);
    const tots = {}; for (const x of Object.values(cu)) if (x.total) { const t = tots[x.mon] ||= { total: 0, pagado: 0 }; t.total += x.total; t.pagado += x.pagado; } // por moneda, sin mezclar
    page(req, res, g.nombre, `${PAX.ESTILO}<div class=mut><a href="/grupos">Grupos</a></div><h1>${esc(g.nombre)}</h1>
      <div class=card><div class=row style="justify-content:space-between"><h2 style="margin:0">Consultas del grupo (${cs.length}) · ${pax.length} pasajeros</h2>${Object.entries(tots).map(([m, t]) => `<b>Total ${dinero(t.total, m)} · pagaron ${dinero(t.pagado, m)} · falta ${dinero(Math.max(t.total - t.pagado, 0), m)}</b>`).join('<br>')}</div>
      <table style="margin-top:8px"><tr><th>Titular</th><th>Pasajeros</th><th>Etapa</th><th style="text-align:right">Total</th><th style="text-align:right">Pagó</th><th style="text-align:right">Falta</th><th></th></tr>
      ${cs.map(c => { const x = cu[c.id]; return `<tr><td><a href="/caso/${c.id}"><b>${esc(c.nombre)}</b></a></td><td>${pax.filter(p => p.caso_id === c.id).length || '—'}</td><td>${esc(FASES[c.fase]?.etapas[c.etapa] || c.etapa)}</td><td style="text-align:right">${x.total ? dinero(x.total, x.mon) : '—'}</td><td style="text-align:right">${dinero(x.pagado, x.mon)}</td><td style="text-align:right">${x.total ? (x.total - x.pagado > 0 ? `<b>${dinero(x.total - x.pagado, x.mon)}</b>` : '✓') : '—'}</td>
        <td><form method=post action=/grupo/${g.id}/quitar><input type=hidden name=caso value=${c.id}><button style="padding:4px 10px;font-size:12px">Sacar</button></form></td></tr>`; }).join('') || '<tr><td class=mut>Todavía no hay consultas: sumalas abajo.</td></tr>'}</table>
      <form method=post action=/grupo/${g.id}/sumar class=row style="margin-top:12px"><select name=caso style="max-width:420px" required><option value="">Sumar una consulta…</option>${libres.map(l => `<option value=${l.id}>${esc(l.nombre)}${l.destino ? ' · ' + esc(l.destino) : ''}</option>`).join('')}</select><button class=p>Sumar al grupo</button></form></div>
      <div class=card><h2>Pasajeros del grupo</h2><p class=mut style="font-size:13px;margin:4px 0 0">Clic en un dato para copiarlo.</p>${pax.map(p => `<div style="border:1px solid #F0E6E1;border-radius:10px;padding:8px 12px;margin-top:8px"><a href="/persona/${p.id}"><b>${esc(p.nombre)}</b></a><div class=pax-d>${PAX.campos(p)}</div></div>`).join('') || '<p class=mut>Los pasajeros de cada consulta aparecen acá.</p>'}</div>
      <div class=card><h2>Notas</h2><form method=post action=/grupo/${g.id}><input name=nombre value="${esc(g.nombre)}" style="margin-bottom:8px"><textarea name=notas rows=3 placeholder="Fechas, hoteles, lo que valga para todo el grupo">${esc(g.notas)}</textarea><p><button>Guardar</button></p></form></div>`, '/grupos');
  }));
  app.post('/grupo/:id', wrap(async (req, res) => { await q('update grupos set nombre=coalesce(nullif($1,\'\'),nombre), notas=$2 where id=$3', [String(req.body.nombre || '').trim(), req.body.notas || null, req.params.id]); res.redirect('/grupo/' + req.params.id); }));
  app.post('/grupo/:id/sumar', wrap(async (req, res) => {
    const g = await one('select * from grupos where id=$1', [req.params.id]); if (!g || !Number(req.body.caso)) return res.redirect('/grupos');
    await q('update casos set grupo_id=$1 where id=$2', [g.id, Number(req.body.caso)]);
    await log(Number(req.body.caso), req.session.quien, `Se sumó al grupo ${g.nombre}.`);
    res.redirect('/grupo/' + g.id);
  }));
  app.post('/grupo/:id/quitar', wrap(async (req, res) => { await q('update casos set grupo_id=null where id=$1 and grupo_id=$2', [Number(req.body.caso), req.params.id]); res.redirect('/grupo/' + req.params.id); }));
};
