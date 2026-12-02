// Instagram: los mensajes directos de la cuenta de Paybe entran solos. Si es una consulta, se crea el lead;
// si no (reels, menciones, reacciones a historias), va a Filtrados.
// Dos caminos que se cubren entre sí: el aviso de Meta al instante (webhook)
// y una pasada cada 5 minutos que trae lo que el aviso no haya mandado.
const crypto = require('crypto');
const { q, one } = require('./db');
const ia = require('./ia');
const conv = require('./conversaciones');

// en staging nunca se habla con el Instagram real (aunque se copien las variables de prod)
const STAGING = process.env.STAGING === 'true';
const HOST = process.env.IG_API || 'https://graph.instagram.com';
const API = HOST + '/v26.0';
const SECRETOS = [process.env.IG_APP_SECRET, process.env.META_APP_SECRET].filter(Boolean);
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const ajuste = clave => one('select valor from ajustes where clave=$1', [clave]).then(r => r?.valor ?? null);
const guardar = (clave, valor) => q('insert into ajustes(clave,valor) values($1,$2) on conflict (clave) do update set valor=excluded.valor', [clave, valor]);
const anotarError = e => { console.error('Instagram:', e.message); return guardar('ig_error', `${new Date().toISOString()} ${e.message}`.slice(0, 500)).catch(() => {}); };

// ---- token: arranca con el de Railway y después se renueva solo (vence a los 60 días) ----
async function token() {
  const env = process.env.IG_ACCESS_TOKEN;
  if (!env) return null;
  if (await ajuste('ig_token_origen') === sha(env)) return (await ajuste('ig_token')) || env;
  await guardar('ig_token', env); await guardar('ig_token_origen', sha(env)); await guardar('ig_token_fecha', new Date().toISOString());
  return env;
}
async function renovar() {
  const t = await token(); if (!t) return;
  const dias = (Date.now() - new Date(await ajuste('ig_token_fecha') || 0)) / 864e5;
  if (dias < 7) return;
  const r = await fetch(`${HOST}/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(t)}`).then(r => r.json());
  if (!r.access_token) throw new Error('No se pudo renovar el token: ' + (r.error?.message || 'sin respuesta'));
  await guardar('ig_token', r.access_token); await guardar('ig_token_fecha', new Date().toISOString());
}

async function api(ruta, params = {}, method = 'GET') {
  const t = await token(); if (!t) throw new Error('Falta IG_ACCESS_TOKEN');
  const url = new URL(ruta.startsWith('http') ? ruta : API + ruta);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  if (!url.searchParams.has('access_token')) url.searchParams.set('access_token', t);
  const j = await fetch(url, { method }).then(r => r.json());
  if (j.error) throw new Error(j.error.message || 'Error de Instagram');
  return j;
}
let _yo;
async function yo() {
  if (_yo) return _yo;
  const m = await api('/me', { fields: 'id,user_id,username' });
  return _yo = { ids: new Set([m.id, m.user_id].filter(Boolean).map(String)), username: m.username };
}
const soyYo = (me, x) => !!x && (me.ids.has(String(x.id)) || (x.username && x.username === me.username));

// ---- guardar un mensaje y, si hace falta, crear la persona y el lead ----
let cola = Promise.resolve(); // de a uno, para no crear dos leads si llegan dos mensajes juntos
const enCola = f => (cola = cola.then(f).catch(anotarError));

