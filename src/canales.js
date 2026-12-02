// Contestarle al cliente por el canal por el que escribió (Instagram o WhatsApp).
// Las dos plataformas dejan mandar desde el CRM solo dentro de las 24 h de su último mensaje.
const { one } = require('./db');

const NOMBRES = { instagram: 'Instagram', whatsapp: 'WhatsApp' };

// Instagram deja que una persona (no un mensaje automático) responda hasta 7 días después, con la etiqueta HUMAN_AGENT
async function canalDe(casoId, { auto = false } = {}) {
  const m = await one(`select m.canal, m.creado, p.instagram_id, p.whatsapp from mensajes m join personas p on p.id=m.persona_id
    where m.caso_id=$1 and m.entrante and m.canal in ('instagram','whatsapp') order by m.creado desc limit 1`, [casoId]);
  if (!m) return null;
  const destino = m.canal === 'instagram' ? m.instagram_id : m.whatsapp;
  const conectado = m.canal === 'instagram' || !!process.env.YCLOUD_API_KEY || String(destino).startsWith('demo-');
  const edad = Date.now() - new Date(m.creado), ventana = edad < 24 * 3600e3;
  const agente = !auto && !ventana && m.canal === 'instagram' && edad < 7 * 24 * 3600e3 && process.env.IG_HUMAN_AGENT !== 'no';
  return { canal: m.canal, nombre: NOMBRES[m.canal], destino, ventana, agente, puede: !!destino && conectado && (ventana || agente) };
}

// lo que manda el bot queda marcado, así no se confunde con lo que escribe el equipo a mano
const marcarBot = mid => require('./db').q(`update mensajes set auto='bot' where mid=$1 and auto is null`, [mid]);
// marca: 'crm' para los mensajes que manda el CRM con un botón (la propuesta): no cuentan como charla a mano del equipo
// un texto con líneas "———" sale como varios mensajes, uno por parte (ej. los datos de la seña en 3)
async function enviar(casoId, texto, opts = {}) {
  const partes = String(texto || '').split(/\s*\n[ \t\r]*———[ \t\r]*\n\s*/).map(x => x.trim()).filter(Boolean);
  let r; for (const p of partes) r = await enviarUno(casoId, p, opts);
  return r;
}
async function enviarUno(casoId, texto, { auto = false, marca = null } = {}) {
  const k = await canalDe(casoId, { auto });
  if (!k || !k.puede) throw new Error(k && !k.ventana ? `pasaron más de ${k.canal === 'instagram' && !auto ? '7 días' : '24 h'} desde su último mensaje por ${k.nombre}` : 'no hay un chat abierto para contestarle');
  const cuando = new Date();
  if (k.canal === 'instagram') {
    const ig = require('./instagram');
    const mid = (await ig.enviar(k.destino, texto, { agente: k.agente })) || 'crm-' + Date.now();
    await ig.enCola(() => ig.registrar({ igsid: k.destino, mid, entrante: false, texto, cuando }));
    if (auto) await marcarBot(mid); else if (marca) await require('./db').q(`update mensajes set auto=$2 where mid=$1 and auto is null`, [mid, marca]);
  } else {
    const wa = require('./whatsapp');
    const mid = (await wa.enviar(k.destino, texto)) || 'crm-' + Date.now();
    await wa.enCola(() => wa.registrar({ tel: k.destino, mid, entrante: false, texto, cuando }));
    if (auto) await marcarBot(mid); else if (marca) await require('./db').q(`update mensajes set auto=$2 where mid=$1 and auto is null`, [mid, marca]);
  }
  return k.nombre;
}

module.exports = { canalDe, enviar, NOMBRES };
