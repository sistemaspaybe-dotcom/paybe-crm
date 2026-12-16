// Ficha de viaje en el Canva de Paybe: el CRM arma la ficha como presentación (PPTX, A4 vertical, con el mismo
// diseño de la ficha) y la importa en Canva como diseño editable, así las chicas la retocan y la mandan desde ahí.
// Conexión: una integración de Canva (Connect API) con la cuenta de Paybe. Variables en Railway:
// CANVA_CLIENT_ID y CANVA_CLIENT_SECRET. La URL de vuelta que hay que cargar en Canva es <dominio>/canva/callback.
const crypto = require('crypto');
const PptxGenJS = require('pptxgenjs');
const { q, one } = require('./db');
const F = require('./ficha');

const API = 'https://api.canva.com/rest/v1';
const SCOPES = 'design:content:write design:meta:read';
const C = { fondo: 'FFF6F4', caja: 'F9E8E6', coral: 'D8626B', azul: '376A89', marino: '1F3A4D', gris: '7A8794', linea: 'E7B8B9' };

// ——— tokens (una sola cuenta: la de Paybe) ———
const leer = async () => { const r = await one("select valor from ajustes where clave='canva'"); try { return r ? JSON.parse(r.valor) : null; } catch { return null; } };
const guardar = v => q("insert into ajustes(clave,valor) values('canva',$1) on conflict (clave) do update set valor=excluded.valor", [JSON.stringify(v)]);
const basic = () => 'Basic ' + Buffer.from(`${process.env.CANVA_CLIENT_ID}:${process.env.CANVA_CLIENT_SECRET}`).toString('base64');
const configurado = () => !!(process.env.CANVA_CLIENT_ID && process.env.CANVA_CLIENT_SECRET);
async function token() {
  const t = await leer(); if (!t?.refresh_token) return null;
  if (t.access_token && t.vence > Date.now() + 60e3) return t.access_token;
  const r = await fetch(API + '/oauth/token', { method: 'POST', headers: { Authorization: basic(), 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: t.refresh_token }) });
  const j = await r.json(); if (!r.ok) throw new Error('Canva: ' + (j.error_description || j.message || r.status));
  await guardar({ ...t, access_token: j.access_token, refresh_token: j.refresh_token, vence: Date.now() + (j.expires_in || 3600) * 1000 });
  return j.access_token;
}

