-- Esquema completo de Pa'l Antojo para PostgreSQL 16 (Docker / Dokploy)
-- Reemplaza auth.users, storage RLS y pg_net/pg_cron de Supabase por autenticación local y cola de avisos Web Push.

create schema if not exists auth_local;

create table if not exists auth_local.users (
  id uuid primary key default gen_random_uuid(),
  email text unique not null check (email = lower(trim(email))),
  encrypted_password text not null,
  email_confirmed_at timestamptz default now(),
  banned_until timestamptz,
  creado timestamptz not null default now(),
  actualizado timestamptz not null default now()
);

create table if not exists auth_local.refresh_tokens (
  token text primary key,
  user_id uuid not null references auth_local.users (id) on delete cascade,
  expira timestamptz not null,
  creado timestamptz not null default now()
);
create index if not exists refresh_tokens_user on auth_local.refresh_tokens (user_id);

-- Contexto de sesión establecido por el servidor Node en cada transacción
create or replace function public.app_uid() returns uuid
language sql stable set search_path = '' as $$
  select nullif(current_setting('app.uid', true), '')::uuid;
$$;

create or replace function public.app_email() returns text
language sql stable set search_path = '' as $$
  select lower(nullif(trim(current_setting('app.email', true)), ''));
$$;

-- Tablas del negocio
create table if not exists public.administradores (
  email text primary key,
  nombre text,
  clave_cambiada_en timestamptz
);

create table if not exists public.personal (
  email text primary key,
  nombre text,
  rol text not null default 'caja' check (rol in ('caja', 'cocina', 'encargado', 'admin', 'inventario')),
  activo boolean not null default true,
  clave_cambiada_en timestamptz
);

do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.personal'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%rol%'
  loop
    execute format('alter table public.personal drop constraint %I', c.conname);
  end loop;
  alter table public.personal add constraint personal_rol_check check (rol in ('caja', 'cocina', 'encargado', 'admin', 'inventario'));
end $$;

create table if not exists public.registros (
  id text primary key check (id ~ '^[A-Za-z0-9:_.-]{1,80}$'),
  datos jsonb not null check (jsonb_typeof(datos) = 'object' and length(datos::text) < 500000),
  actualizado timestamptz not null default clock_timestamp()
);
create index if not exists registros_actualizado on public.registros (actualizado);

create or replace function public.registros_tocar() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.actualizado := clock_timestamp();
  return new;
end $$;

drop trigger if exists registros_tocar on public.registros;
create trigger registros_tocar before insert or update on public.registros
  for each row execute function public.registros_tocar();

create table if not exists public.repartidores (
  email text primary key check (email = lower(email)),
  nombre text not null,
  telefono text,
  activo boolean not null default true,
  disponible boolean not null default false,
  lat double precision,
  lng double precision,
  precision_m real,
  gps_visto timestamptz,
  visto timestamptz,
  push jsonb,
  aprobado boolean not null default true,
  borrado boolean not null default false,
  solicitado timestamptz,
  turno_hasta timestamptz,
  turno_avisado timestamptz,
  creado timestamptz not null default now()
);

create table if not exists public.entregas (
  id text primary key check (id ~ '^[A-Za-z0-9:_.-]{1,80}$'),
  creado timestamptz not null default now(),
  cliente text,
  telefono text,
  direccion text,
  ubicacion text,
  dlat double precision,
  dlng double precision,
  resumen text,
  nota text,
  envio numeric(10,2) not null default 0,
  cobrar numeric(10,2) not null default 0,
  segundos int not null default 45 check (segundos between 15 and 300),
  estado text not null default 'buscando' check (estado in ('buscando', 'asignado', 'en_camino', 'entregado', 'sin_repartidor', 'cancelado')),
  repartidor text references public.repartidores (email) on update cascade,
  oferta_a text,
  oferta_hasta timestamptz,
  ofrecidos text[] not null default '{}',
  aceptado timestamptz,
  salio timestamptz,
  entregado timestamptz,
  cobrado numeric(10,2),
  liquidado timestamptz,
  pedido_por text,
  actualizado timestamptz not null default now()
);
create index if not exists entregas_estado on public.entregas (estado);
create index if not exists entregas_repartidor on public.entregas (repartidor, creado);

create table if not exists public.dlv_pago_movil (
  email text primary key,
  titular text not null,
  banco text not null,
  cedula text not null,
  telefono text not null
);

create table if not exists public.dlv_retiros (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  creado timestamptz not null default now(),
  pagado timestamptz,
  monto numeric not null check (monto > 0),
  entregas text[] not null,
  destino jsonb not null
);
create unique index if not exists dlv_retiro_pendiente on public.dlv_retiros (email) where pagado is null;

create table if not exists public.dlv_avisos_cola (
  id bigserial primary key,
  para text not null,
  titulo text not null,
  cuerpo text not null,
  etiqueta text not null,
  sub jsonb not null,
  creado timestamptz not null default now()
);

-- Roles y permisos
create or replace function public.correo_confirmado() returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1 from auth_local.users u
    where u.id = public.app_uid()
      and lower(u.email) = public.app_email()
      and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until < now())
  );
$$;

create or replace function public.mi_rol() returns text
language plpgsql stable set search_path = '' as $$
declare
  v_email text := public.app_email();
  v_rol text;
begin
  if public.app_uid() is null or v_email is null or not public.correo_confirmado() then
    return null;
  end if;
  if exists (select 1 from public.administradores a where lower(a.email) = v_email) then
    return 'admin';
  end if;
  select case when coalesce(p.rol, 'caja') = 'inventario' then 'cocina' else coalesce(p.rol, 'caja') end into v_rol
  from public.personal p
  where lower(p.email) = v_email and coalesce(p.activo, true) is true
  limit 1;
  return v_rol;
end $$;

create or replace function public.puede_entrar() returns boolean
language sql stable set search_path = '' as $$
  select public.mi_rol() is not null;
$$;

create or replace function public.es_admin() returns boolean
language sql stable set search_path = '' as $$
  select public.mi_rol() = 'admin';
$$;

create or replace function public.es_encargado_o_admin() returns boolean
language sql stable set search_path = '' as $$
  select public.mi_rol() in ('encargado', 'admin');
$$;