async function registrar({ igsid, username, nombre, mid, entrante, texto, cuando }) {
  if (!igsid || !mid) return;
  if (await one('select 1 from mensajes where mid=$1', [mid])) return;
  let p = await one('select * from personas where instagram_id=$1 or (instagram_user is not null and instagram_user=$2) order by id limit 1', [String(igsid), username || null]);
  if (!p) {
    if (!entrante) return; // un mensaje nuestro a alguien que todavía no escribió no crea un lead
    if (!nombre) { const pf = await api('/' + igsid, { fields: 'name,username' }).catch(() => ({})); username = username || pf.username; nombre = pf.name; }
    p = await one(`insert into personas(nombre,origen,instagram_id,instagram_user) values($1,'Instagram',$2,$3)
      on conflict (instagram_id) do update set instagram_user=coalesce(excluded.instagram_user, personas.instagram_user) returning *`,
      [nombre || (username ? '@' + username : 'Instagram ' + String(igsid).slice(-4)), String(igsid), username || null]);
  } else if (username && !p.instagram_user) await q('update personas set instagram_user=$1 where id=$2', [username, p.id]);
  if (p.personal) return false; // cuenta marcada como personal: no se guarda nada
  // el mismo mensaje puede llegar por los dos caminos con distinto identificador
  if (await one(`select 1 from mensajes where persona_id=$1 and entrante=$2 and texto=$3 and abs(extract(epoch from creado - $4::timestamptz)) < 5`, [p.id, entrante, texto, cuando])) return;

  // si ya tiene una consulta abierta, el mensaje se suma ahí; si no, pasa por el filtro
  let c = await one(`select * from casos where persona_id=$1 and fase<>'baja' and not (fase='venta' and etapa='fin') order by creado desc limit 1`, [p.id]);
  const ultimo = c && await one('select entrante from mensajes where caso_id=$1 order by creado desc limit 1', [c.id]);
  const ins = await one('insert into mensajes(persona_id,caso_id,mid,entrante,texto,creado) values($1,$2,$3,$4,$5,$6) on conflict (mid) do nothing returning id', [p.id, c?.id || null, mid, entrante, texto, cuando]);
  if (ins) await conv.tocar(p.id, 'instagram', entrante, cuando);
  if (ins && !c && entrante) {
    if (conv.esRuido(texto)) { await conv.filtrarConversacion(p.id, 'instagram', 'Regla'); return true; }
    const id = await conv.crearLead(p.id, 'instagram', 'Instagram', 'Lead creado solo: escribió por Instagram.');
    c = await one('select * from casos where id=$1', [id]);
  }
  if (!ins || !c) return !!ins;
  await q('update casos set actualizado=now() where id=$1', [c.id]);
  const anotar = texto => q('insert into actividad(caso_id,quien,texto) values($1,$2,$3)', [c.id, 'Instagram', texto]);
  if (!entrante && c.borrador_tipo === 'saludo') { await conv.saludoMandado(c, ins.id); await anotar('Se mandó el saludo.'); }
  else if (!entrante && c.fase === 'lead' && ['nuevo', 'preguntando'].includes(c.etapa) && conv.preguntoAlgo(texto, c)) { // les mandaron las preguntas (desde el CRM o desde Instagram)
    await q(`update casos set etapa='aguardando', borrador=null, borrador_tipo=null, preguntas_en=coalesce(preguntas_en, now()) where id=$1`, [c.id]); await anotar('Le pidieron los datos por Instagram. Pasa a Aguardando datos.');
  } else if (!entrante && c.fase === 'lead' && c.etapa === 'aguardando' && ['recordatorio', 'repregunta'].includes(c.borrador_tipo)) {
    const rec = c.borrador_tipo === 'recordatorio';
    await q(`update casos set borrador=null, borrador_tipo=null${rec ? ', recordatorio_en=now()' : ''} where id=$1`, [c.id]); await anotar(rec ? 'Se mandó el recordatorio.' : 'Se le pidió lo que faltaba.');
  } else if (!entrante && ultimo?.entrante) await anotar('Le contestaron por Instagram.');
  if (entrante && c.fase === 'lead' && ['nuevo', 'preguntando', 'aguardando', 'confirmando', 'para_cotizar', 'esperando'].includes(c.etapa)) ia.programar(c.id);
  return true;
}

