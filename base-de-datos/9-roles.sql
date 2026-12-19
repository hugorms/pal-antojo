-- Roles de acceso en Caja: Facturar ('caja'), Encargado ('encargado') y Administración ('admin').
-- Se corre en Supabase › SQL Editor › Run (una sola vez; se puede repetir sin dañar nada).
-- Quienes ya estén en public.administradores quedan automáticamente como 'admin'.
-- Los que ya estaban en public.personal reciben 'caja' por defecto (puedes cambiarlos a 'encargado' o 'admin' desde Ajustes).

-- 1. Ampliar tablas con columna nombre/rol/activo
alter table public.administradores add column if not exists nombre text;
alter table public.personal add column if not exists rol text not null default 'caja';
alter table public.personal add column if not exists activo boolean not null default true;
alter table public.personal drop constraint if exists personal_rol_valido;
alter table public.personal add constraint personal_rol_valido check (rol in ('caja', 'encargado', 'admin', 'inventario'));

-- Normalizar correos existentes a minúsculas para evitar duplicados o fallos al comparar
update public.administradores set email = lower(trim(email)) where email <> lower(trim(email));
update public.personal set email = lower(trim(email)) where email <> lower(trim(email));

-- 2. Consultar el rol real del usuario conectado ('admin', 'encargado', 'caja' o null si no puede entrar)
create or replace function public.mi_rol() returns text
language plpgsql stable security definer set search_path = public as $$
declare
  v_email text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_rol text;
begin
  if auth.uid() is null or v_email = '' then return null; end if;
  if not exists (
    select 1 from auth.users u
    where u.id = auth.uid()
      and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until < now())
  ) then
    return null;
  end if;
  if exists (select 1 from public.administradores a where lower(a.email) = v_email) then
    return 'admin';
  end if;
  select coalesce(p.rol, 'caja') into v_rol
  from public.personal p
  where lower(p.email) = v_email and coalesce(p.activo, true) is true
  limit 1;
  return v_rol;
end $$;
revoke all on function public.mi_rol() from public, anon;
grant execute on function public.mi_rol() to authenticated;

create or replace function public.puede_entrar() returns boolean
language sql stable security definer set search_path = public as $$
  select public.mi_rol() is not null;
$$;
revoke all on function public.puede_entrar() from public, anon;
grant execute on function public.puede_entrar() to authenticated;

create or replace function public.es_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select public.mi_rol() = 'admin';
$$;
revoke all on function public.es_admin() from public, anon;
grant execute on function public.es_admin() to authenticated;

create or replace function public.es_encargado_o_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select public.mi_rol() in ('encargado', 'admin');
$$;
revoke all on function public.es_encargado_o_admin() from public, anon;
grant execute on function public.es_encargado_o_admin() to authenticated;

-- 3. Pantallas TV y menú: solo Administración puede subir, modificar o borrar en el bucket menu
drop policy if exists "admin lee menu" on storage.objects;
drop policy if exists "admin sube menu" on storage.objects;
drop policy if exists "admin cambia menu" on storage.objects;
drop policy if exists "admin borra menu" on storage.objects;
drop policy if exists "menu: ver equipo" on storage.objects;
drop policy if exists "menu: subir pantallas o admin" on storage.objects;
drop policy if exists "menu: cambiar pantallas o admin" on storage.objects;
drop policy if exists "menu: borrar pantallas o admin" on storage.objects;

create policy "menu: ver equipo" on storage.objects for select to authenticated
  using (bucket_id = 'menu' and public.es_admin());
create policy "menu: subir pantallas o admin" on storage.objects for insert to authenticated
  with check (bucket_id = 'menu' and public.es_admin());
create policy "menu: cambiar pantallas o admin" on storage.objects for update to authenticated
  using (bucket_id = 'menu' and public.es_admin())
  with check (bucket_id = 'menu' and public.es_admin());
create policy "menu: borrar pantallas o admin" on storage.objects for delete to authenticated
  using (bucket_id = 'menu' and public.es_admin());

-- 4. Separar permisos en public.registros por rol (y ocultar gastos, sueldos, inventario y cierre a Caja)
create or replace function public.rol_puede_ver_registro(p_rol text, p_id text) returns boolean
language sql immutable set search_path = '' as $$
  select case
    when p_rol = 'admin' then true
    when p_rol = 'encargado' then true
    when p_rol = 'inventario' then p_id = 'inv' or p_id like 'mov:%' or (p_id <> 'personal' and p_id not like 'per:%' and p_id not like 'gf:%' and p_id not like 'dia:%' and p_id not like 'deu:%')
    when p_rol = 'caja' then p_id <> 'personal' and p_id not like 'per:%' and p_id not like 'gf:%' and p_id <> 'inv' and p_id not like 'mov:%' and p_id not like 'dia:%'
    else false
  end;