create or replace function public.es_repartidor() returns boolean
language sql stable set search_path = '' as $$
  select public.correo_confirmado() and exists (
    select 1 from public.repartidores r
    where lower(r.email) = public.app_email() and r.activo and r.aprobado and not r.borrado
  );
$$;

create or replace function public.dlv_puedo_entrar() returns boolean
language sql stable set search_path = '' as $$
  select public.correo_confirmado();
$$;

create or replace function public.proteger_correos_equipo() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.administradores a where lower(a.email) = lower(new.email))
     or exists (select 1 from public.personal p where lower(p.email) = lower(new.email)) then
    raise exception 'Ese correo es del equipo de la tienda. El dueño crea ese usuario desde Ajustes.' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists proteger_correos_equipo_rep on public.repartidores;
create trigger proteger_correos_equipo_rep before insert or update of email on public.repartidores
  for each row execute function public.proteger_correos_equipo();

-- Permisos granulares sobre public.registros
create or replace function public.rol_puede_ver_registro(p_rol text, p_id text) returns boolean
language sql immutable set search_path = '' as $$
  select case
    when p_rol = 'admin' then true
    when p_rol = 'encargado' then true
    when p_rol in ('cocina', 'inventario') then p_id = 'inv' or p_id like 'mov:%' or (p_id <> 'personal' and p_id not like 'per:%' and p_id not like 'gf:%' and p_id not like 'dia:%' and p_id not like 'deu:%')
    when p_rol = 'caja' then p_id <> 'personal' and p_id not like 'per:%' and p_id not like 'gf:%' and p_id <> 'inv' and p_id not like 'mov:%' and p_id not like 'dia:%'
    else false
  end;
$$;

create or replace function public.rol_puede_editar_registro(p_rol text, p_id text) returns boolean
language sql immutable set search_path = '' as $$
  select case
    when p_rol = 'admin' then true
    when p_rol = 'encargado' then true
    when p_rol in ('cocina', 'inventario') then p_id = 'inv' or p_id like 'mov:%'
    when p_rol = 'caja' then p_id <> 'personal' and p_id not like 'per:%' and p_id not like 'gf:%' and p_id <> 'inv' and p_id not like 'mov:%' and p_id not like 'dia:%'
    else false
  end;
$$;

create or replace function public.guardar_registros(filas jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  f jsonb; v public.registros; rid text; d jsonb;
  v_rol text := public.mi_rol();
  rechazados jsonb := '[]'::jsonb; invalidos jsonb := '[]'::jsonb;
begin
  if v_rol is null then raise exception 'sin permiso' using errcode = '42501'; end if;
  if jsonb_typeof(filas) <> 'array' or jsonb_array_length(filas) > 300 then raise exception 'lote invalido' using errcode = '22023'; end if;
  for f in select * from jsonb_array_elements(filas) loop
    rid := f->>'id'; d := f->'datos';
    if rid is null or rid !~ '^[A-Za-z0-9:_.-]{1,80}$' or jsonb_typeof(d) is distinct from 'object' or length(d::text) >= 500000 then
      invalidos := invalidos || to_jsonb(coalesce(rid, '?')); continue;
    end if;
    if not public.rol_puede_editar_registro(v_rol, rid) then
      invalidos := invalidos || to_jsonb(rid); continue;
    end if;
    insert into public.registros (id, datos) values (rid, d) on conflict (id) do nothing;
    if found then continue; end if;
    select * into v from public.registros where id = rid for update;
    if v.datos = d then continue; end if;
    if coalesce((d->>'rev')::numeric, 0) > coalesce((v.datos->>'rev')::numeric, 0) then
      update public.registros set datos = d where id = rid;
    else
      rechazados := rechazados || jsonb_build_object('id', v.id, 'datos', v.datos, 'actualizado', v.actualizado);
    end if;
  end loop;
  return jsonb_build_object('rechazados', rechazados, 'invalidos', invalidos);
end $$;

create or replace function public.personal_turnos() returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  d jsonb;
  lista jsonb;
begin
  if not public.es_encargado_o_admin() then raise exception 'sin permiso' using errcode = '42501'; end if;
  select datos into d from public.registros where id = 'personal' limit 1;
  if d is null or jsonb_typeof(d->'empleados') <> 'array' then
    return '[]'::jsonb;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', e->>'id',
    'n', coalesce(e->>'n', ''),
    'cargo', coalesce(e->>'cargo', ''),
    'turno', coalesce(e->>'turno', 'Día'),
    'activo', coalesce((e->>'activo')::boolean, true)
  )), '[]'::jsonb) into lista
  from jsonb_array_elements(d->'empleados') e;
  return lista;
end $$;

-- Control de contraseñas y gestión de usuarios
create or replace function public.estado_clave() returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_email text := public.app_email();
  v_rol text := public.mi_rol();
  v_cambiada timestamptz;
  v_dias int;
begin
  if v_rol is null then return null; end if;
  if exists (select 1 from public.administradores a where lower(a.email) = v_email) then
    select a.clave_cambiada_en into v_cambiada from public.administradores a where lower(a.email) = v_email limit 1;
  else
    select p.clave_cambiada_en into v_cambiada from public.personal p where lower(p.email) = v_email limit 1;
  end if;
  v_dias := case when v_cambiada is null then null else floor(extract(epoch from (now() - v_cambiada)) / 86400)::int end;
  return jsonb_build_object(
    'rol', v_rol,
    'debe_crear', (v_cambiada is null),
    'debe_renovar', (v_cambiada is not null and v_cambiada <= now() - interval '90 days'),
    'dias_desde', v_dias,
    'cambiada_en', v_cambiada
  );
end $$;

create or replace function public.registrar_cambio_clave() returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_email text := public.app_email();
  v_rol text := public.mi_rol();
  v_ahora timestamptz := now();
begin
  if v_rol is null then raise exception 'sin permiso' using errcode = '42501'; end if;
  update public.administradores set clave_cambiada_en = v_ahora where lower(email) = v_email;
  update public.personal set clave_cambiada_en = v_ahora where lower(email) = v_email;
  return public.estado_clave();
end $$;