// ---- mandar un mensaje desde el CRM (sale desde la cuenta de Paybe) ----
async function enviar(igsid, texto, { agente = false } = {}) {
  if (String(igsid).startsWith('demo-')) return 'demo-out-' + Date.now(); // consultas de prueba: no sale nada a Instagram
  if (STAGING) throw new Error('Staging: no se manda nada a Instagram');
  const t = await token(); if (!t) throw new Error('Falta IG_ACCESS_TOKEN');
  // Instagram corta en 1000 caracteres: un mensaje largo sale en partes, cortando entre párrafos o renglones
  const partes = [];
  for (const linea of String(texto).split('\n')) {
    const ult = partes[partes.length - 1];
    if (ult !== undefined && (ult + '\n' + linea).length <= 990) partes[partes.length - 1] = ult + '\n' + linea;
    else for (let i = 0; i < Math.max(linea.length, 1); i += 990) partes.push(linea.slice(i, i + 990));
  }
  let primero = null;
  for (const parte of partes.map(p => p.trim()).filter(Boolean)) {
    const r = await fetch(API + '/me/messages', { method: 'POST', headers: { Authorization: 'Bearer ' + t, 'content-type': 'application/json' },
      body: JSON.stringify({ recipient: { id: String(igsid) }, message: { text: parte }, ...(agente ? { messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT' } : {}) }) }).then(r => r.json());
    if (r.error) throw new Error(agente ? 'Instagram no dejó responder después de 24 h (' + (r.error.message || 'falta el permiso Human Agent') + '). Mandalo desde la app.' : r.error.message || 'Instagram no dejó mandar el mensaje');
    primero = primero || r.message_id || r.mid || null;
  }
  return primero;
}

// ---- camino 1: aviso de Meta ----
const ADJUNTOS = { image: 'foto', video: 'video', audio: 'audio', file: 'archivo', share: 'publicación compartida', story_mention: 'mención en una historia', reel: 'reel', ig_reel: 'reel' };
function textoDe(m) {
  const adj = (m.attachments || []).map(a => `[${ADJUNTOS[a.type] || 'adjunto'}]`).join(' ');
  const t = [m.text, adj].filter(Boolean).join(' ') || '[mensaje sin texto]';
  return (m.reply_to?.story ? '(respondió a una historia) ' : '') + t;
}
function verificar(req, res) {
  const ok = process.env.IG_VERIFY_TOKEN && req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === process.env.IG_VERIFY_TOKEN;
  return ok ? res.type('text/plain').send(String(req.query['hub.challenge'] || '')) : res.sendStatus(403);
}
function firmaOk(req) {
  const firma = String(req.get('x-hub-signature-256') || '');
  if (!req.rawBody || !firma.startsWith('sha256=')) return false;
  return SECRETOS.some(s => {
    const esperada = Buffer.from('sha256=' + crypto.createHmac('sha256', s).update(req.rawBody).digest('hex'));
    const recibida = Buffer.from(firma);
    return esperada.length === recibida.length && crypto.timingSafeEqual(esperada, recibida);
  });
}
function recibir(req, res) {
  if (STAGING) return res.sendStatus(503);
  if (!SECRETOS.length) return res.status(503).send('Falta IG_APP_SECRET');
  if (!firmaOk(req)) return res.sendStatus(401);
  res.sendStatus(200); // Meta espera la respuesta enseguida; lo demás se procesa después
  for (const entrada of req.body?.entry || []) for (const ev of entrada.messaging || []) {
    const m = ev.message;
    if (!m || m.is_deleted || !m.mid || ev.sender?.id === ev.recipient?.id) continue;
    const eco = !!m.is_echo, ts = Number(ev.timestamp) || Date.now();
    enCola(async () => {
      await registrar({ igsid: eco ? ev.recipient?.id : ev.sender?.id, mid: m.mid, entrante: !eco, texto: textoDe(m), cuando: new Date(ts < 1e12 ? ts * 1000 : ts) });
      const a = !eco && (m.attachments || []).find(x => ['image', 'file'].includes(x.type) && x.payload?.url);
      if (a) require('./documentos').recibido({ mid: m.mid, mime: a.type === 'image' ? 'image/jpeg' : 'application/pdf',
        bajar: () => fetch(a.payload.url).then(async r => { if (!r.ok) return null; const t = r.headers.get('content-type'); const b = Buffer.from(await r.arrayBuffer()); b.mime = t; return b; }) });
    });
  }
  guardar('ig_ultimo_aviso', new Date().toISOString()).catch(() => {});
}

// ---- camino 2: pasada cada 5 minutos por las conversaciones recientes ----
const aFecha = s => new Date(String(s).replace(/([+-]\d\d)(\d\d)$/, '$1:$2'));
async function sincronizar() {
  if (STAGING) return { ok: false, motivo: 'En staging Instagram está apagado' };
  if (!await token()) return { ok: false, motivo: 'Falta IG_ACCESS_TOKEN' };
  const desde = new Date(await ajuste('ig_desde'));
  const ultima = await ajuste('ig_ultima_sync');
  const corte = ultima ? new Date(Math.max(desde, new Date(ultima) - 15 * 60e3)) : desde;
  const empezo = new Date(), me = await yo();
  let nuevos = 0, pagina = await api('/me/conversations', { platform: 'instagram', limit: '25', fields: 'id,updated_time,participants,messages.limit(20){id,created_time,from,message}' });
  for (let i = 0; i < 5 && pagina; i++) {
    let viejas = false;
    for (const conv of pagina.data || []) {
      if (aFecha(conv.updated_time) < corte) { viejas = true; continue; }
      const cliente = (conv.participants?.data || []).find(x => !soyYo(me, x));
      if (!cliente) continue;
      const msgs = (conv.messages?.data || []).filter(m => aFecha(m.created_time) >= desde).sort((a, b) => aFecha(a.created_time) - aFecha(b.created_time));
      for (const m of msgs) {
        if (await enCola(() => registrar({ igsid: cliente.id, username: cliente.username, mid: m.id, entrante: !soyYo(me, m.from), texto: m.message || '[mensaje sin texto]', cuando: aFecha(m.created_time) }))) nuevos++;
      }
    }
    pagina = !viejas && pagina.paging?.next ? await api(pagina.paging.next) : null;
  }
  await guardar('ig_ultima_sync', empezo.toISOString()); await guardar('ig_error', '');
  return { ok: true, nuevos };
}

async function iniciar() {
  if (STAGING) return console.log('Instagram: apagado en staging.');
  if (!process.env.IG_ACCESS_TOKEN) return console.log('Instagram: sin configurar (falta IG_ACCESS_TOKEN).');
  if (!await ajuste('ig_desde')) await guardar('ig_desde', new Date().toISOString()); // solo entra lo que llegue desde ahora
  const tarea = f => () => f().catch(anotarError);
  await tarea(renovar)();
  await tarea(() => api('/me/subscribed_apps', { subscribed_fields: 'messages' }, 'POST'))();
  await tarea(sincronizar)();
  setInterval(tarea(sincronizar), 5 * 60e3).unref();
  setInterval(tarea(renovar), 12 * 3600e3).unref();
  console.log('Instagram: conectado.');
}

async function estado() {
  const [desde, sync, aviso, error, fecha, n, ult] = await Promise.all([ajuste('ig_desde'), ajuste('ig_ultima_sync'), ajuste('ig_ultimo_aviso'), ajuste('ig_error'), ajuste('ig_token_fecha'),
    one('select count(*)::int n from mensajes').then(r => r.n), one('select max(creado) m from mensajes').then(r => r.m)]);
  const cuenta = process.env.IG_ACCESS_TOKEN ? await yo().then(m => m.username).catch(() => null) : null;
  return { ia: ia.hayIA(), token: !!process.env.IG_ACCESS_TOKEN, secreto: SECRETOS.length > 0, verify: !!process.env.IG_VERIFY_TOKEN, cuenta, desde, sync, aviso, error, tokenFecha: fecha, mensajes: n, ultimoMensaje: ult };
}

module.exports = { verificar, recibir, sincronizar, iniciar, estado, registrar, textoDe, enviar, enCola };