$$;

create or replace function public.rol_puede_editar_registro(p_rol text, p_id text) returns boolean
language sql immutable set search_path = '' as $$
  select case
    when p_rol = 'admin' then true
    when p_rol = 'encargado' then true
    when p_rol = 'inventario' then p_id = 'inv' or p_id like 'mov:%'
    when p_rol = 'caja' then p_id <> 'personal' and p_id not like 'per:%' and p_id not like 'gf:%' and p_id <> 'inv' and p_id not like 'mov:%' and p_id not like 'dia:%'
    else false
  end;
$$;

drop policy if exists "equipo: ver" on public.registros;
drop policy if exists "equipo: crear" on public.registros;
drop policy if exists "equipo: cambiar" on public.registros;
create policy "equipo: ver" on public.registros for select to authenticated
  using (public.rol_puede_ver_registro(public.mi_rol(), id));
create policy "equipo: crear" on public.registros for insert to authenticated
  with check (public.rol_puede_editar_registro(public.mi_rol(), id));
create policy "equipo: cambiar" on public.registros for update to authenticated
  using (public.rol_puede_editar_registro(public.mi_rol(), id))
  with check (public.rol_puede_editar_registro(public.mi_rol(), id));

create or replace function public.guardar_registros(filas jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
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
    if v_rol = 'inventario' and rid like 'mov:%' then
      select * into v from public.registros where id = rid for update;
      if found then
        if coalesce((v.datos->>'porConfirmar')::boolean, false) = false then
          invalidos := invalidos || to_jsonb(rid); continue;
        end if;
        if coalesce((d->>'anulado')::boolean, false) = false then
          d := jsonb_set(d, '{porConfirmar}', 'true'::jsonb, true);
        end if;
        if v.datos = d then continue; end if;
        if coalesce((d->>'rev')::numeric, 0) > coalesce((v.datos->>'rev')::numeric, 0) then
          update public.registros set datos = d where id = rid;
        else
          rechazados := rechazados || jsonb_build_object('id', v.id, 'datos', v.datos, 'actualizado', v.actualizado);
        end if;
        continue;
      end if;
      if coalesce((d->>'anulado')::boolean, false) = false then
        d := jsonb_set(d, '{porConfirmar}', 'true'::jsonb, true);
      end if;
      insert into public.registros (id, datos) values (rid, d) on conflict (id) do nothing;
      continue;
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
revoke all on function public.guardar_registros(jsonb) from public, anon;
grant execute on function public.guardar_registros(jsonb) to authenticated;

-- 5. Lista mínima para marcar turnos (solo Encargado y Admin; sin sueldos, teléfonos ni pagos)
create or replace function public.personal_turnos() returns jsonb
language plpgsql stable security definer set search_path = public as $$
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
revoke all on function public.personal_turnos() from public, anon;
grant execute on function public.personal_turnos() to authenticated;

-- 6. Proteger pagos y liquidaciones de delivery: solo Administración
do $$
begin
  if to_regclass('public.dlv_retiros') is not null then
    execute $f1$
      create or replace function public.dlv_pagar_retiro(solicitud uuid) returns void
      language plpgsql security definer set search_path = '' as $body$
      declare r public.dlv_retiros;
      begin
        if public.es_admin() is not true then raise exception 'Solo Administración puede confirmar retiros.'; end if;
        select * into strict r from public.dlv_retiros where id = solicitud;
        perform pg_advisory_xact_lock(hashtextextended(r.email, 0));
        if exists(select from public.dlv_retiros where id = solicitud and pagado is null) then
          update public.entregas set liquidado = now(), actualizado = now() where repartidor = r.email and id = any(r.entregas) and liquidado is null;
          update public.dlv_retiros set pagado = now() where id = solicitud;
        end if;
      end $body$;
    $f1$;

    execute $f2$
      create or replace function public.dlv_liquidar(quien text) returns int
      language plpgsql security definer set search_path = '' as $body$
      declare n int;
      begin
        if public.es_admin() is not true then raise exception 'Solo Administración puede liquidar envíos.'; end if;
        perform pg_advisory_xact_lock(hashtextextended(lower(quien), 0));
        if exists(select from public.dlv_retiros where email = lower(quien) and pagado is null) then
          raise exception 'Confirma primero la solicitud en Retiros pendientes.';
        end if;
        update public.entregas set liquidado = now(), actualizado = now() where repartidor = lower(quien) and estado = 'entregado' and liquidado is null;
        get diagnostics n = row_count; return n;
      end $body$;
    $f2$;
  end if;
end $$;

-- 7. Gestión de usuarios y permisos desde Ajustes (solo Administración)
create or replace function public.usuarios_lista() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  yo text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
begin
  if not public.es_admin() then raise exception 'sin permiso' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'email', u.email,
      'nombre', u.nombre,
      'rol', u.rol,
      'activo', u.activo,
      'es_yo', (u.email = yo),
      'tiene_cuenta', exists (select 1 from auth.users au where lower(au.email) = u.email and au.email_confirmed_at is not null and (au.banned_until is null or au.banned_until < now()))
    ) order by (u.rol = 'admin') desc, u.activo desc, lower(u.nombre), u.email)
    from (
      select lower(a.email) as email, coalesce(nullif(trim(a.nombre), ''), split_part(a.email, '@', 1)) as nombre, 'admin'::text as rol, true as activo
      from public.administradores a
      where lower(a.email) <> 'cambia-tu-correo'
      union all
      select lower(p.email) as email, coalesce(nullif(trim(p.nombre), ''), split_part(p.email, '@', 1)) as nombre, coalesce(p.rol, 'caja') as rol, coalesce(p.activo, true) as activo
      from public.personal p
      where not exists (select 1 from public.administradores a2 where lower(a2.email) = lower(p.email))
    ) u
  ), '[]'::jsonb);