create or replace function public.usuarios_lista() returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  yo text := public.app_email();
begin
  if not public.es_admin() then raise exception 'sin permiso' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'email', u.email,
      'nombre', u.nombre,
      'rol', u.rol,
      'activo', u.activo,
      'es_yo', (u.email = yo),
      'clave_lista', (u.clave_cambiada_en is not null),
      'tiene_cuenta', exists (select 1 from auth_local.users au where lower(trim(au.email)) = u.email and au.email_confirmed_at is not null and (au.banned_until is null or au.banned_until < now())),
      'pendiente_confirmar', false
    ) order by (u.rol = 'admin') desc, u.activo desc, lower(u.nombre), u.email)
    from (
      select lower(a.email) as email, coalesce(nullif(trim(a.nombre), ''), split_part(a.email, '@', 1)) as nombre, 'admin'::text as rol, true as activo, a.clave_cambiada_en
      from public.administradores a
      union all
      select lower(p.email) as email, coalesce(nullif(trim(p.nombre), ''), split_part(p.email, '@', 1)) as nombre, coalesce(p.rol, 'caja') as rol, coalesce(p.activo, true) as activo, p.clave_cambiada_en
      from public.personal p
      where not exists (select 1 from public.administradores a2 where lower(a2.email) = lower(p.email))
    ) u
  ), '[]'::jsonb);
end $$;

create or replace function public.usuarios_guardar(p_email text, p_nombre text, p_rol text, p_activo boolean default true) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_nombre text := left(trim(coalesce(p_nombre, '')), 60);
  v_rol text := lower(trim(coalesce(p_rol, 'caja')));
  v_activo boolean := coalesce(p_activo, true);
  yo text := public.app_email();
  n_admins int;
  v_prev timestamptz;
begin
  if not public.es_admin() then raise exception 'Solo Administración puede gestionar usuarios.' using errcode = '42501'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Escribe un correo válido.'; end if;
  if v_nombre = '' then v_nombre := split_part(v_email, '@', 1); end if;
  if v_rol = 'inventario' then v_rol := 'cocina'; end if;
  if v_rol not in ('caja', 'cocina', 'encargado', 'admin') then raise exception 'Rol inválido.'; end if;
  if v_email = yo and (v_rol <> 'admin' or not v_activo) then
    raise exception 'No puedes quitarte el rol de Administración ni desactivarte a ti mismo.';
  end if;
  if exists (select 1 from public.repartidores where lower(email) = v_email and not coalesce(borrado, false)) then
    raise exception 'Ese correo ya pertenece a un repartidor activo.';
  end if;

  select coalesce(
    (select clave_cambiada_en from public.administradores where lower(email) = v_email limit 1),
    (select clave_cambiada_en from public.personal where lower(email) = v_email limit 1)
  ) into v_prev;

  if v_rol = 'admin' and v_activo then
    delete from public.personal where lower(email) = v_email;
    insert into public.administradores (email, nombre, clave_cambiada_en) values (v_email, v_nombre, v_prev)
    on conflict (email) do update set nombre = excluded.nombre, clave_cambiada_en = coalesce(public.administradores.clave_cambiada_en, excluded.clave_cambiada_en);
  else
    if exists (select 1 from public.administradores where lower(email) = v_email) then
      select count(*) into n_admins from public.administradores where lower(email) <> v_email;
      if n_admins < 1 then
        raise exception 'Debe quedar al menos un administrador activo.';
      end if;
      delete from public.administradores where lower(email) = v_email;
    end if;
    insert into public.personal (email, nombre, rol, activo, clave_cambiada_en) values (v_email, v_nombre, v_rol, v_activo, v_prev)
    on conflict (email) do update set nombre = excluded.nombre, rol = excluded.rol, activo = excluded.activo, clave_cambiada_en = coalesce(public.personal.clave_cambiada_en, excluded.clave_cambiada_en);
  end if;
  return public.usuarios_lista();
end $$;

create or replace function public.usuarios_quitar(p_email text) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  yo text := public.app_email();
  n_admins int;
begin
  if not public.es_admin() then raise exception 'Solo Administración puede quitar usuarios.' using errcode = '42501'; end if;
  if v_email = yo then raise exception 'No puedes quitar tu propio usuario.'; end if;
  if exists (select 1 from public.administradores where lower(email) = v_email) then
    select count(*) into n_admins from public.administradores where lower(email) <> v_email;
    if n_admins < 1 then raise exception 'Debe quedar al menos un administrador activo.'; end if;
    delete from public.administradores where lower(email) = v_email;
  end if;
  delete from public.personal where lower(email) = v_email;
  return public.usuarios_lista();
end $$;

-- Delivery: distancias, horarios, cola push y flujos
create or replace function public.dlv_km(a_lat double precision, a_lng double precision, b_lat double precision, b_lng double precision) returns double precision
language sql immutable set search_path = '' as $$
  select case when a_lat is null or b_lat is null then null else
    6371 * 2 * asin(sqrt(least(1.0::double precision, power(sin(radians(b_lat - a_lat) / 2), 2) + cos(radians(a_lat)) * cos(radians(b_lat)) * power(sin(radians(b_lng - a_lng) / 2), 2)))) end;
$$;

create or replace function public.dlv_km_local(la double precision, lo double precision) returns double precision
language sql immutable set search_path = '' as $$ select public.dlv_km(10.0148284, -68.1568891, la, lo); $$;

create or replace function public.dlv_avisar(para text, titulo text, cuerpo text, etiqueta text) returns void
language plpgsql set search_path = '' as $$
declare v_sub jsonb;
begin
  select push into v_sub from public.repartidores where email = lower(para);
  if v_sub is null then return; end if;
  insert into public.dlv_avisos_cola (para, titulo, cuerpo, etiqueta, sub)
  values (lower(para), titulo, cuerpo, etiqueta, v_sub);
exception when others then return;
end $$;

create or replace function public.dlv_cierre_local(instante timestamptz) returns timestamptz
language sql stable set search_path = '' as $$
  with h as (select instante at time zone 'America/Caracas' as local),
  horario as (select local, date_trunc('day', local) +
    case when extract(isodow from local) >= 4 then interval '1 day' else interval '15 hours' end as cierre from h)
  select case when local::time >= time '06:00' and local < cierre then cierre at time zone 'America/Caracas' end from horario;
$$;

