-- Blindaje final de roles, storage y retiros:
-- 1) Restringe dlv_retiros_caja() solo a Administración (cajeros y encargado ya no leen datos bancarios de repartidores).
-- 2) Restringe el bucket privado 'facturas' solo a Encargado y Administración (cajeros ya no ven ni suben facturas de compra).
-- 3) Asegura las funciones de entrega y usuarios con search_path explícito.
-- Se corre UNA vez en Supabase › SQL Editor › Run (se puede repetir sin dañar nada).

-- 1. Bucket privado 'facturas': solo Encargado y Administración (no Facturar / Caja)
drop policy if exists "facturas: ver la tienda" on storage.objects;
drop policy if exists "facturas: subir la tienda" on storage.objects;
create policy "facturas: ver la tienda" on storage.objects for select to authenticated
  using (bucket_id = 'facturas' and public.es_encargado_o_admin());
create policy "facturas: subir la tienda" on storage.objects for insert to authenticated
  with check (bucket_id = 'facturas' and public.es_encargado_o_admin());

-- 2. Retiros y liquidaciones de delivery: solo Administración
do $$
begin
  if to_regclass('public.dlv_retiros') is not null then
    execute $f0$
      create or replace function public.dlv_retiros_caja() returns jsonb
      language plpgsql security definer set search_path = '' as $body$
      begin
        if public.es_admin() is not true then raise exception 'Solo Administración puede ver los retiros.'; end if;
        return coalesce((select jsonb_agg(to_jsonb(h) order by h.creado) from
          (select id, email, creado, monto, destino from public.dlv_retiros where pagado is null) h), '[]'::jsonb);
      end $body$;
    $f0$;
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
    revoke all on function public.dlv_retiros_caja(), public.dlv_pagar_retiro(uuid) from public, anon;
    grant execute on function public.dlv_retiros_caja(), public.dlv_pagar_retiro(uuid) to authenticated;
  end if;

  if to_regclass('public.entregas') is not null then
    execute $f2$
      create or replace function public.dlv_liquidar(quien text) returns int
      language plpgsql security definer set search_path = '' as $body$
      declare n int;
      begin
        if public.es_admin() is not true then raise exception 'Solo Administración puede liquidar envíos.'; end if;
        perform pg_advisory_xact_lock(hashtextextended(lower(quien), 0));
        if to_regclass('public.dlv_retiros') is not null and exists(select from public.dlv_retiros where email = lower(quien) and pagado is null) then
          raise exception 'Confirma primero la solicitud en Retiros pendientes.';
        end if;
        update public.entregas set liquidado = now(), actualizado = now() where repartidor = lower(quien) and estado = 'entregado' and liquidado is null;
        get diagnostics n = row_count; return n;
      end $body$;
    $f2$;
    revoke all on function public.dlv_liquidar(text) from public, anon;
    grant execute on function public.dlv_liquidar(text) to authenticated;
  end if;
end $$;