end $$;
revoke all on function public.usuarios_lista() from public, anon;
grant execute on function public.usuarios_lista() to authenticated;

create or replace function public.usuarios_guardar(p_email text, p_nombre text, p_rol text, p_activo boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_nombre text := left(trim(coalesce(p_nombre, '')), 60);
  v_rol text := lower(trim(coalesce(p_rol, 'caja')));
  v_activo boolean := coalesce(p_activo, true);
  yo text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  n_admins int;
begin
  if not public.es_admin() then raise exception 'Solo Administración puede gestionar usuarios.' using errcode = '42501'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Escribe un correo válido.'; end if;
  if v_nombre = '' then v_nombre := split_part(v_email, '@', 1); end if;
  if v_rol not in ('caja', 'encargado', 'admin', 'inventario') then raise exception 'Rol inválido.'; end if;
  if v_email = yo and (v_rol <> 'admin' or not v_activo) then
    raise exception 'No puedes quitarte el rol de Administración ni desactivarte a ti mismo.';
  end if;
  if to_regclass('public.repartidores') is not null then
    if exists (select 1 from public.repartidores where lower(email) = v_email and not coalesce(borrado, false)) then
      raise exception 'Ese correo ya pertenece a un repartidor activo.';
    end if;
  end if;

  if v_rol = 'admin' and v_activo then
    delete from public.personal where lower(email) = v_email;
    insert into public.administradores (email, nombre) values (v_email, v_nombre)
    on conflict (email) do update set nombre = excluded.nombre;
  else
    if exists (select 1 from public.administradores where lower(email) = v_email) then
      select count(*) into n_admins from public.administradores where lower(email) <> v_email and lower(email) <> 'cambia-tu-correo';
      if n_admins < 1 then
        raise exception 'Debe quedar al menos un administrador activo.';
      end if;
      delete from public.administradores where lower(email) = v_email;
    end if;
    insert into public.personal (email, nombre, rol, activo) values (v_email, v_nombre, v_rol, v_activo)
    on conflict (email) do update set nombre = excluded.nombre, rol = excluded.rol, activo = excluded.activo;
  end if;
  return public.usuarios_lista();
end $$;
revoke all on function public.usuarios_guardar(text, text, text, boolean) from public, anon;
grant execute on function public.usuarios_guardar(text, text, text, boolean) to authenticated;

create or replace function public.usuarios_quitar(p_email text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  yo text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  n_admins int;
begin
  if not public.es_admin() then raise exception 'Solo Administración puede quitar usuarios.' using errcode = '42501'; end if;
  if v_email = yo then raise exception 'No puedes quitar tu propio usuario.'; end if;
  if exists (select 1 from public.administradores where lower(email) = v_email) then
    select count(*) into n_admins from public.administradores where lower(email) <> v_email and lower(email) <> 'cambia-tu-correo';
    if n_admins < 1 then raise exception 'Debe quedar al menos un administrador activo.'; end if;
    delete from public.administradores where lower(email) = v_email;
  end if;
  delete from public.personal where lower(email) = v_email;
  return public.usuarios_lista();
end $$;
revoke all on function public.usuarios_quitar(text) from public, anon;
grant execute on function public.usuarios_quitar(text) to authenticated;