// ——— la ficha como presentación A4 vertical ———
async function imagen(u) {
  if (!F.url(u)) return null;
  try { const r = await fetch(u, { signal: AbortSignal.timeout(8000) }); if (!r.ok) return null; const tipo = (r.headers.get('content-type') || 'image/jpeg').split(';')[0]; if (!/^image\//.test(tipo)) return null;
    return `data:${tipo};base64,${Buffer.from(await r.arrayBuffer()).toString('base64')}`; } catch { return null; }
}
async function pptx(d) {
  const { c, k, reservas, pnrs, tipo, pasajeros, f, sale, vuelve } = d;
  const p = new PptxGenJS(); p.defineLayout({ name: 'A4V', width: 8.27, height: 11.69 }); p.layout = 'A4V';
  const logo = 'data:image/png;base64,' + require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'logo.png')).toString('base64');
  const W = 8.27, M = 0.75, AN = W - 2 * M;
  const destino = f.titulo || k?.viaje || 'Tu viaje', ciudad = r => String(r.servicio || '').split(' · ')[1] || '';
  const hoteles = reservas.filter(r => tipo(r) === 'Hotel').sort((a, b) => (a.f1 || '') < (b.f1 || '') ? -1 : 1), autos = reservas.filter(r => tipo(r) === 'Auto'), otros = reservas.filter(r => !['Hotel', 'Aéreo', 'Auto'].includes(tipo(r)));
  const T = (s, txt, x, y, w, h, o = {}) => s.addText(String(txt ?? ''), { x, y, w, h, fontFace: o.serif ? 'Georgia' : 'Arial', fontSize: o.size || 12, bold: !!o.bold, color: o.color || C.marino, charSpacing: o.sp || 0, align: o.align || 'left', valign: o.valign || 'top', margin: 0, fit: 'shrink', ...o.extra });
  const lbl = (s, txt, x, y, w, color = C.azul, size = 8.5) => T(s, String(txt).toUpperCase(), x, y, w, 0.25, { size, bold: true, color, sp: 2.5 });
  const caja = (s, x, y, w, h) => s.addShape(p.ShapeType.rect, { x, y, w, h, fill: { color: C.caja }, line: { color: C.caja } });
  let n = 1;
  const pag = sec => { const s = p.addSlide(); n++; s.background = { color: C.fondo }; s.addImage({ data: logo, x: M, y: 0.55, w: 1.75, h: 0.55 });
    T(s, `DOCUMENTACIÓN DE VIAJE  /  ${sec.toUpperCase()}`, W - M - 4.2, 0.72, 4.2, 0.3, { size: 8.5, bold: true, color: C.coral, sp: 2.5, align: 'right' });
    s.addShape(p.ShapeType.line, { x: M, y: 1.35, w: AN, h: 0, line: { color: C.linea, width: 0.75 } });
    s.addShape(p.ShapeType.line, { x: M, y: 10.85, w: AN, h: 0, line: { color: 'EAD7D4', width: 0.5 } });
    T(s, 'PAYBE TURISMO', M, 11.0, 1.4, 0.25, { size: 7.5, bold: true, sp: 2 }); T(s, 'WhatsApp +54 9 11 53272067', M + 1.5, 11.0, 2, 0.25, { size: 7.5 });
    T(s, 'Email sol@paybe.com.ar', M + 3.55, 11.0, 1.7, 0.25, { size: 7.5 }); T(s, 'Instagram @paybe.turismo', M + 5.3, 11.0, 1.6, 0.25, { size: 7.5 }); T(s, String(n).padStart(2, '0'), W - M - 0.4, 11.0, 0.4, 0.25, { size: 7.5, bold: true, align: 'right' });
    return s; };

  // portada
  const s0 = p.addSlide(); s0.background = { color: C.fondo };
  s0.addImage({ data: logo, x: M, y: 0.7, w: 2.6, h: 0.82 }); s0.addShape(p.ShapeType.line, { x: M, y: 1.85, w: AN, h: 0, line: { color: C.linea, width: 0.75 } });
  const portada = await imagen(f.portada) || (await Promise.all(hoteles.map(r => imagen(r.info?.foto)))).find(Boolean);
  if (portada) s0.addImage({ data: portada, x: M, y: 2.15, w: AN, h: 4.7, sizing: { type: 'cover', w: AN, h: 4.7 } }); else { s0.addShape(p.ShapeType.rect, { x: M, y: 2.15, w: AN, h: 4.7, fill: { color: 'D9E4EA' }, line: { color: 'D9E4EA' } }); T(s0, 'Foto de portada', M, 4.3, AN, 0.4, { color: C.gris, align: 'center' }); }
  lbl(s0, 'Documentación de viaje', M, 7.3, AN, C.azul, 13); T(s0, destino.toUpperCase(), M, 7.75, AN, 1.1, { serif: true, bold: true, size: 44 });
  s0.addShape(p.ShapeType.line, { x: M, y: 9.1, w: AN, h: 0, line: { color: 'F0DCD9', width: 0.5 } });
  lbl(s0, 'Pasajeros', M, 9.35, 3); T(s0, pasajeros.join('\n'), M, 9.7, 3.3, 1.7, { size: 14 });
  lbl(s0, 'Fechas de viaje', M + 3.5, 9.35, 3); T(s0, sale && vuelve ? `${F.corto(sale)} al ${F.corto(vuelve)}` : 'A confirmar', M + 3.5, 9.7, 3, 0.4, { size: 14 });

  // itinerario y servicios
  const s1 = pag('Resumen'); T(s1, 'Itinerario', M, 1.75, AN, 0.7, { serif: true, bold: true, size: 32 });
  hoteles.forEach((r, i) => { const y = 2.75 + i * 0.6; T(s1, String(i + 1).padStart(2, '0'), M, y, 0.5, 0.35, { bold: true, color: C.coral }); T(s1, ciudad(r).toUpperCase(), M + 0.55, y, 3, 0.35, { bold: true, size: 14 });
    T(s1, F.rango(r.f1, r.f2), M + 3.7, y, 1.8, 0.35); T(s1, `[${F.noches(r.f1, r.f2)} noches]`, W - M - 1.4, y, 1.4, 0.35, { align: 'right' });
    s1.addShape(p.ShapeType.line, { x: M, y: y + 0.45, w: AN, h: 0, line: { color: 'F0DCD9', width: 0.5 } }); });
  const gs = F.trayectos(pnrs), y0 = 3 + Math.max(1, hoteles.length) * 0.6;
  lbl(s1, 'Servicios del viaje', M, y0, AN, C.coral, 10.5);
  const exc = otros.filter(r => tipo(r) === 'Excursión').map(r => r.nombre).filter(Boolean), tras = [...autos.map(r => `Auto: ${r.nombre || 'alquiler'}`), ...otros.filter(r => ['Traslado', 'Tren', 'Ferry', 'Bus'].includes(tipo(r))).map(r => r.nombre)].filter(Boolean);
  [['Vuelos', gs.length ? gs.map(g => g.titulo).join(' · ') : 'No contratados'], ['Alojamiento', hoteles.length ? `${hoteles.length} alojamientos · ${F.noches(hoteles[0].f1, hoteles[hoteles.length - 1].f2)} noches` : 'No contratado'], ['Traslados / auto', tras.join(' · ') || 'No contratado'], ['Experiencias', exc.join(' · ') || 'No contratado']]
    .forEach(([t, v], i) => { const x = M + (i % 2) * (AN / 2 + 0.1), y = y0 + 0.45 + Math.floor(i / 2) * 1.2, w = AN / 2 - 0.1; caja(s1, x, y, w, 1.05); lbl(s1, t, x + 0.25, y + 0.2, w - 0.5); T(s1, v, x + 0.25, y + 0.5, w - 0.5, 0.5, { size: 11 }); });

  // vuelos
  for (const g of gs) {
    const s = pag('Vuelos'), x = g.tramos[0].pnr, e = x.data?.equipaje || {}; T(s, g.titulo, M, 1.75, AN, 0.7, { serif: true, bold: true, size: 30 });
    let y = 2.7;
    for (const [i, t] of g.tramos.entries()) {
      if (t.escala != null) { lbl(s, `Escala · Aeropuerto de ${F.ap(t.desde)[0]} · ${String(Math.floor(t.escala / 60)).padStart(2, '0')}:${String(t.escala % 60).padStart(2, '0')}hs de conexión`, M, y, AN, C.coral, 9.5); y += 0.45; }
      caja(s, M, y, AN, 2.15); lbl(s, `Tramo ${String(i + 1).padStart(2, '0')}  ·  ${require('./reservas').AER[t.aerolinea] || t.aerolinea}  ·  ${t.vuelo}`, M + 0.3, y + 0.25, AN - 0.6, C.azul, 10);
      T(s, F.ap(t.desde)[0].toUpperCase(), M + 0.3, y + 0.65, 3, 0.55, { bold: true, size: 24 }); T(s, '→', M + AN / 2 - 0.2, y + 0.7, 0.4, 0.45, { size: 18, color: C.coral, align: 'center' }); T(s, F.ap(t.hasta)[0].toUpperCase(), M + AN - 3.3, y + 0.65, 3, 0.55, { bold: true, size: 24, align: 'right' });
      T(s, F.ap(t.desde)[1], M + 0.3, y + 1.22, 3, 0.3, { size: 10 }); T(s, F.ap(t.hasta)[1], M + AN - 3.3, y + 1.22, 3, 0.3, { size: 10, align: 'right' });
      T(s, `Salida  ${F.dm(t.fecha)}, ${t.sale || ''}hs`, M + 0.3, y + 1.65, 3, 0.3, { bold: true, size: 11.5 }); T(s, `Llegada  ${F.dm(t.llega_fecha || t.fecha)}, ${t.llega || ''}hs`, M + AN - 3.3, y + 1.65, 3, 0.3, { bold: true, size: 11.5, align: 'right' });
      y += 2.35;
    }
    const ps = (x.data?.pasajeros || []).map(z => F.tit(`${z.nombre} ${z.apellido}`));
    lbl(s, 'Código de reserva', M, y + 0.15, 3); T(s, x.localizador || '—', M, y + 0.45, 3, 0.4, { bold: true, size: 15 });
    lbl(s, 'Pasajeros', M + AN / 2, y + 0.15, 3); T(s, (ps.length ? ps : pasajeros).join('\n'), M + AN / 2, y + 0.45, AN / 2, 1.3, { size: 12 });
    const ye = Math.min(y + 1.9, 9.2); lbl(s, 'Equipaje', M, ye, AN, C.coral, 10.5); caja(s, M, ye + 0.4, AN, 1);
    [['Artículo personal', e.personal], ['Equipaje de cabina', e.cabina], ['Equipaje despachado', e.despachado]].forEach(([t, v], i) => { const xx = M + 0.3 + i * (AN - 0.6) / 3; lbl(s, t, xx, ye + 0.58, (AN - 0.6) / 3 - 0.1, C.azul, 7.5); T(s, v || 'A confirmar', xx, ye + 0.9, (AN - 0.6) / 3 - 0.1, 0.35, { bold: true, size: 11.5 }); });
  }

  // auto
  for (const r of autos) {
    const i = r.info || {}, s = pag('Alquiler de auto'); T(s, 'Auto de alquiler', M, 1.75, AN, 0.7, { serif: true, bold: true, size: 30 });
    caja(s, M, 2.75, AN, 1.1); lbl(s, 'Empresa de alquiler', M + 0.3, 2.95, 3); T(s, r.nombre || '—', M + 0.3, 3.3, 3, 0.4, { bold: true, size: 16 }); lbl(s, 'Código de reserva', M + AN / 2, 2.95, 3); T(s, r.codigo || '—', M + AN / 2, 3.3, 3, 0.4, { bold: true, size: 16 });
    [['Retiro', `${F.dm(r.f1)}${r.hora ? ' · ' + r.hora + 'hs' : ''}`, i.retiro_lugar], ['Devolución', `${F.dm(i.devolucion_fecha || r.f2)}${i.devolucion_hora ? ' · ' + i.devolucion_hora + 'hs' : ''}`, i.devolucion_lugar || i.retiro_lugar]].forEach(([t, v, l], j) => { const x = M + j * (AN / 2 + 0.1), w = AN / 2 - 0.1; caja(s, x, 4.1, w, 1.5); lbl(s, t, x + 0.3, 4.3, w - 0.6); T(s, v, x + 0.3, 4.65, w - 0.6, 0.45, { bold: true, size: 20 }); T(s, l || '', x + 0.3, 5.15, w - 0.6, 0.3, { size: 10 }); });
    lbl(s, 'Categoría del vehículo', M, 5.95, 3); T(s, i.categoria || 'A confirmar', M, 6.25, 3.4, 0.6, { size: 13 }); lbl(s, 'Conductor principal', M + AN / 2, 5.95, 3); T(s, i.conductor || pasajeros[0] || '', M + AN / 2, 6.25, 3.4, 0.4, { size: 13 });
    if (i.condiciones || r.nota) { lbl(s, 'Condiciones de la reserva', M, 7.1, AN, C.coral, 10.5); T(s, i.condiciones || r.nota, M, 7.45, AN, 3, { size: 11 }); }
  }

  // hoteles
  for (const r of hoteles) {
    const i = r.info || {}, s = pag('Alojamiento'); lbl(s, `Alojamiento ${ciudad(r)}`, M, 1.7, AN, C.azul, 10.5); T(s, (r.nombre || 'Hotel').toUpperCase(), M, 2.0, AN, 0.65, { serif: true, bold: true, size: 26 });
    T(s, i.direccion || 'Dirección a confirmar', M, 2.75, AN, 0.35, { size: 12, color: i.direccion ? C.marino : C.gris });
    if (i.direccion) T(s, 'Abrir dirección en Google Maps ↗', M, 3.15, 3.5, 0.3, { size: 11, bold: true, color: C.azul, extra: { hyperlink: { url: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(i.direccion + ' ' + (r.nombre || ''))}` }, underline: { style: 'sng' } } });
    [['Check-in', F.largo(r.f1), `Desde las ${i.checkin || '15'}hs`], ['Check-out', F.largo(r.f2), `Hasta las ${i.checkout || '11'}hs`]].forEach(([t, v, h], j) => { const x = M + j * (AN / 2 + 0.1), w = AN / 2 - 0.1; caja(s, x, 3.65, w, 1.35); lbl(s, t, x + 0.3, 3.85, w - 0.6); T(s, v, x + 0.3, 4.15, w - 0.6, 0.45, { bold: true, size: 19 }); T(s, h, x + 0.3, 4.65, w - 0.6, 0.25, { size: 10, color: C.gris }); });
    lbl(s, 'Tipo de habitación', M, 5.2, 3); T(s, i.habitacion || 'A confirmar', M, 5.5, 3.4, 0.35, { size: 13 }); lbl(s, 'Régimen alimenticio', M + AN / 2, 5.2, 3); T(s, i.regimen || 'A confirmar', M + AN / 2, 5.5, 3.4, 0.35, { size: 13 });
    const foto = await imagen(i.foto); if (foto) s.addImage({ data: foto, x: M, y: 6.05, w: AN, h: 3.05, sizing: { type: 'cover', w: AN, h: 3.05 } });
    const ye = foto ? 9.3 : 6.1;
    if (i.extras) { caja(s, M, ye, AN, 1.3); lbl(s, 'Características / extras', M + 0.3, ye + 0.15, AN - 0.6, C.coral, 9.5); T(s, i.extras, M + 0.3, ye + 0.45, AN - 0.6, 0.8, { size: 11.5 }); }
    if (r.codigo) T(s, `Código de reserva: ${r.codigo}`, M, ye + (i.extras ? 1.4 : 0), AN, 0.2, { size: 8.5, color: C.gris });
  }

  // traslados y experiencias
  if (otros.length) {
    const s = pag('Servicios'); T(s, 'Traslados y experiencias', M, 1.75, AN, 0.7, { serif: true, bold: true, size: 30 });
    otros.sort((a, b) => ((a.f1 || '9') + (a.hora || '')) < ((b.f1 || '9') + (b.hora || '')) ? -1 : 1).slice(0, 11).forEach((r, i) => { const y = 2.75 + i * 0.72;
      T(s, `${r.f1 ? F.dm(r.f1) : ''}${r.hora ? '\n' + r.hora + 'hs' : ''}`, M, y, 0.9, 0.55, { bold: true, size: 11 });
      T(s, `${r.nombre || String(r.servicio).split(' · ').slice(1).join(' · ')}${r.nota ? '\n' + r.nota : ''}`, M + 1.0, y, AN - 2.6, 0.6, { size: 11 });
      if (r.codigo) T(s, `CÓDIGO\n${r.codigo}`, W - M - 1.5, y, 1.5, 0.55, { size: 10, bold: true, align: 'right' });
      s.addShape(p.ShapeType.line, { x: M, y: y + 0.64, w: AN, h: 0, line: { color: 'F0DCD9', width: 0.5 } }); });
  }
  return p.write({ outputType: 'nodebuffer' });
}

// importa la ficha en Canva y devuelve el link para editarla
async function importar(casoId) {
  const d = await F.datos(casoId), buf = await pptx(d), tk = await token(); if (!tk) throw new Error('Canva no está conectado');
  const titulo = `Ficha de viaje · ${d.c.nombre}`.slice(0, 50);
  const r = await fetch(API + '/imports', { method: 'POST', headers: { Authorization: 'Bearer ' + tk, 'Content-Type': 'application/octet-stream', 'Import-Metadata': JSON.stringify({ title_base64: Buffer.from(titulo).toString('base64'), mime_type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }) }, body: buf });
  let j = await r.json(); if (!r.ok) throw new Error('Canva: ' + (j.message || r.status));
  for (let i = 0; i < 30 && j.job?.status === 'in_progress'; i++) { await new Promise(s => setTimeout(s, 1500)); j = await (await fetch(`${API}/imports/${j.job.id}`, { headers: { Authorization: 'Bearer ' + tk } })).json(); }
  if (j.job?.status !== 'success') throw new Error('Canva no pudo importar la ficha' + (j.job?.error?.message ? ': ' + j.job.error.message : ''));
  const ds = j.job.result.designs[0];
  await q(`update casos set ficha=coalesce(ficha,'{}'::jsonb) || $2::jsonb where id=$1`, [casoId, JSON.stringify({ canva: { id: ds.id, edit: ds.urls?.edit_url, view: ds.urls?.view_url, creado: new Date().toISOString() } })]);
  return ds.urls?.edit_url;
}

function rutas(app, { wrap, log }) {
  const redirect = req => `${req.protocol === 'http' && !/localhost|127\.0\.0\.1/.test(req.get('host')) ? 'https' : req.protocol}://${req.get('host')}/canva/callback`;
  app.get('/canva/conectar', wrap(async (req, res) => {
    if (!configurado()) return res.status(400).send('Falta cargar CANVA_CLIENT_ID y CANVA_CLIENT_SECRET en Railway.');
    const verifier = crypto.randomBytes(64).toString('base64url'), state = crypto.randomBytes(16).toString('hex');
    req.session.canva = { verifier, state, volver: req.query.volver || '/ajustes#canva' };
    res.redirect('https://www.canva.com/api/oauth/authorize?' + new URLSearchParams({ code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', scope: SCOPES, response_type: 'code', client_id: process.env.CANVA_CLIENT_ID, state, redirect_uri: redirect(req) }));
  }));
  app.get('/canva/callback', wrap(async (req, res) => {
    const s = req.session.canva || {}; if (!req.query.code || req.query.state !== s.state) return res.status(400).send('No se pudo conectar Canva (volvé a intentar desde Ajustes).');
    const r = await fetch(API + '/oauth/token', { method: 'POST', headers: { Authorization: basic(), 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: req.query.code, code_verifier: s.verifier, redirect_uri: redirect(req) }) });
    const j = await r.json(); if (!r.ok) return res.status(400).send('Canva no aceptó la conexión: ' + (j.error_description || j.message || r.status));
    let cuenta = null; try { const u = await (await fetch(API + '/users/me', { headers: { Authorization: 'Bearer ' + j.access_token } })).json(); cuenta = u.team_user?.user_id || null; } catch {}
    await guardar({ access_token: j.access_token, refresh_token: j.refresh_token, vence: Date.now() + (j.expires_in || 3600) * 1000, por: req.session.quien, cuando: new Date().toISOString(), cuenta });
    req.session.canva = null; res.redirect(s.volver || '/ajustes#canva');
  }));
  app.post('/canva/desconectar', wrap(async (req, res) => { await q("delete from ajustes where clave='canva'"); res.redirect('/ajustes#canva'); }));
  // botón "Abrir en Canva" de la ficha
  app.get('/caso/:id/canva', wrap(async (req, res) => {
    if (!(await leer())?.refresh_token) return res.redirect(`/canva/conectar?volver=${encodeURIComponent(`/caso/${req.params.id}/canva`)}`);
    try { const u = await importar(req.params.id); await log(req.params.id, req.session.quien, 'Armó la ficha de viaje en Canva.'); res.redirect(u); }
    catch (e) { res.status(500).send(`<p style="font:16px system-ui;padding:20px">No se pudo armar la ficha en Canva: ${String(e.message).replace(/</g, '&lt;')}<br><br><a href="/caso/${req.params.id}?paso=ficha#reservar">Volver</a></p>`); }
  }));
  app.get('/caso/:id/ficha.pptx', wrap(async (req, res) => { const d = await F.datos(req.params.id); res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.presentationml.presentation').set('Content-Disposition', 'attachment; filename="ficha-de-viaje.pptx"').send(await pptx(d)); }));
}

// tarjeta para Ajustes
async function ajustesHtml() {
  const t = await leer();
  return `<div class=card id=canva><h2>🎨 Canva</h2>${!configurado() ? '<p class=mut>Para armar la ficha de viaje en el Canva de Paybe falta crear la integración de Canva y cargar CANVA_CLIENT_ID y CANVA_CLIENT_SECRET en Railway.</p>'
    : t?.refresh_token ? `<p>✓ Conectado${t.por ? ` por ${t.por}` : ''}${t.cuando ? ` el ${new Date(t.cuando).toLocaleDateString('es-AR')}` : ''}. La ficha de viaje se arma en el Canva de Paybe con el botón "Abrir en Canva".</p><form method=post action=/canva/desconectar onsubmit="return confirm('¿Desconectar Canva?')"><button>Desconectar</button></form>`
    : '<p>Todavía no está conectado. Entrá con la cuenta de Canva de Paybe:</p><a class="btn p" href="/canva/conectar">Conectar Canva</a>'}</div>`;
}

module.exports = { rutas, pptx, importar, ajustesHtml, configurado, conectado: async () => !!(await leer())?.refresh_token };
