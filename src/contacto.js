// WhatsApp y mail bien cargados: el número queda como +549… (Argentina) o +código de país, y el mail con formato válido
function normTel(v) {
  const crudo = String(v || '').trim();
  if (!crudo) return { ok: true, tel: null };
  let d = crudo.replace(/\D/g, '');
  const intl = crudo.startsWith('+') || d.startsWith('00');
  if (d.startsWith('00')) d = d.slice(2);
  if (intl && !d.startsWith('54')) return d.length >= 8 && d.length <= 15 ? { ok: true, tel: '+' + d } : { ok: false, error: 'El número con código de país tiene que tener entre 8 y 15 dígitos.' };
  if (d.startsWith('54')) d = d.slice(2);
  if (d.startsWith('9') && d.length === 11) d = d.slice(1);
  if (d.startsWith('0')) d = d.slice(1);
  // el 15 de los celulares va afuera (11 15 5555 5555 → 11 5555 5555)
  if (d.length === 12) for (const i of [2, 3, 4]) if (d.slice(i, i + 2) === '15') { d = d.slice(0, i) + d.slice(i + 2); break; }
  if (d.length !== 10) return { ok: false, error: 'El WhatsApp no parece válido: poné código de área y número, ej. 11 5555 5555 (o +código de país si es de afuera).' };
  return { ok: true, tel: '+549' + d };
}
const mailOk = v => !String(v || '').trim() || /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(String(v).trim());
// lo mismo en el navegador, para avisar antes de mandar el formulario
const JS = `<script>(()=>{const norm=${normTel.toString()};
document.querySelectorAll('input[name=whatsapp]').forEach(i=>{const chk=()=>{const r=norm(i.value);i.setCustomValidity(r.ok?'':r.error);let h=i.parentNode.querySelector('.telok');if(!h){h=document.createElement('div');h.className='telok';h.style.cssText='font-size:12px;margin-top:3px';i.after(h)}h.style.color=r.ok?'#1E6B45':'#B3261E';h.textContent=!i.value.trim()?'':r.ok?'Queda como '+r.tel+' ✓':r.error};i.addEventListener('input',chk);i.addEventListener('blur',()=>{chk();i.reportValidity()});chk()});
document.querySelectorAll('input[name=mail]').forEach(i=>{i.type='email';i.addEventListener('input',()=>i.setCustomValidity((${mailOk.toString().replace(/'/g, '"')})(i.value)?'':'Revisá el mail: tiene que ser tipo nombre@dominio.com'))})})()</script>`;
module.exports = { normTel, mailOk, JS };