create or replace function public.dlv_limitar_turno() returns trigger
language plpgsql set search_path = '' as $$
declare cierre timestamptz := public.dlv_cierre_local(now());
begin
  if new.disponible then
    if cierre is null or new.turno_hasta <= now() then new.disponible := false;
    else new.turno_hasta := least(coalesce(new.turno_hasta, cierre), cierre); end if;
  end if;
  if not new.disponible then new.turno_hasta := null; new.turno_avisado := null; end if;
  if tg_op = 'UPDATE' then
    if old.disponible and old.turno_hasta <= now() and old.turno_hasta > now() - interval '10 minutes'
       and old.turno_hasta is distinct from new.turno_hasta and old.push is not null then
      perform public.dlv_avisar(old.email, 'Terminó tu turno', 'Ya no recibirás ofertas nuevas. Si tienes un pedido en curso, puedes terminarlo.', 'turno-fin');
    end if;
  end if;
  return new;
end $$;

drop trigger if exists dlv_horario_turno on public.repartidores;
create trigger dlv_horario_turno before insert or update of disponible, turno_hasta on public.repartidores
  for each row execute function public.dlv_limitar_turno();

create or replace function public.dlv_recordar_turnos() returns void
language plpgsql set search_path = '' as $$
declare r record;
begin
  update public.repartidores set disponible = false where disponible and turno_hasta <= now();
  for r in update public.repartidores set turno_avisado = turno_hasta
    where disponible and activo and aprobado and not borrado
      and push is not null and turno_hasta > now() and turno_hasta <= now() + interval '10 minutes'
      and turno_avisado is distinct from turno_hasta
    returning email, turno_hasta loop
    perform public.dlv_avisar(r.email, 'Tu turno está por terminar', 'Termina a las ' || to_char(r.turno_hasta at time zone 'America/Caracas', 'HH24:MI') || '. Revisa tu disponibilidad en Delivery.', 'turno-recordatorio');
  end loop;
end $$;

create or replace function public.dlv_siguiente(eid text) returns void
language plpgsql set search_path = '' as $$
declare e public.entregas; r record;
begin
  select * into e from public.entregas where id = eid for update;
  if not found or e.estado <> 'buscando' then return; end if;
  select x.email, x.nombre into r
  from public.repartidores x
  where x.activo and x.aprobado and not x.borrado and x.disponible
    and (x.turno_hasta is null or x.turno_hasta > now())
    and (x.visto > now() - interval '10 minutes' or (x.push is not null and x.turno_hasta > now()))
    and not (x.email = any (e.ofrecidos))
  order by
    exists (select 1 from public.entregas o where o.repartidor = x.email and o.estado in ('asignado', 'en_camino')),
    (x.lat is null or x.gps_visto is null or x.gps_visto < now() - interval '3 minutes'),
    public.dlv_km_local(x.lat, x.lng) nulls last,
    x.visto desc
  limit 1;
  if r.email is null then
    update public.entregas set estado = 'sin_repartidor', oferta_a = null, oferta_hasta = null, actualizado = now() where id = eid;
  else
    update public.entregas set oferta_a = r.email, oferta_hasta = now() + make_interval(secs => e.segundos),
      ofrecidos = e.ofrecidos || r.email, actualizado = now() where id = eid;
    perform public.dlv_avisar(r.email, 'Pedido para llevar 🛵',
      coalesce(nullif(e.direccion, ''), 'Abre la app para ver la dirección') || case when e.envio > 0 then ' · envío ' || replace(e.envio::text, '.', ',') || ' $' else '' end,
      'oferta-' || e.id);
  end if;
end $$;

create or replace function public.dlv_revisar() returns void
language plpgsql set search_path = '' as $$
declare eid text;
begin
  for eid in
    select e.id from public.entregas e
    left join public.repartidores x on x.email = e.oferta_a
    where e.estado = 'buscando'
      and (e.oferta_a is null or e.oferta_hasta < now() - interval '2 seconds'
           or not coalesce(x.disponible and x.activo and x.aprobado and not x.borrado and (x.turno_hasta is null or x.turno_hasta > now()), false))
    for update of e skip locked
  loop
    perform public.dlv_siguiente(eid);
  end loop;
end $$;

create or replace function public.dlv_siguiente_forzado(eid text) returns void
language plpgsql set search_path = '' as $$
begin
  update public.entregas set oferta_a = null, oferta_hasta = null where id = eid and estado = 'buscando';
  perform public.dlv_siguiente(eid);
end $$;

