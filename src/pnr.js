// Lee una reserva de Amadeus pegada como texto (PNR): pasajeros, tramos, tickets y costo.
// No usa IA: el formato es fijo. Lo que no entiende lo deja como aviso para que Sol lo revise.
const MESES = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };
const z = n => String(n).padStart(2, '0');

// "08MAR" → AAAA-MM-DD, con el año del viaje (o el próximo 8/3 desde hoy)
function fecha(dm, ref) {
  const m = /^(\d{2})([A-Z]{3})(\d{2})?$/.exec(dm || ''); if (!m || !MESES[m[2]]) return null;
  if (m[3]) return `20${m[3]}-${z(MESES[m[2]])}-${m[1]}`;
  const base = ref ? new Date(ref + 'T12:00:00Z') : new Date(), y0 = base.getUTCFullYear();
  for (const y of [y0 - 1, y0, y0 + 1]) { const f = `${y}-${z(MESES[m[2]])}-${m[1]}`; if (Date.parse(f) >= base.getTime() - 200 * 864e5) return f; }
  return `${y0}-${z(MESES[m[2]])}-${m[1]}`;
}
const hora = h => /^\d{4}$/.test(h || '') ? `${h.slice(0, 2)}:${h.slice(2)}` : null;

function leer(texto, ref) {
  const t = String(texto || '').replace(/\r/g, '');
  const pasajeros = [];
  // 1.BASSANELLI/JUAN   2.BURONE RISSO/LUIS  (puede traer MR/MRS o (CHD))
  for (const m of t.matchAll(/(?:^|\s)(\d{1,2})\.(?:I\/)?([A-Z][A-Z' -]*?)\/([A-Z][A-Z' ]*?)(?=\s+\d{1,2}\.|\s*$|\s{2,}|\(|\n)/gm)) {
    const n = +m[1]; if (pasajeros.some(p => p.n === n)) continue;
    pasajeros.push({ n, apellido: m[2].trim(), nombre: m[3].replace(/\s+(MR|MRS|MS|MSTR|MISS)$/, '').trim() });
  }
  pasajeros.sort((a, b) => a.n - b.n);
  // 7  JA3826 S 08MAR 1 AEPREC HK6  0453 0955  08MAR  E  JA/X7LRUS
  const tramos = [];
  for (const m of t.matchAll(/^\s*(\d{1,2})\s+([A-Z0-9]{2})\s{0,3}(\d{1,4})\s+([A-Z])\s+(\d{2}[A-Z]{3})\s+\d\s+([A-Z]{3})([A-Z]{3})\s+([A-Z]{2})(\d+)\s+(\d{4})\s+(\d{4})(?:\+1)?(?:\s+(\d{2}[A-Z]{3}))?[^\n]*?(?:\b([A-Z0-9]{2})\/([A-Z0-9]{5,7}))?\s*$/gm)) {
    tramos.push({ seg: +m[1], aerolinea: m[2], vuelo: m[2] + m[3], clase: m[4], fecha: fecha(m[5], ref), desde: m[6], hasta: m[7], estado: m[8], plazas: +m[9], sale: hora(m[10]), llega: hora(m[11]), llega_fecha: m[12] ? fecha(m[12], ref) : null, localizador: m[14] || null });
  }
  // FA PAX 974-5033503686 /ETWJ/USD282.80/18NOV26/BUEG12559/55502193/S7/P1
  const tickets = [];
  for (const parte of t.split(/\bFA\s+PAX\b/).slice(1)) {
    const p = parte.replace(/\s+/g, ' ');
    const tk = /(\d{3}-\d{10})/.exec(p); if (!tk) continue;
    const mon = /\/ET\w*\/([A-Z]{3})([\d.]+)/.exec(p), em = /\/(\d{2}[A-Z]{3}\d{2})\//.exec(p), sp = /\/S([\d,\-]+)\/P(\d+)/.exec(p);
    const segs = sp ? sp[1].split(',').flatMap(x => { const [a, b] = x.split('-').map(Number); return b ? Array.from({ length: b - a + 1 }, (_, i) => a + i) : [a]; }) : [];
    tickets.push({ ticket: tk[1], moneda: mon ? mon[1] : null, monto: mon ? +mon[2] : null, emitido: em ? fecha(em[1]) : null, segs, pax: sp ? +sp[2] : null });
  }
  const localizador = (tramos.find(x => x.localizador) || {}).localizador || (/\b(?:RP|RLOC)[^\n]*?\b([A-Z0-9]{6})\b/.exec(t) || [])[1] || null;
  const moneda = (tickets.find(x => x.moneda) || {}).moneda || 'USD';
  const costo = Math.round(tickets.reduce((s, x) => s + (x.monto || 0), 0) * 100) / 100;
  // lo que no cierra
  const avisos = [];
  if (!tramos.length) avisos.push('No encontré vuelos en el texto. Pegá la reserva completa (con las líneas de los tramos).');
  if (!pasajeros.length) avisos.push('No encontré los nombres de los pasajeros.');
  for (const s of tramos) if (s.estado !== 'HK') avisos.push(`El vuelo ${s.vuelo} del ${s.fecha} está ${s.estado === 'HL' ? 'en lista de espera (HL)' : 'en estado ' + s.estado}, no confirmado (HK).`);
  for (const s of tramos) if (pasajeros.length && s.plazas && s.plazas !== pasajeros.length) avisos.push(`El vuelo ${s.vuelo} tiene ${s.plazas} lugares y hay ${pasajeros.length} pasajeros.`);
  if (tickets.length) {
    for (const s of tramos) for (const p of pasajeros) if (!tickets.some(x => x.pax === p.n && x.segs.includes(s.seg))) avisos.push(`Falta el ticket de ${p.apellido}/${p.nombre} para el vuelo ${s.vuelo} (o quedó cortado al pegar).`);
    const sueltos = tickets.filter(x => !x.pax); if (sueltos.length) avisos.push(`${sueltos.length === 1 ? 'El ticket ' + sueltos[0].ticket + ' está' : sueltos.length + ' tickets están'} cortado${sueltos.length > 1 ? 's' : ''}: no dice de qué pasajero ni de qué vuelo es. Se suma al costo igual.`);
  } else if (tramos.length) avisos.push('No hay tickets emitidos todavía (líneas FA PAX): no se puede calcular el costo.');
  return { localizador, pasajeros, tramos, tickets, moneda, costo, avisos };
}

module.exports = { leer };
