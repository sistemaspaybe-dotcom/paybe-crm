// ítems de una cotización: cálculo por persona o por grupo, y lo que se muestra de cada uno
// cada ítem va por persona (el aéreo, por defecto) o por el grupo/habitación (el resto): el precio por persona se calcula solo
const esAereo = t => /a[ée]reo|vuelo|pasaje/i.test(t || ''), esHotel = t => /hotel|aloja|posada|resort|caba[ñn]a|departamento|condominio/i.test(t || '');
const porDe = i => i.por || (i.costo != null && i.costo !== '' ? 'persona' : esAereo(i.item) ? 'persona' : 'grupo'); // las de antes eran todo por persona
const ppItem = (i, n) => { const c = Number(i.costo) || 0, p = c * (1 + (Number(i.margen) || 0) / 100), d = porDe(i) === 'grupo' ? Math.max(n || 1, 1) : 1; return { c: c / d, p: p / d }; };
const totales = (items, n = 1) => {
  let costo = 0, precio = 0;
  let opcionales = 0;
  for (const i of items) {
    const { c, p } = ppItem(i, n);
    if ((i.uso || 'incluido') === 'incluido') { costo += c; precio += p; } else if (i.uso === 'opcional') opcionales += p;
  }
  return { opcionales: Math.round(opcionales), costo: Math.round(costo), precio: Math.round(precio), margen: Math.round(precio - costo), pct: precio ? Math.round((precio - costo) / precio * 1000) / 10 : 0, total: Math.round(precio * n), costoTotal: Math.round(costo * n) };
};
const REGIMEN = { sin: 'Sin comidas', desayuno: 'Con desayuno', media: 'Media pensión', completa: 'Pensión completa', all: 'All inclusive' };
// lo que se muestra de un ítem (régimen del hotel, vuelo directo o con escala, equipaje)
const extrasItem = i => [i.regimen && REGIMEN[i.regimen], i.vuelo === 'directo' ? 'Vuelo directo' : i.vuelo === 'escala' ? 'Con escala corta' : '', i.carry || i.valija ? 'Incluye ' + [i.carry ? 'carry on' : '', i.valija ? 'valija en bodega' : ''].filter(Boolean).join(' y ') : (esAereo(i.item) && i.vuelo ? 'Sin equipaje en bodega' : '')].filter(Boolean).join(' · ');

module.exports = { esAereo, esHotel, porDe, ppItem, totales, REGIMEN, extrasItem };