create or replace function public.dlv_pedir(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare eid text := p ->> 'id'; e public.entregas; existia boolean; m text[]; quien text := nullif(lower(p ->> 'repartidor'), '');
begin
  if coalesce(public.mi_rol(), '') not in ('admin', 'encargado', 'caja') then raise exception 'sin permiso' using errcode = '42501'; end if;
  if eid is null or eid !~ '^[A-Za-z0-9:_.-]{1,80}$' then raise exception 'id invalido' using errcode = '22023'; end if;
  if quien is not null and not exists (select 1 from public.repartidores where email = quien and activo and aprobado and not borrado) then raise exception 'ese repartidor no existe' using errcode = '22023'; end if;
  m := regexp_match(coalesce(p ->> 'ubicacion', ''), '(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)');
  select * into e from public.entregas where id = eid for update;
  existia := found;
  if existia and e.estado = 'entregado' then
    return to_jsonb(e);
  end if;
  insert into public.entregas as t (id, cliente, telefono, direccion, ubicacion, dlat, dlng, resumen, nota, envio, cobrar, segundos, pedido_por)
  values (eid, left(p ->> 'cliente', 120), left(p ->> 'telefono', 40), left(p ->> 'direccion', 400), left(p ->> 'ubicacion', 300),
          m[1]::double precision, m[2]::double precision, left(p ->> 'resumen', 600), left(p ->> 'nota', 300),
          greatest(coalesce((p ->> 'envio')::numeric, 0), 0), greatest(coalesce((p ->> 'cobrar')::numeric, 0), 0),
          least(greatest(coalesce((p ->> 'segundos')::int, 45), 15), 300), public.app_email())
  on conflict (id) do update set cliente = excluded.cliente, telefono = excluded.telefono, direccion = excluded.direccion, ubicacion = excluded.ubicacion,
    dlat = excluded.dlat, dlng = excluded.dlng, resumen = excluded.resumen, nota = excluded.nota, envio = excluded.envio, cobrar = excluded.cobrar,
    segundos = excluded.segundos, actualizado = now();
  if existia and e.estado in ('asignado', 'en_camino') and quien is null then
    select * into e from public.entregas where id = eid;
    return to_jsonb(e);
  end if;
  if quien is not null then
    if e.repartidor is not null and e.repartidor <> quien and e.estado in ('asignado', 'en_camino') then
      perform public.dlv_avisar(e.repartidor, 'Pedido reasignado', 'La tienda le pasó el pedido de ' || coalesce(e.cliente, '') || ' a otro repartidor.', 'cancel-' || eid);
    elsif e.estado = 'buscando' and e.oferta_a is not null and e.oferta_a <> quien then
      perform public.dlv_avisar(e.oferta_a, 'Pedido asignado', 'La tienda asignó el pedido de ' || coalesce(e.cliente, '') || ' a otro repartidor.', 'cancel-' || eid);
    end if;
    update public.entregas set estado = 'asignado', repartidor = quien, oferta_a = null, oferta_hasta = null, aceptado = now(), salio = null, entregado = null, cobrado = null, actualizado = now() where id = eid;
    perform public.dlv_avisar(quien, 'Te asignaron un pedido 🛵', coalesce(p ->> 'direccion', ''), 'asig-' || eid);
  elsif not existia or e.estado in ('sin_repartidor', 'cancelado') then
    update public.entregas set estado = 'buscando', repartidor = null, oferta_a = null, oferta_hasta = null, ofrecidos = '{}', aceptado = null, salio = null, entregado = null, cobrado = null, actualizado = now() where id = eid;
    perform public.dlv_siguiente(eid);
  end if;
  select * into e from public.entregas where id = eid;
  return to_jsonb(e);
end $$;

create or replace function public.dlv_cancelar(eid text) returns void
language plpgsql set search_path = '' as $$
declare e public.entregas;
begin
  if coalesce(public.mi_rol(), '') not in ('admin', 'encargado', 'caja') then raise exception 'sin permiso' using errcode = '42501'; end if;
  select * into e from public.entregas where id = eid for update;
  if not found or e.estado = 'entregado' then return; end if;
  update public.entregas set estado = 'cancelado', oferta_a = null, oferta_hasta = null, actualizado = now() where id = eid;
  if coalesce(e.repartidor, e.oferta_a) is not null then
    perform public.dlv_avisar(coalesce(e.repartidor, e.oferta_a), 'Pedido cancelado', 'La tienda canceló el pedido de ' || coalesce(e.cliente, '') || '.', 'cancel-' || eid);
  end if;
end $$;

create or replace function public.dlv_marcar_entregado(eid text, efectivo numeric default null) returns jsonb
language plpgsql set search_path = '' as $$
declare e public.entregas;
begin
  if not public.es_encargado_o_admin() then raise exception 'Solo Administración o Encargado puede marcar una entrega manualmente.' using errcode = '42501'; end if;
  select * into e from public.entregas where id = eid for update;
  if not found then raise exception 'Entrega no encontrada.' using errcode = '22023'; end if;
  if e.estado not in ('asignado', 'en_camino') then
    return to_jsonb(e);
  end if;
  update public.entregas
  set estado = 'entregado',
      salio = coalesce(salio, now()),
      entregado = now(),
      cobrado = greatest(coalesce(efectivo, cobrar), 0),
      actualizado = now()
  where id = eid;
  if e.repartidor is not null then
    perform public.dlv_avisar(e.repartidor, 'Entrega confirmada por la tienda ✓', 'La tienda marcó como entregado el pedido de ' || coalesce(e.cliente, '') || '.', 'entregado-' || eid);
  end if;
  select * into e from public.entregas where id = eid;
  return to_jsonb(e);
end $$;

create or replace function public.dlv_tablero(dias int default 35) returns jsonb
language plpgsql set search_path = '' as $$
begin
  if coalesce(public.mi_rol(), '') not in ('admin', 'encargado', 'caja') then raise exception 'sin permiso' using errcode = '42501'; end if;
  perform public.dlv_revisar();
  return jsonb_build_object(
    'ahora', now(),
    'admin', public.es_admin(),
    'saldos', coalesce((select jsonb_object_agg(s.repartidor, to_jsonb(s) - 'repartidor') from (
      select repartidor, sum(envio) as debe, count(*) as cantidad from public.entregas
      where estado = 'entregado' and liquidado is null and repartidor is not null group by repartidor
    ) s), '{}'::jsonb),
    'entregas', coalesce((select jsonb_agg(to_jsonb(e) - 'dlat' - 'dlng' order by e.creado desc) from public.entregas e
                          where e.creado > now() - make_interval(days => least(greatest(dias, 1), 120)) or e.estado in ('buscando', 'asignado', 'en_camino')), '[]'),
    'repartidores', coalesce((select jsonb_agg(jsonb_build_object(
        'email', x.email, 'nombre', x.nombre, 'telefono', x.telefono, 'activo', x.activo, 'aprobado', x.aprobado, 'borrado', x.borrado, 'solicitado', x.solicitado,
        'disponible', x.disponible and (x.turno_hasta is null or x.turno_hasta > now()) and (x.visto > now() - interval '10 minutes' or (x.push is not null and x.turno_hasta > now())),
        'gps', x.lat is not null and x.gps_visto > now() - interval '3 minutes',
        'km', round(public.dlv_km_local(x.lat, x.lng)::numeric, 1),
        'visto', x.visto, 'avisos', x.push is not null,
        'ocupado', exists (select 1 from public.entregas o where o.repartidor = x.email and o.estado in ('asignado', 'en_camino'))
      ) order by x.nombre) from public.repartidores x), '[]'));
end $$;

create or replace function public.dlv_guardar_repartidor(p jsonb) returns void
language plpgsql set search_path = '' as $$
declare correo text := lower(trim(p ->> 'email'));
  v_activo boolean := coalesce((p ->> 'activo')::boolean, true);
  v_era_aprobado boolean;
begin
  if not public.es_admin() then raise exception 'solo el dueño' using errcode = '42501'; end if;
  if correo !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or coalesce(trim(p ->> 'nombre'), '') = '' then raise exception 'falta correo o nombre' using errcode = '22023'; end if;
  select aprobado into v_era_aprobado from public.repartidores where email = correo;
  insert into public.repartidores (email, nombre, telefono, activo, aprobado, borrado)
  values (correo, left(trim(p ->> 'nombre'), 60), left(p ->> 'telefono', 30), v_activo, true, false)
  on conflict (email) do update set nombre = excluded.nombre, telefono = excluded.telefono, activo = excluded.activo, aprobado = true, borrado = false,
    disponible = case when excluded.activo then public.repartidores.disponible else false end;
  if not v_activo then
    update public.entregas set oferta_a = null, oferta_hasta = null where oferta_a = correo and estado = 'buscando';
    perform public.dlv_revisar();
  elsif v_era_aprobado is false then
    perform public.dlv_avisar(correo, '¡Cuenta aprobada! 🛵', 'Ya puedes conectarte en Delivery y recibir pedidos.', 'cuenta-aprobada');
  end if;
end $$;

create or replace function public.dlv_borrar_repartidor(quien text) returns void
language plpgsql set search_path = '' as $$
declare correo text := lower(trim(quien));
begin
  if not public.es_admin() then raise exception 'solo el dueño' using errcode = '42501'; end if;
  if exists (select 1 from public.entregas where repartidor = correo and estado in ('asignado', 'en_camino')) then
    raise exception 'Lleva un pedido ahora. Reasígnalo o espera que lo entregue.' using errcode = '22023';
  end if;
  update public.entregas set oferta_a = null, oferta_hasta = null where oferta_a = correo and estado = 'buscando';
  perform public.dlv_revisar();
  if exists (select 1 from public.entregas where repartidor = correo) then
    update public.repartidores set borrado = true, activo = false, disponible = false, push = null where email = correo;
  else
    delete from public.repartidores where email = correo;
  end if;
end $$;

create or replace function public.dlv_quien_soy() returns jsonb
language plpgsql stable set search_path = '' as $$
declare yo text := public.app_email(); r public.repartidores;
begin
  if not public.correo_confirmado() then raise exception 'sin permiso' using errcode = '42501'; end if;
  select * into r from public.repartidores where email = yo;
  return jsonb_build_object('email', yo, 'registrado', r.email is not null, 'nombre', r.nombre, 'telefono', r.telefono,
    'aprobado', coalesce(r.aprobado, false), 'activo', coalesce(r.activo, false), 'borrado', coalesce(r.borrado, false));
end $$;

create or replace function public.dlv_registrarme(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare yo text := public.app_email(); r public.repartidores; nom text := left(trim(coalesce(p ->> 'nombre', '')), 60); tel text := left(trim(coalesce(p ->> 'telefono', '')), 30);
begin
  if not public.correo_confirmado() or yo is null then raise exception 'sin permiso' using errcode = '42501'; end if;
  if nom = '' or length(regexp_replace(tel, '\D', '', 'g')) < 7 then raise exception 'Pon tu nombre y tu teléfono.' using errcode = '22023'; end if;
  select * into r from public.repartidores where email = yo;
  if found and r.borrado then raise exception 'La tienda te quitó del delivery. Habla con la tienda.' using errcode = '42501'; end if;
  if found then
    update public.repartidores set nombre = nom, telefono = tel where email = yo;
  else
    if (select count(*) from public.repartidores where not aprobado and not borrado) >= 30 then
      raise exception 'Hay muchas solicitudes pendientes. Avísale a la tienda.' using errcode = '22023';
    end if;
    insert into public.repartidores (email, nombre, telefono, activo, aprobado, solicitado) values (yo, nom, tel, true, false, now());
  end if;
  return public.dlv_quien_soy();
end $$;

create or replace function public.dlv_yo(p jsonb default '{}') returns jsonb
language plpgsql set search_path = '' as $$
declare yo text := public.app_email(); r public.repartidores; hoy date := (now() at time zone 'America/Caracas')::date; oferta jsonb; usar_gps boolean;
begin
  if not public.es_repartidor() then raise exception 'sin permiso' using errcode = '42501'; end if;
  if p ? 'disponible' then
    usar_gps := coalesce((p ->> 'disponible')::boolean, false) or exists (
      select 1 from public.entregas where repartidor = yo and estado in ('asignado', 'en_camino'));
    update public.repartidores set
      disponible = coalesce((p ->> 'disponible')::boolean, false),
      turno_hasta = case when (p ->> 'disponible')::boolean and p ? 'turno_hasta' then least((p ->> 'turno_hasta')::timestamptz, now() + interval '12 hours') end,
      lat = case when usar_gps and p ? 'lat' then (p ->> 'lat')::double precision when usar_gps then lat end,
      lng = case when usar_gps and p ? 'lng' then (p ->> 'lng')::double precision when usar_gps then lng end,
      precision_m = case when usar_gps and p ? 'precision' then (p ->> 'precision')::real when usar_gps then precision_m end,
      gps_visto = case when usar_gps and p ? 'lat' then now() when usar_gps then gps_visto end,
      visto = now()
    where email = yo;
  end if;
  perform public.dlv_revisar();
  select * into r from public.repartidores where email = yo;
  select jsonb_build_object('id', e.id, 'direccion', e.direccion, 'resumen', e.resumen, 'nota', e.nota, 'envio', e.envio, 'cobrar', e.cobrar,
      'km_cliente', round(public.dlv_km_local(e.dlat, e.dlng)::numeric, 1), 'hasta', e.oferta_hasta, 'segundos', e.segundos)
    into oferta from public.entregas e where e.estado = 'buscando' and e.oferta_a = yo order by e.creado limit 1;
  return jsonb_build_object(
    'ahora', now(),
    'yo', jsonb_build_object('nombre', r.nombre, 'disponible', r.disponible, 'avisos', r.push is not null,
                             'turno_hasta', r.turno_hasta,
                             'km', round(public.dlv_km_local(r.lat, r.lng)::numeric, 1)),
    'oferta', oferta,
    'mias', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'estado', e.estado, 'cliente', e.cliente, 'telefono', e.telefono,
        'direccion', e.direccion, 'ubicacion', e.ubicacion, 'resumen', e.resumen, 'nota', e.nota, 'envio', e.envio, 'cobrar', e.cobrar,
        'metros_destino', case when r.gps_visto > now() - interval '3 minutes' and r.precision_m <= 150 then round((1000 * public.dlv_km(r.lat,r.lng,e.dlat,e.dlng))::numeric) end,
        'destino_gps', e.dlat is not null and e.dlng is not null,
        'cerca', case
          when e.dlat is null or e.dlng is null then true
          else coalesce(r.gps_visto > now() - interval '3 minutes' and r.precision_m <= 150 and public.dlv_km(r.lat,r.lng,e.dlat,e.dlng) <= 0.3, false)
        end,
        'km_cliente', round(public.dlv_km_local(e.dlat, e.dlng)::numeric, 1), 'aceptado', e.aceptado) order by e.aceptado)
      from public.entregas e where e.repartidor = yo and e.estado in ('asignado', 'en_camino')), '[]'),
    'hoy', (select jsonb_build_object('pedidos', count(*), 'envios', coalesce(sum(envio), 0), 'efectivo', coalesce(sum(cobrado), 0))
            from public.entregas e where e.repartidor = yo and e.estado = 'entregado' and (e.entregado at time zone 'America/Caracas')::date = hoy),
    'por_cobrar', (select coalesce(sum(envio), 0) from public.entregas e where e.repartidor = yo and e.estado = 'entregado' and e.liquidado is null),
    'historial', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'cliente', e.cliente, 'envio', e.envio, 'cobrado', e.cobrado, 'entregado', e.entregado, 'pagado', e.liquidado is not null) order by e.entregado desc)
      from (select * from public.entregas where repartidor = yo and estado = 'entregado' order by entregado desc limit 30) e), '[]')
  );
