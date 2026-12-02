// Fases y etapas del CRM. Las etapas avanzan solas con lo que hace el equipo o el cliente.
// Un lead termina Convertido (pasa a Oportunidad) o Perdido (baja con motivo).
const FASES = {
  lead: { nombre: 'Lead', etapas: { nuevo: 'Nuevo', preguntando: 'Preguntando', aguardando: 'Aguardando datos', confirmando: 'Confirmando', para_cotizar: 'Para cotizar', cotizando: 'Cotizando', esperando: 'Esperando respuesta', recotizar: 'Recotizar' } },
  oportunidad: { nombre: 'Oportunidad', etapas: { le_intereso: 'Le interesó', falta_sena: 'Falta la seña', sena_pagada: 'Seña pagada' } },
  venta: { nombre: 'Cliente', etapas: { pedir_docs: 'Pedir documentación', docs: 'Junta de documentos', reservando: 'Reservando', saldo: 'Saldo', previaje: 'Pre-viaje', checkin_ida: 'Check-in ida', viaja: 'Viajando', checkin_vuelta: 'Check-in vuelta', fin: 'Volvieron' } },
  baja: { nombre: 'Perdido', etapas: { baja: 'Perdido' } },
};
// acciones de un toque: clave -> { desde, a:[fase,etapa], label, log, pago?, aviso? }
const ACCIONES = {
  datos_sena: { desde: 'oportunidad.le_intereso', a: ['oportunidad', 'falta_sena'], label: 'Ya le mandé los datos de la seña', mensaje: true, log: 'Se mandaron los datos para la seña. Si vence la tarifa sin la seña, queda armado el mensaje de cierre.' },
  sena: { desde: 'oportunidad.falta_sena', a: ['oportunidad', 'sena_pagada'], label: 'Llegó la seña', log: 'Llegó la seña.', pago: 'Seña' },
  a_venta: { desde: 'oportunidad.sena_pagada', a: ['venta', 'pedir_docs'], label: 'Pasar a Clientes', log: 'Pasó a Clientes: hay que pedirles la documentación.' },
  docs_pedidos: { desde: 'venta.pedir_docs', a: ['venta', 'docs'], label: 'Ya se la pedí → Junta de documentos', log: 'Se le pidió la documentación de los pasajeros.', mensaje: true, aviso: [3, 'Revisar si llegaron los documentos de los pasajeros'] },
  docs_ok: { desde: 'venta.docs', a: ['venta', 'reservando'], label: 'Están todos los documentos → Reservando', log: 'Documentación completa. Pasa a Reservando.' },
  reservado: { desde: 'venta.reservando', a: ['venta', 'saldo'], label: 'Ya reservé todo → Saldo', log: 'Todo reservado. Pasa a Saldo.', aviso: [5, 'Recordar el saldo'] },
  saldo: { desde: 'venta.saldo', a: ['venta', 'previaje'], label: 'Llegó el saldo', log: 'Llegó el saldo. Pasa a Pre-viaje.', pago: 'Saldo' },
  salio: { desde: ['venta.previaje', 'venta.checkin_ida'], a: ['venta', 'viaja'], label: 'Salieron de viaje', log: 'Están viajando.' },
  volvio: { desde: ['venta.viaja', 'venta.checkin_vuelta'], a: ['venta', 'fin'], label: 'Volvieron', log: 'Volvieron. A los 3 días queda armada la encuesta.' },
};
// formas de pago (24/11). Transferencia y depósito piden el comprobante
const MEDIOS = ['Transferencia', 'Depósito', 'Efectivo en la agencia'];
const PIDE_COMPROBANTE = ['Transferencia', 'Depósito'];
const BAJAS = { lead: 'Perdido (no va)', oportunidad: 'Perdido (no va)', venta: null };
const MOTIVOS = ['Precio', 'Fechas', 'No contestó más', 'Lo compró en otro lado', 'Cambió de idea', 'Presupuesto bajo para el destino', 'Otro'];
// estados de cada destino adentro de la consulta
const ESTADOS_DESTINO = { pendiente: 'Faltan datos', semaforo: 'Para cotizar', cotizando: 'Cotizando', cotizado: 'Esperando respuesta', recotizar: 'Recotizar', eligio: 'Convertido ✓', no_eligio: 'No le interesa', descartado: 'No le interesa' };
// el camino de cada destino (como un caso adentro de la cuenta); "No le interesa" va aparte
const CAMINO_DESTINO = ['pendiente', 'semaforo', 'cotizando', 'cotizado', 'recotizar', 'eligio'];
const key = c => `${c.fase}.${c.etapa}`;
const accionesPara = c => Object.entries(ACCIONES).filter(([, a]) => [].concat(a.desde).includes(key(c))).map(([k, a]) => ({ k, ...a }));
module.exports = { CAMINO_DESTINO, FASES, ACCIONES, BAJAS, MOTIVOS, ESTADOS_DESTINO, MEDIOS, PIDE_COMPROBANTE, accionesPara };
