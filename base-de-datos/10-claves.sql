-- Control de contraseñas:
-- 1) Primer ingreso: todo usuario nuevo (clave_cambiada_en is null) debe crear su propia clave antes de entrar.
-- 2) Cada 90 días (3 meses): la app le recuerda y le da la opción de actualizarla o conservarla.
-- Se corre UNA vez en Supabase › SQL Editor › Run (se puede repetir sin dañar nada).

alter table public.administradores add column if not exists clave_cambiada_en timestamptz;
alter table public.personal add column if not exists clave_cambiada_en timestamptz;

-- Los administradores que ya existían antes de activar esta regla conservan su clave actual sin bloqueo inicial;
-- el personal recién agregado queda con clave_cambiada_en en NULL para que cree su clave en el primer ingreso.
update public.administradores
set clave_cambiada_en = coalesce(clave_cambiada_en, now())
where clave_cambiada_en is null and lower(email) <> 'cambia-tu-correo';

create or replace function public.estado_clave() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_email text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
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
revoke all on function public.estado_clave() from public, anon;
grant execute on function public.estado_clave() to authenticated;

create or replace function public.registrar_cambio_clave() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_email text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_rol text := public.mi_rol();
  v_ahora timestamptz := now();
begin
  if v_rol is null then raise exception 'sin permiso' using errcode = '42501'; end if;
  update public.administradores set clave_cambiada_en = v_ahora where lower(email) = v_email;
  update public.personal set clave_cambiada_en = v_ahora where lower(email) = v_email;
  return public.estado_clave();
end $$;
revoke all on function public.registrar_cambio_clave() from public, anon;
grant execute on function public.registrar_cambio_clave() to authenticated;

-- Mantener clave_cambiada_en al mover un usuario entre personal y administradores (y dejar NULL al crear usuario nuevo)
create or replace function public.usuarios_guardar(p_email text, p_nombre text, p_rol text, p_activo boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_nombre text := left(trim(coalesce(p_nombre, '')), 60);
  v_rol text := lower(trim(coalesce(p_rol, 'caja')));
  v_activo boolean := coalesce(p_activo, true);
  yo text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  n_admins int;
  v_prev timestamptz;
begin
  if not public.es_admin() then raise exception 'Solo Administración puede gestionar usuarios.' using errcode = '42501'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Escribe un correo válido.'; end if;
  if v_nombre = '' then v_nombre := split_part(v_email, '@', 1); end if;
  if v_rol not in ('caja', 'encargado', 'admin') then raise exception 'Rol inválido.'; end if;
  if v_email = yo and (v_rol <> 'admin' or not v_activo) then
    raise exception 'No puedes quitarte el rol de Administración ni desactivarte a ti mismo.';
  end if;
  if to_regclass('public.repartidores') is not null then
    if exists (select 1 from public.repartidores where lower(email) = v_email and not coalesce(borrado, false)) then
      raise exception 'Ese correo ya pertenece a un repartidor activo.';
    end if;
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
      select count(*) into n_admins from public.administradores where lower(email) <> v_email and lower(email) <> 'cambia-tu-correo';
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
revoke all on function public.usuarios_guardar(text, text, text, boolean) from public, anon;
grant execute on function public.usuarios_guardar(text, text, text, boolean) to authenticated;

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
      'clave_lista', (u.clave_cambiada_en is not null),
      'tiene_cuenta', exists (select 1 from auth.users au where lower(trim(au.email)) = u.email and au.email_confirmed_at is not null and (au.banned_until is null or au.banned_until < now())),
      'pendiente_confirmar', exists (select 1 from auth.users au where lower(trim(au.email)) = u.email and au.email_confirmed_at is null)
    ) order by (u.rol = 'admin') desc, u.activo desc, lower(u.nombre), u.email)
    from (
      select lower(a.email) as email, coalesce(nullif(trim(a.nombre), ''), split_part(a.email, '@', 1)) as nombre, 'admin'::text as rol, true as activo, a.clave_cambiada_en
      from public.administradores a
      where lower(a.email) <> 'cambia-tu-correo'
      union all
      select lower(p.email) as email, coalesce(nullif(trim(p.nombre), ''), split_part(p.email, '@', 1)) as nombre, coalesce(p.rol, 'caja') as rol, coalesce(p.activo, true) as activo, p.clave_cambiada_en
      from public.personal p
      where not exists (select 1 from public.administradores a2 where lower(a2.email) = lower(p.email))
    ) u
  ), '[]'::jsonb);
end $$;
revoke all on function public.usuarios_lista() from public, anon;
grant execute on function public.usuarios_lista() to authenticated;