end $$;

create or replace function public.dlv_aceptar(eid text) returns boolean
language plpgsql set search_path = '' as $$
declare yo text := public.app_email(); ok boolean;
begin
  if not public.es_repartidor() then raise exception 'sin permiso' using errcode = '42501'; end if;
  update public.entregas set estado = 'asignado', repartidor = yo, oferta_a = null, oferta_hasta = null, aceptado = now(), actualizado = now()
  where id = eid and estado = 'buscando' and oferta_a = yo and oferta_hasta > now() - interval '2 seconds';
  ok := found;
  if not ok then
    perform public.dlv_revisar();
  end if;
  return ok;
end $$;

create or replace function public.dlv_rechazar(eid text) returns void
language plpgsql set search_path = '' as $$
declare yo text := public.app_email();
begin
  if not public.es_repartidor() then raise exception 'sin permiso' using errcode = '42501'; end if;
  if exists (select 1 from public.entregas where id = eid and estado = 'buscando' and oferta_a = yo) then
    perform public.dlv_siguiente_forzado(eid);
  end if;
end $$;

create or replace function public.dlv_avance(eid text, paso text, efectivo numeric default null) returns boolean
language plpgsql set search_path = '' as $$
declare yo text := public.app_email();
begin
  if not public.es_repartidor() then raise exception 'sin permiso' using errcode = '42501'; end if;
  if paso = 'en_camino' then
    update public.entregas set estado = 'en_camino', salio = now(), actualizado = now() where id = eid and repartidor = yo and estado = 'asignado';
  elsif paso = 'entregado' then
    update public.entregas set estado = 'entregado', entregado = now(), cobrado = greatest(coalesce(efectivo, cobrar), 0), actualizado = now()
    where id = eid and repartidor = yo and estado = 'en_camino'
      and (
        entregas.dlat is null or entregas.dlng is null
        or exists (select 1 from public.repartidores r where r.email = yo
          and r.gps_visto > now() - interval '3 minutes' and r.precision_m <= 150
          and public.dlv_km(r.lat, r.lng, entregas.dlat, entregas.dlng) <= 0.3)
      );
  else
    raise exception 'paso invalido' using errcode = '22023';
  end if;
  return found;
