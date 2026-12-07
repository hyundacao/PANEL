-- Planning only. Read raw candidate codes; do not touch the stocktake search projection.
begin;
create or replace function public.planning_inventory_catalog_hints(p_keys text[])
returns table (id uuid, name text, index_code text, warehouse_code text)
language sql stable security invoker set search_path = '' as $$
  select c.id, c.name, c.index_code, c.warehouse_code
  from public.original_inventory_catalog c
  where c.index_code is not null
    and lower(regexp_replace(translate(normalize(c.name, NFD), U&'\0141\0142', 'Ll') collate "C",
          '[^A-Za-z0-9]', '', 'g')) = any(p_keys)
$$;
revoke all on function public.planning_inventory_catalog_hints(text[]) from public, anon, authenticated;
grant execute on function public.planning_inventory_catalog_hints(text[]) to service_role;
notify pgrst, 'reload schema';
commit;
select '15_kody_materialow_dnia' as module, 'OK' as status;
