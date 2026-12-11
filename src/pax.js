// datos de cada pasajero, para copiar y pegar al reservar (se completan solos con la foto del pasaporte)
const { esc, fechaDia } = require('./views');
const d = v => v ? fechaDia(v) : '';
const iso = v => v ? new Date(v).toISOString().slice(0, 10) : '';
// cada dato con un clic se copia
const copiar = (l, v) => v ? `<button type=button class=cp data-v="${esc(v)}" onclick="navigator.clipboard.writeText(this.dataset.v);this.classList.add('ok');setTimeout(()=>this.classList.remove('ok'),900)" title="Copiar"><span>${l}</span><b>${esc(v)}</b></button>` : '';
const ESTILO = `<style>.pax-d{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}.cp{all:unset;cursor:pointer;display:flex;flex-direction:column;padding:6px 10px;border:1px solid #E1E5EA;border-radius:8px;background:#FAFBFC;font-size:14px;min-width:90px}.cp span{font-size:11px;color:#5A6670}.cp:hover{border-color:#2B5C7A;background:#fff}.cp.ok{border-color:#1E6B45;background:#E8F5EE}.cp.ok span:after{content:' · copiado ✓';color:#1E6B45}</style>`;
const campos = p => [
  copiar('Nombre completo', p.nombre), copiar('Nacimiento', d(p.nacimiento)), copiar('DNI', p.dni), p.dni_vence ? copiar('Vence DNI', d(p.dni_vence)) : '',
  copiar('Pasaporte', p.pasaporte || (!p.dni && p.documento) || ''), copiar('Vence pasaporte', d(p.pasaporte_vence)),
  copiar('Visa n°', p.visa_numero), copiar('Visa emitida', d(p.visa_emision)), copiar('Visa vence', d(p.visa_vence)),
  copiar('CUIT', p.cuit), copiar('Extra', p.extra), copiar('Mail', p.mail), copiar('Teléfono', p.whatsapp)].join('');
// el formulario completo de la ficha de una persona
const formFicha = p => `<div><label>Nombre completo (como en el pasaporte)</label><input name=nombre value="${esc(p.nombre)}"></div><div><label>Fecha de nacimiento</label><input type=date name=nacimiento value="${iso(p.nacimiento)}"></div>
  <div><label>DNI</label><input name=dni value="${esc(p.dni)}"></div><div><label>Vence el DNI</label><input type=date name=dni_vence value="${iso(p.dni_vence)}"></div>
  <div><label>Pasaporte</label><input name=pasaporte value="${esc(p.pasaporte)}"></div><div><label>Vence el pasaporte</label><input type=date name=pasaporte_vence value="${iso(p.pasaporte_vence)}"></div>
  <div><label>Visa n°</label><input name=visa_numero value="${esc(p.visa_numero)}"></div><div><label>Visa emitida</label><input type=date name=visa_emision value="${iso(p.visa_emision)}"></div><div><label>Visa vence</label><input type=date name=visa_vence value="${iso(p.visa_vence)}"></div>
  <div><label>CUIT</label><input name=cuit value="${esc(p.cuit)}"></div><div><label>Extra</label><input name=extra value="${esc(p.extra)}" placeholder="Lo que haga falta (millas, dieta, etc.)"></div>`;
const leerFicha = b => { const t = v => String(v || '').trim() || null, f = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : null;
  return { nombre: t(b.nombre), nacimiento: f(b.nacimiento), dni: t(b.dni), dni_vence: f(b.dni_vence), pasaporte: t(b.pasaporte), pasaporte_vence: f(b.pasaporte_vence), visa_numero: t(b.visa_numero), visa_emision: f(b.visa_emision), visa_vence: f(b.visa_vence), cuit: t(b.cuit), extra: t(b.extra) }; };
module.exports = { copiar, campos, ESTILO, formFicha, leerFicha };