end $$;

create or replace function public.dlv_push(sub jsonb) returns void
language plpgsql set search_path = '' as $$
begin
  if not public.es_repartidor() then raise exception 'sin permiso' using errcode = '42501'; end if;
  if sub is not null and (jsonb_typeof(sub) <> 'object' or length(sub::text) > 2000 or coalesce(sub ->> 'endpoint', '') !~* '^https://([a-z0-9-]+\.)*(fcm\.googleapis\.com|android\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com|push\.samsungosp\.com)/') then
    raise exception 'suscripcion invalida' using errcode = '22023';
  end if;
  update public.repartidores set push = sub where email = public.app_email();
end $$;

create or replace function public.dlv_billetera(accion text default 'ver', p jsonb default '{}') returns jsonb
language plpgsql set search_path = '' as $$
declare yo text := public.app_email(); ficha jsonb; ids text[]; total numeric;
begin
  if public.es_repartidor() is not true then raise exception 'Sin permiso'; end if;
  if accion in ('guardar', 'solicitar') then perform pg_advisory_xact_lock(hashtextextended(yo, 0)); end if;
  if accion = 'guardar' then
    if not coalesce(length(trim(p->>'titular')) between 2 and 80 and length(trim(p->>'banco')) between 2 and 80
      and upper(trim(p->>'cedula')) ~ '^[VEJP]-?[0-9]{5,10}$' and trim(p->>'telefono') ~ '^04[0-9]{9}$', false)
      then raise exception 'Revisa el titular, banco, documento y teléfono de Pago Móvil.'; end if;
    insert into public.dlv_pago_movil values (yo, trim(p->>'titular'), trim(p->>'banco'), upper(trim(p->>'cedula')), trim(p->>'telefono'))
    on conflict (email) do update set titular = excluded.titular, banco = excluded.banco, cedula = excluded.cedula, telefono = excluded.telefono;
  end if;
  select to_jsonb(f) - 'email' into ficha from public.dlv_pago_movil f where email = yo;
  if accion = 'solicitar' then
    if exists (select 1 from public.dlv_retiros where email = yo and pagado is null) then
      raise exception 'Ya tienes una solicitud de retiro pendiente.';
    end if;
    if ficha is null then raise exception 'Guarda tus datos de pago primero.'; end if;
    select array_agg(e.id), sum(e.envio) into ids, total from public.entregas e where repartidor = yo and estado = 'entregado' and liquidado is null;
    if coalesce(total, 0) <= 0 then raise exception 'No tienes saldo para retirar.'; end if;
    insert into public.dlv_retiros (email, monto, entregas, destino) values (yo, total, ids, ficha);
  end if;
  return jsonb_build_object(
    'ficha', ficha,
    'pendiente_monto', coalesce((select monto from public.dlv_retiros where email = yo and pagado is null limit 1), 0),
    'retiros', coalesce((select jsonb_agg(to_jsonb(h) order by h.creado desc) from
      (select id, monto, creado, pagado from public.dlv_retiros where email = yo order by creado desc limit 30) h), '[]'::jsonb)
  );
