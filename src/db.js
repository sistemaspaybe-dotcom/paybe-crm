const { Pool } = require('pg');
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
});
const { AsyncLocalStorage } = require('async_hooks');
// Quién está haciendo cada cosa (equipo, Instagram, WhatsApp, automático). Lo leen los triggers del registro.
const contexto = new AsyncLocalStorage();
const ESCRIBE = /^\s*(insert|update|delete|with)\b/i;
async function query(sql, p) {
  const c = contexto.getStore();
  if (!c || !ESCRIBE.test(sql)) return pool.query(sql, p);
  const cli = await pool.connect();
  try {
    await cli.query('begin');
    await cli.query(`select set_config('app.quien',$1,true), set_config('app.origen',$2,true), set_config('app.ruta',$3,true), set_config('app.req',$4,true)`,
      [c.quien || '', c.origen || '', c.ruta || '', c.req || '']);
    const r = await cli.query(sql, p);
    await cli.query('commit');
    return r;
  } catch (e) { await cli.query('rollback').catch(() => {}); throw e; } finally { cli.release(); }
}
const q = (sql, p) => query(sql, p).then(r => r.rows);
const one = (sql, p) => q(sql, p).then(r => r[0]);

const SCHEMA = `
create table if not exists personas (
  id serial primary key, nombre text not null, whatsapp text, mail text, origen text,
  notas text, creada timestamptz default now());
create table if not exists casos (
  id serial primary key, persona_id int references personas(id) on delete cascade,
  fase text not null default 'lead', etapa text not null default 'nuevo',
  destino text, servicio text, fechas text, cuantos text, presupuesto text,
  total numeric, resumen text, motivo_baja text, baja_desde text,
  sale date, vuelve date, creado timestamptz default now(), actualizado timestamptz default now());
create table if not exists cotizaciones (
  id serial primary key, caso_id int references casos(id) on delete set null,
  viaje text not null, mandada date default current_date, viaja text, cuantos text,
  precio_pp numeric, margen numeric, resultado text default 'sin respuesta', detalle text,
  creada timestamptz default now());
create table if not exists avisos (
  id serial primary key, caso_id int references casos(id) on delete cascade,
  para date not null, texto text not null, hecho boolean default false, creado timestamptz default now());
create table if not exists chats (
  id serial primary key, caso_id int references casos(id) on delete cascade,
  texto text not null, resumen text, creado timestamptz default now());
create table if not exists actividad (
  id serial primary key, caso_id int references casos(id) on delete cascade,
  quien text, texto text not null, creada timestamptz default now());
create table if not exists pagos (
  id serial primary key, caso_id int references casos(id) on delete cascade,
  que text not null, monto numeric, medio text, fecha date default current_date);
create table if not exists reservas (
  id serial primary key, caso_id int references casos(id) on delete cascade,
  servicio text not null, estado text default 'pendiente');
alter table personas add column if not exists instagram_id text;
alter table personas add column if not exists instagram_user text;
create unique index if not exists personas_instagram_id on personas(instagram_id);
create table if not exists mensajes (
  id serial primary key, persona_id int references personas(id) on delete cascade,
  caso_id int references casos(id) on delete set null, canal text not null default 'instagram',
  mid text unique, entrante boolean not null, texto text, creado timestamptz default now());
create index if not exists mensajes_caso on mensajes(caso_id, creado);
alter table mensajes add column if not exists auto text; -- 'saludo': respuesta automática a un "Hola" (no cuenta como que el equipo contestó)
create table if not exists ajustes (clave text primary key, valor text);
alter table casos add column if not exists borrador text;
alter table casos add column if not exists borrador_tipo text;
alter table casos add column if not exists borrador_en timestamptz;
alter table casos add column if not exists tipo_destinos text;
alter table casos add column if not exists salida text;
alter table casos add column if not exists confirma text;
alter table casos add column if not exists senales text;
alter table casos add column if not exists preguntas_en timestamptz;
alter table casos add column if not exists recordatorio_en timestamptz;
alter table casos add column if not exists cotizando_por text;
alter table casos add column if not exists cotizando_desde timestamptz;
alter table casos add column if not exists viene_de int;
create table if not exists destinos (
  id serial primary key, caso_id int references casos(id) on delete cascade, nombre text not null,
  fechas text, dias int, detalle text, presupuesto text, presupuesto_usd numeric, preferencia text,
  semaforo text, motivo text, estado text not null default 'pendiente', creado timestamptz default now());
create index if not exists destinos_caso on destinos(caso_id);
alter table cotizaciones add column if not exists destino_id int references destinos(id) on delete set null;
alter table cotizaciones add column if not exists version int default 1;
alter table cotizaciones add column if not exists estado text;
alter table cotizaciones add column if not exists items jsonb default '[]';
alter table cotizaciones add column if not exists costo_pp numeric;
alter table cotizaciones add column if not exists sena_pct numeric default 20;
alter table cotizaciones add column if not exists valida_hasta date;
alter table cotizaciones add column if not exists no_incluye text;
alter table cotizaciones add column if not exists token text;
alter table cotizaciones add column if not exists mandada_por text;
alter table cotizaciones add column if not exists aviso_vence_en timestamptz;
alter table personas add column if not exists nacimiento date;
alter table personas add column if not exists documento text;
alter table reservas add column if not exists proveedor text;
alter table reservas add column if not exists link text;
alter table reservas add column if not exists codigo text;
alter table reservas add column if not exists reservada_en timestamptz;
alter table casos add column if not exists sugerencia text;
alter table casos add column if not exists sugerencia_por text;
create table if not exists caso_pasajeros (caso_id int, persona_id int, creado timestamptz default now(), primary key (caso_id, persona_id));
create table if not exists documentos (id serial primary key, persona_id int, caso_id int, tipo text, nombre text, mime text, datos bytea, vence date, creado timestamptz default now());
create table if not exists comprobantes (id serial primary key, caso_id int, pago_id int, nombre text, tipo text, datos bytea, creado timestamptz default now());
alter table cotizaciones add column if not exists base_id int;
alter table cotizaciones add column if not exists inicio timestamptz;
alter table cotizaciones add column if not exists enviada_en timestamptz;
alter table cotizaciones add column if not exists quien text;
create unique index if not exists cotizaciones_token on cotizaciones(token);
update cotizaciones set estado='mandada' where estado is null;
alter table cotizaciones alter column estado set default 'borrador';
create table if not exists conversaciones (
  id serial primary key, persona_id int references personas(id) on delete cascade, canal text not null,
  cerrada text, cerrada_en timestamptz, cerrada_por text, ultimo_en timestamptz default now(), creada timestamptz default now(),
  unique (persona_id, canal));
insert into conversaciones(persona_id, canal, ultimo_en) select persona_id, canal, max(creado) from mensajes where persona_id is not null group by 1,2 on conflict do nothing;
alter table casos add column if not exists ocasion text;
alter table casos add column if not exists categoria text;
alter table casos add column if not exists atendio text;
alter table casos add column if not exists datos_sena_en timestamptz;
create table if not exists vuelos (id serial primary key, caso_id int references casos(id) on delete cascade, tramo text default 'ida', aerolinea text, numero text, localizador text, sale timestamptz, horas int default 48, apellidos text, token text unique, aviso_en timestamptz, hecho_en timestamptz, hecho_por text, creado timestamptz default now());
alter table documentos add column if not exists vuelo_id int;
alter table casos add column if not exists nps int;
alter table casos add column if not exists nps_comentario text;
alter table casos add column if not exists nps_en timestamptz;
alter table casos add column if not exists encuesta_token text;
alter table casos add column if not exists visa text;
alter table casos add column if not exists responsable text;
alter table casos add column if not exists baja_etapa text;
alter table casos add column if not exists resumen_en timestamptz; -- cuándo se le mandó el resumen para confirmar
alter table casos add column if not exists resumen_ok timestamptz; -- cuándo confirmó el resumen
alter table casos add column if not exists resumenes int;
alter table casos add column if not exists prop_paso text; -- respuesta a la propuesta: cual | confirma_si | confirma_ajustes | motivo
alter table casos add column if not exists prop_cot int; -- la cotización de la que se está hablando
alter table casos add column if not exists prop_ajustes text; -- los ajustes que pidió, en una lista
alter table casos add column if not exists prop_vueltas int;
alter table cotizaciones add column if not exists pax int;
alter table pagos add column if not exists tipo_cambio numeric; -- pesos por dólar, cuando se paga en otra moneda que la del viaje
alter table pagos add column if not exists nota text;
alter table casos add column if not exists etapa_antes text;
alter table vuelos add column if not exists checkin_en timestamptz;
alter table vuelos add column if not exists checkin_por text;
update casos set etapa='checkin', etapa_antes='previaje' where etapa='checkin_ida';
update casos set etapa='checkin', etapa_antes='viaja' where etapa='checkin_vuelta';
alter table reservas add column if not exists tipo text;
alter table reservas add column if not exists dia int;
alter table reservas add column if not exists hasta int;
alter table reservas add column if not exists f1 text;
alter table reservas add column if not exists f2 text;
alter table reservas add column if not exists hora text;
alter table reservas add column if not exists hora2 text;
alter table reservas add column if not exists reservada_por text;
alter table reservas add column if not exists costo numeric;
alter table reservas add column if not exists pnr_id int;
alter table reservas add column if not exists nota text;
alter table reservas add column if not exists nombre text;
alter table reservas add column if not exists info jsonb;
alter table casos add column if not exists ficha jsonb;
alter table casos add column if not exists ficha_token text;
create table if not exists catalogo (id serial primary key, tipo text, nombre text, ciudad text, categoria text, proveedor text, link text, costo numeric, moneda text, unidad text, costo_unidad numeric, nota text, veces int default 1, ultimo_caso int, actualizado timestamptz default now(), creado timestamptz default now());
alter table catalogo add column if not exists info jsonb;
create unique index if not exists catalogo_clave on catalogo (lower(tipo), lower(nombre), lower(coalesce(ciudad,'')));
create table if not exists pnrs (id serial primary key, caso_id int references casos(id) on delete cascade, texto text, data jsonb, localizador text, costo numeric, moneda text, quien text, creado timestamptz default now());
update reservas set tipo=coalesce(tipo, split_part(servicio,' · ',1)), dia=(regexp_match(servicio,'d[ií]as? ([0-9]+)'))[1]::int, hasta=(regexp_match(servicio,'d[ií]as [0-9]+ a ([0-9]+)'))[1]::int where dia is null and servicio ~ 'd[ií]as? [0-9]';
alter table casos add column if not exists prueba boolean; -- lead de prueba: no cuenta en los dashboards y se borra con 'Borrar las pruebas' en Ajustes
alter table cotizaciones add column if not exists itin jsonb; -- cotización por itinerario: tramos, aéreo por clase y terrestre por estrellas (ver src/itin.js)
alter table casos add column if not exists presu_preguntado boolean; -- el bot ya le preguntó el presupuesto aproximado (se pregunta una vez; si no sabe, se sigue igual)
alter table personas add column if not exists dni text;
alter table personas add column if not exists dni_vence date;
alter table personas add column if not exists pasaporte text;
alter table personas add column if not exists pasaporte_vence date;
alter table personas add column if not exists visa_numero text;
alter table personas add column if not exists visa_emision date;
alter table personas add column if not exists visa_vence date;
alter table personas add column if not exists cuit text;
alter table personas add column if not exists extra text;
alter table personas add column if not exists familia_de int; -- la cabeza de familia (otra persona): la familia queda armada para cotizar
create table if not exists grupos (id serial primary key, nombre text not null, notas text, creado timestamptz default now());
alter table casos add column if not exists grupo_id int; -- salida grupal: cada chat/consulta es un pax del grupo, con sus pagos -- para cuántas personas se cotizó (los ítems por grupo se dividen por esto)
alter table casos add column if not exists sin_bot boolean; -- venta cargada a mano: el bot no le manda nada solo
alter table destinos add column if not exists dias_max int; -- flexibles: de dias a dias_max (ej. 8 a 10 días); desde/hasta = entre qué fechas puede viajar
alter table cotizaciones add column if not exists sale date; -- fechas del viaje cotizado (si eran flexibles, las elige Paybe al cotizar)
alter table cotizaciones add column if not exists vuelve date;
alter table documentos add column if not exists legible boolean; -- la IA dice si se lee bien
alter table casos add column if not exists docs_pedidos_en timestamptz;
alter table casos add column if not exists docs_ok_en timestamptz;
alter table casos add column if not exists prop_accion text; -- lo mismo que prop_ajustes, pero como tarea para el equipo
alter table cotizaciones add column if not exists cambio text; -- qué cambio pidió el cliente para esta versión (corto)
alter table casos add column if not exists prop_destino text; -- si los ajustes cambian el destino (ej. solo Tailandia), el nombre nuevo
alter table destinos add column if not exists baja_motivo text; -- por qué no le interesó este destino (queda registrado)
update mensajes set auto='crm' where auto is null and not entrante and texto like '%propuesta%/c/%'; -- la propuesta que manda el CRM no es charla a mano
alter table destinos add column if not exists visa_necesita boolean; -- ¿pide visa? (lo chequea la IA, se puede cambiar)
alter table destinos add column if not exists visa_tiene text; -- tiene | tramitamos
alter table destinos add column if not exists visa_nota text;
alter table mensajes add column if not exists documento_id int; -- archivo que vino en el mensaje (guardado en documentos) -- en qué etapa estaba cuando se cayó -- quién del equipo lleva la consulta -- no_necesita | tiene | tramitamos
alter table casos add column if not exists visa_pide boolean; -- la IA ve que el destino pide visa
alter table casos add column if not exists sena_seguimiento_en timestamptz;
alter table cotizaciones add column if not exists moneda text default 'USD';
alter table cotizaciones alter column sena_pct set default 50;
alter table pagos add column if not exists moneda text default 'USD';
alter table pagos add column if not exists comprobante boolean default true;
alter table personas add column if not exists personal boolean default false;
alter table conversaciones add column if not exists motivo text;
alter table casos add column if not exists repreguntas int default 0;
alter table destinos add column if not exists ciudades jsonb;
alter table destinos add column if not exists desde date;
alter table destinos add column if not exists hasta date;
alter table destinos add column if not exists salida text;
alter table destinos add column if not exists fechas_tipo text;
alter table destinos add column if not exists mes text;
alter table casos add column if not exists adultos int;
alter table casos add column if not exists menores int;
-- un aviso pendiente no se repite: si ya hay uno igual para la misma consulta, no se crea otro
delete from avisos a using avisos b where not a.hecho and not b.hecho and a.caso_id=b.caso_id and a.texto=b.texto and a.id>b.id;
create or replace function aviso_sin_repetir() returns trigger as $f$ begin
  if exists (select 1 from avisos where caso_id=new.caso_id and texto=new.texto and not hecho) then return null; end if;
  return new; end $f$ language plpgsql;
drop trigger if exists aviso_sin_repetir on avisos;
create trigger aviso_sin_repetir before insert on avisos for each row execute function aviso_sin_repetir();
`;
// ---- Registro (auditoría): todo cambio en cualquier tabla queda guardado, con quién, desde dónde y qué cambió ----
const REGISTRO = `
create table if not exists log_cambios (
  id bigserial primary key, en timestamptz not null default now(), quien text, origen text, ruta text, req text,
  tabla text not null, op text not null, fila_id text, caso_id int, persona_id int,
  antes jsonb, despues jsonb, cambios jsonb);
create index if not exists log_cambios_en on log_cambios(en desc);
create index if not exists log_cambios_caso on log_cambios(caso_id, en desc);
create index if not exists log_cambios_persona on log_cambios(persona_id, en desc);
create index if not exists log_cambios_tabla on log_cambios(tabla, fila_id);
create table if not exists log_acciones (
  id bigserial primary key, en timestamptz not null default now(), req text, quien text, origen text,
  metodo text, ruta text, datos jsonb, estado int, ms int, ip text, navegador text);
create index if not exists log_acciones_en on log_acciones(en desc);
create index if not exists log_acciones_quien on log_acciones(quien, en desc);
create or replace function registrar_cambio() returns trigger as $f$
declare a jsonb; d jsonb; ch jsonb; fila jsonb;
  vquien text := nullif(current_setting('app.quien', true), '');
  vorigen text := coalesce(nullif(current_setting('app.origen', true), ''), 'sistema');
begin
  if tg_op <> 'INSERT' then a := to_jsonb(old) - 'datos'; end if;
  if tg_op <> 'DELETE' then d := to_jsonb(new) - 'datos'; end if;
  if tg_op = 'UPDATE' then
    select jsonb_object_agg(k, jsonb_build_object('antes', a->k, 'despues', d->k)) into ch
      from jsonb_object_keys(d) as k where (a->k) is distinct from (d->k) and k <> 'actualizado';
    if ch is null then return null; end if; -- no cambió nada de verdad
  end if;
  -- la sincronización de Instagram/WhatsApp guarda marcas de tiempo en ajustes cada pocos minutos: eso no es una acción
  if tg_table_name = 'ajustes' and vquien is null and vorigen = 'sistema' then return null; end if;
  fila := coalesce(d, a);
  insert into log_cambios(quien, origen, ruta, req, tabla, op, fila_id, caso_id, persona_id, antes, despues, cambios)
  values (vquien, vorigen, nullif(current_setting('app.ruta', true), ''), nullif(current_setting('app.req', true), ''),
    tg_table_name, lower(tg_op),
    coalesce(fila->>'id', fila->>'clave', concat_ws('-', fila->>'caso_id', fila->>'persona_id')),
    case when tg_table_name = 'casos' then (fila->>'id')::int else (fila->>'caso_id')::int end,
    case when tg_table_name = 'personas' then (fila->>'id')::int else (fila->>'persona_id')::int end,
    case when tg_op = 'UPDATE' then null else a end, case when tg_op = 'UPDATE' then null else d end, ch);
  return null;
exception when others then
  raise warning 'registro: %', sqlerrm; return null; -- el registro nunca frena el trabajo del equipo
end $f$ language plpgsql;
create or replace function registro_inmutable() returns trigger as $f$ begin
  raise exception 'El registro no se puede modificar ni borrar'; end $f$ language plpgsql;
drop trigger if exists registro_inmutable on log_cambios;
create trigger registro_inmutable before update or delete on log_cambios for each row execute function registro_inmutable();
drop trigger if exists registro_inmutable on log_acciones;
create trigger registro_inmutable before update or delete on log_acciones for each row execute function registro_inmutable();
do $d$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = current_schema() and tablename not in ('log_cambios', 'log_acciones') loop
    execute format('drop trigger if exists zz_registro on %I', t);
    execute format('create trigger zz_registro after insert or update or delete on %I for each row execute function registrar_cambio()', t);
  end loop; end $d$;
`;
// cambios de etapas de una sola vez (17/11): Mandada pasa a Esperando respuesta; el viejo Preguntando (ya contestaron) es Aguardando datos
async function migrar() {
  const hecho = await one("select 1 from ajustes where clave='migracion_etapas_v4'");
  if (hecho) return;
  await q("update casos set etapa='esperando' where fase='lead' and etapa='mandada'");
  await q("update casos set etapa='aguardando' where fase='lead' and etapa='preguntando'");
  await q("update casos set etapa='reservando' where fase='venta' and etapa='sena'");
  await q("update casos set baja_desde='lead' where fase='baja' and baja_desde is null");
  await q(`insert into destinos(caso_id,nombre,fechas,presupuesto,estado) select id, destino, fechas, presupuesto, case when fase='lead' then 'pendiente' else 'eligio' end from casos c where destino is not null and destino<>'' and not exists (select 1 from destinos d where d.caso_id=c.id)`);
  await q("insert into ajustes(clave,valor) values('migracion_etapas_v4', now()::text)");
}
async function limpiezas() {
  // el total de la venta es el del viaje (precio por persona × los que viajan), no el por persona
  if (!await one("select 1 from ajustes where clave='total_viaje_0212'")) try {
    await q(`update casos c set total = round(k.precio_pp * greatest(coalesce(c.adultos,0) + coalesce(c.menores,0), 1))
      from cotizaciones k where k.caso_id=c.id and k.estado='aceptada' and c.fase in ('oportunidad','venta') and c.total = k.precio_pp`);
    await q("insert into ajustes(clave,valor) values('total_viaje_0212','1')");
  } catch (e) { console.error('total viaje:', e.message); }
  if (!await one("select 1 from ajustes where clave='vuelos_tronador_0212'")) try {
    if (await one(`select 1 from casos where id=72 and fase in ('oportunidad','venta')`)) await require('./viaje').vuelosDeCotizacion(72);
    await q("insert into ajustes(clave,valor) values('vuelos_tronador_0212','1')");
  } catch (e) { console.error('vuelos Tronador:', e.message); }
  // prueba de Sofi (2/12): Tronador vuelve a Falta la seña para probar mandar el comprobante por el chat
  if (!await one("select 1 from ajustes where clave='tronador_falta_sena_0212'")) try {
    const c = await one(`select c.* from casos c join personas p on p.id=c.persona_id where c.id=72 and p.nombre='Tronador' and c.fase='baja'`);
    if (c) {
      await q(`update casos set fase='oportunidad', etapa='falta_sena', baja_desde=null, baja_etapa=null, motivo_baja=null, datos_sena_en=now(), borrador=null, borrador_tipo=null, actualizado=now() where id=72`);
      await q(`update cotizaciones set valida_hasta=current_date + 3 where caso_id=72 and estado='aceptada'`);
      await q(`update destinos set estado='eligio' where caso_id=72 and nombre='Tailandia'`);
      await q(`insert into actividad(caso_id,quien,texto) values(72,'CRM','Prueba: vuelve a Falta la seña (tarifa válida 3 días más) para probar el comprobante por el chat.')`);
    }
    await q("insert into ajustes(clave,valor) values('tronador_falta_sena_0212','1')");
  } catch (e) { console.error('Tronador falta seña:', e.message); }
  // prueba de Sofi (2/12): simular que a Tronador se le venció la tarifa sin pagar la seña
  if (!await one("select 1 from ajustes where clave='simular_vencida_tronador_0212'")) try {
    await q(`update cotizaciones set valida_hasta=current_date - 1 where caso_id=72 and estado='aceptada'`);
    await q("insert into ajustes(clave,valor) values('simular_vencida_tronador_0212','1')");
  } catch (e) { console.error('simulación Tronador:', e.message); }
  // Tronador: que el próximo "sí" reciba el repaso completo (el corto salió antes del cambio)
  if (!await one("select 1 from ajustes where clave='repaso_tronador_0212'")) try {
    await q(`update casos set prop_paso=null, prop_cot=null where id=72 and fase='lead' and prop_paso='confirma_si'`);
    await q("insert into ajustes(clave,valor) values('repaso_tronador_0212','1')");
  } catch (e) { console.error('repaso Tronador:', e.message); }
  // Tronador v2 de Tailandia: el cambio que pidió es sacar la asistencia (el de Filipinas era el de la v1)
  if (!await one("select 1 from ajustes where clave='v2_tronador_0212'")) try {
    await q(`update cotizaciones set cambio='Sacar la asistencia al viajero' where caso_id=72 and destino_id=31 and version=2`);
    await q(`update cotizaciones set cambio='Recotizar solo Tailandia: sacar Filipinas' where caso_id=72 and destino_id=31 and version=1`);
    await q("insert into ajustes(clave,valor) values('v2_tronador_0212','1')");
  } catch (e) { console.error('v2 Tronador:', e.message); }
  if (!await one("select 1 from ajustes where clave='accion_tronador_0212'")) try {
    await q(`update cotizaciones set cambio='Recotizar solo Tailandia: sacar Filipinas' where caso_id=72 and cambio='Solo Tailandia, sin Filipinas'`);
    await q("insert into ajustes(clave,valor) values('accion_tronador_0212','1')");
  } catch (e) { console.error('accion Tronador:', e.message); }
  if (!await one("select 1 from ajustes where clave='cambio_tronador_0212'")) try {
    await q(`update cotizaciones set cambio='Recotizar solo Tailandia: sacar Filipinas' where caso_id=72 and estado='borrador' and cambio is null and viaje='Tailandia'`);
    await q("insert into ajustes(clave,valor) values('cambio_tronador_0212','1')");
  } catch (e) { console.error('cambio Tronador:', e.message); }
  // 2/12, una sola vez: Tronador (prueba de Sofi) pasó a "solo Tailandia" y se había renombrado el destino.
  // Se deja "Tailandia + Filipinas" como estaba (con su v1) y Tailandia va como destino nuevo para cotizar.
  if (!await one("select 1 from ajustes where clave='tronador_tailandia_0212'")) try {
    await q(`update destinos set baja_motivo=motivo where estado='descartado' and baja_motivo is null and motivo='Eligió seguir con otra opción'`);
    const d = await one(`select d.* from destinos d join casos c on c.id=d.caso_id join personas p on p.id=c.persona_id where d.id=28 and c.id=72 and p.nombre='Tronador' and d.nombre='Tailandia'`);
    if (d) {
      const v2 = await one(`select * from cotizaciones where destino_id=28 and version=2 and estado='borrador'`);
      const nd = await one(`insert into destinos(caso_id,nombre,ciudades,desde,hasta,salida,fechas,dias,fechas_tipo,mes,detalle,presupuesto_usd,presupuesto,preferencia,visa_necesita,visa_tiene,semaforo,estado)
        select caso_id,'Tailandia',$1::jsonb,desde,hasta,salida,fechas,dias,fechas_tipo,mes,detalle,presupuesto_usd,presupuesto,preferencia,visa_necesita,visa_tiene,semaforo,'semaforo' from destinos where id=28 returning id`, [JSON.stringify((d.ciudades || []).filter(x => /tailandia/i.test(x.nombre)))]);
      await q(`update destinos set nombre='Tailandia + Filipinas', ciudades=$1, estado='descartado', baja_motivo='Cambió a Tailandia' where id=28`, [JSON.stringify([{ nombre: 'Tailandia', dias: null }, { nombre: 'Filipinas', dias: null }])]);
      await q(`update cotizaciones set estado='no_eligio' where destino_id=28 and estado='mandada'`);
      if (v2) await q(`update cotizaciones set destino_id=$1, version=1, viaje='Tailandia' where id=$2`, [nd.id, v2.id]);
      await q(`update casos set etapa='para_cotizar', destino='Tailandia', cotizando_por=null, cotizando_desde=null where id=72`);
      await q(`insert into actividad(caso_id,quien,texto) values(72,'CRM',$1)`, ['Cambió a Tailandia: va como destino nuevo para cotizar (arranca con los ítems de Tailandia + Filipinas v1). Tailandia + Filipinas queda guardado como "No le interesa", con su cotización.']);
      await q(`update avisos set texto='Cotizar Tailandia (antes Tailandia + Filipinas): solo Tailandia, sin Filipinas' where caso_id=72 and not hecho and texto like 'Recotizar Tailandia%'`);
    }
    await q("insert into ajustes(clave,valor) values('tronador_tailandia_0212','1')");
  } catch (e) { console.error('arreglo Tronador:', e.message); } // un arreglo de una vez nunca puede tirar abajo el CRM
  if (!await one("select 1 from ajustes where clave='visa_por_destino_0112'")) { // la visa pasó de la consulta a cada destino
    await q(`update destinos d set visa_tiene=c.visa, visa_necesita=true from casos c where c.id=d.caso_id and c.visa in ('tiene','tramitamos') and d.visa_tiene is null`);
    await q("insert into ajustes(clave,valor) values('visa_por_destino_0112','1')");
  }
  // 27/11, una sola vez: borrar las pruebas que pidió Sofi (demo 🧪 y sus chats de prueba en Instagram y WhatsApp).
  // Solo si el caso es de una persona con ese nombre, para no tocar nada más.
  if (!await one("select 1 from ajustes where clave='limpieza_pruebas_2711'")) {
    await q(`delete from cotizaciones where caso_id in (select c.id from casos c join personas p on p.id=c.persona_id where p.origen='Demo')`);
    await q(`delete from personas where origen='Demo'`);
    const ps = await q(`select distinct p.id from casos c join personas p on p.id=c.persona_id where c.id in (1,20,22,34) and p.nombre in ('Sofia','Sopia') and c.fase='lead'`);
    for (const { id } of ps) {
      await q(`delete from cotizaciones where caso_id in (select id from casos where persona_id=$1)`, [id]);
      await q('delete from mensajes where persona_id=$1', [id]);
      await q('delete from personas where id=$1', [id]);
    }
    await q("insert into ajustes(clave,valor) values('limpieza_pruebas_2711', $1)", [String(ps.length)]);
  }
}
// dirección pública del CRM para links y webhooks. Mientras el dominio propio no tenga el certificado, se usa el de Railway (PUBLIC_URL manda si está)
const baseURL = () => process.env.PUBLIC_URL ? process.env.PUBLIC_URL.replace(/\/$/, '')
  : /\.railway\.app$/.test(process.env.RAILWAY_PUBLIC_DOMAIN || '') ? 'https://' + process.env.RAILWAY_PUBLIC_DOMAIN
  : process.env.RAILWAY_ENVIRONMENT_NAME === 'production' ? 'https://paybe-crm-production.up.railway.app'
  : process.env.RAILWAY_PUBLIC_DOMAIN ? 'https://' + process.env.RAILWAY_PUBLIC_DOMAIN : null;
// los links que recibe el cliente (propuesta, tarjetas de embarque, encuesta) van con el dominio de Paybe (ya tiene certificado)
const linkURL = () => process.env.LINK_URL || (process.env.RAILWAY_ENVIRONMENT_NAME === 'production' ? 'https://crm.paybe.com.ar' : baseURL());
module.exports = { linkURL, baseURL, pool, q, one, contexto, init: () => pool.query(SCHEMA).then(() => pool.query(REGISTRO)).then(migrar).then(limpiezas) };