end $$;

create or replace function public.dlv_retiros_caja() returns jsonb
language plpgsql set search_path = '' as $$
begin
  if public.es_admin() is not true then raise exception 'Solo Administración puede ver los retiros.'; end if;
  return coalesce((select jsonb_agg(to_jsonb(h) order by h.creado) from
    (select id, email, creado, monto, destino from public.dlv_retiros where pagado is null) h), '[]'::jsonb);
end $$;

create or replace function public.dlv_pagar_retiro(solicitud uuid) returns void
language plpgsql set search_path = '' as $$
declare r public.dlv_retiros;
begin
  if public.es_admin() is not true then raise exception 'Solo Administración puede confirmar retiros.'; end if;
  select * into strict r from public.dlv_retiros where id = solicitud;
  perform pg_advisory_xact_lock(hashtextextended(r.email, 0));
  if exists (select from public.dlv_retiros where id = solicitud and pagado is null) then
    update public.entregas set liquidado = now(), actualizado = now() where repartidor = r.email and id = any(r.entregas) and liquidado is null;
    update public.dlv_retiros set pagado = now() where id = solicitud;
    perform public.dlv_avisar(r.email, '¡Retiro pagado! 💸', 'La tienda confirmó tu pago de ' || replace(round(r.monto, 2)::text, '.', ',') || ' $ por tus envíos.', 'pago-' || solicitud::text);
  end if;
end $$;

create or replace function public.dlv_liquidar(quien text) returns int
language plpgsql set search_path = '' as $$
declare n int; v_total numeric;
begin
  if public.es_admin() is not true then raise exception 'Solo Administración puede liquidar envíos.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(lower(quien), 0));
  if exists (select from public.dlv_retiros where email = lower(quien) and pagado is null) then
    raise exception 'Confirma primero la solicitud en Retiros pendientes.';
  end if;
  select coalesce(sum(envio), 0) into v_total from public.entregas where repartidor = lower(quien) and estado = 'entregado' and liquidado is null;
  update public.entregas set liquidado = now(), actualizado = now() where repartidor = lower(quien) and estado = 'entregado' and liquidado is null;
  get diagnostics n = row_count;
  if n > 0 then
    perform public.dlv_avisar(lower(quien), '¡Envíos pagados! 💸', 'La tienda liquidó ' || n || ' entrega(s) por ' || replace(round(coalesce(v_total, 0), 2)::text, '.', ',') || ' $.', 'pago-liq-' || extract(epoch from now())::bigint::text);
  end if;
  return n;
end $$;

-- WhatsApp integrado en Recibir (Evolution API en Docker + Dokploy)
create table if not exists public.wa_config (
  id int primary key default 1 check (id = 1),
  instancia text not null default 'palantojo',
  estado text not null default 'close',
  qr_base64 text,
  numero text,
  avisos_auto boolean not null default false,
  bienvenida_auto boolean not null default true,
  actualizado timestamptz not null default now()
);
alter table public.wa_config add column if not exists bienvenida_auto boolean not null default true;
insert into public.wa_config (id) values (1) on conflict (id) do nothing;

create table if not exists public.wa_chats (
  jid text primary key,
  telefono text not null,
  nombre text not null default '',
  foto_path text,
  ultimo_mensaje text not null default '',
  ultimo_at timestamptz not null default now(),
  no_leidos int not null default 0,
  ultimo_pedido_id text,
  actualizado timestamptz not null default now()
);
alter table public.wa_chats add column if not exists foto_path text;
create index if not exists wa_chats_ultimo on public.wa_chats (ultimo_at desc);

create table if not exists public.wa_mensajes (
  id bigserial primary key,
  chat_jid text not null references public.wa_chats (jid) on delete cascade,
  wa_msg_id text unique,
  direccion text not null check (direccion in ('in', 'out')),
  tipo text not null default 'text',
  texto text not null default '',
  media_path text,
  ubicacion jsonb,
  estado text not null default 'ok',
  creado_por text,
  creado timestamptz not null default now()
);
alter table public.wa_mensajes add column if not exists remote_jid text;
create index if not exists wa_mensajes_chat on public.wa_mensajes (chat_jid, id desc);

create table if not exists public.wa_push_subs (
  endpoint text primary key,
  email text not null,
  sub jsonb not null,
  actualizado timestamptz not null default now()
);

-- Conciliación automática de Pago Móvil desde correos Gmail (Google Apps Script -> Webhook VPS)
create table if not exists public.banco_correos (
  id bigserial primary key,
  msg_id text not null unique,
  banco text not null default '',
  ref_completa text not null default '',
  ref6 text not null default '',
  monto_bs numeric(14,2) not null default 0,
  telefono text not null default '',
  fecha_correo text not null default '',
  remitente text not null default '',
  asunto text not null default '',
  resumen text not null default '',
  estado text not null default 'sin_cruzar' check (estado in ('sin_cruzar', 'verificado', 'monto_menor', 'ignorado', 'sin_datos')),
  cruzado_tipo text not null default '',
  cruzado_id text not null default '',
  cruzado_pid text not null default '',
  detalle text not null default '',
  recibido_en timestamptz not null default now(),
  cruzado_en timestamptz
);
create index if not exists banco_correos_ref6_idx on public.banco_correos (ref6, recibido_en desc);
create index if not exists banco_correos_sin_cruzar_idx on public.banco_correos (recibido_en desc) where estado = 'sin_cruzar';

-- Conteo ligero de visitas y envíos del menú público (sin datos personales)
create table if not exists public.menu_visitas (
  id bigint generated always as identity primary key,
  fecha date not null,
  hora smallint not null check (hora between 0 and 23),
  tipo text not null check (tipo in ('visita', 'pedido_wa')),
  visitante_hash text not null,
  dispositivo text not null default 'otro' check (dispositivo in ('movil', 'pc', 'otro')),
  creado timestamptz not null default now()
);
create index if not exists menu_visitas_fecha_tipo_idx on public.menu_visitas (fecha desc, tipo);
create index if not exists menu_visitas_creado_idx on public.menu_visitas (creado desc);

