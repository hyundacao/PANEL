-- Read-only lookups on the derived catalog created by 12. Safe to re-run.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';

-- These keys are only a superset. The existing JS resolver decides identity,
-- unit, ambiguity and alias matches; SQL must not discard a collision.
create or replace function public.original_inventory_lookup_keys(v text[], j jsonb)
returns text[] language sql immutable strict parallel safe set search_path = '' as $$
  select array(
    select 'n:' || regexp_replace(x collate "C",'[^a-z0-9]','','g') from unnest(v) x
    union all
    select 'i:' || regexp_replace(x collate "C",'[^0-9]','','g')
      from unnest(array[j->>'indexCode', j->>'indexCode2']) x where x is not null and x <> ''
    union all select 'id:' || (j->>'id')
    union all select 'id:' || x from jsonb_array_elements_text(j->'catalogIds') x
  );
$$;

create index if not exists original_inventory_search_lookup_gin
on public.original_inventory_search_items using gin (public.original_inventory_lookup_keys(search_values,item));

create or replace function public.get_original_inventory_lookup(p_keys text[], p_format integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select case when m.generation = m.prepared_generation and m.format = p_format then
    coalesce((select jsonb_agg(s.item order by s.ordinal)
      from public.original_inventory_search_items s
      where public.original_inventory_lookup_keys(s.search_values,s.item) && p_keys),'[]'::jsonb)
  end from public.original_inventory_search_meta m where m.id;
$$;

-- Only names with the same digit sequence could normalize to the same name.
-- JS still performs the exact comparison (including spaces, hyphens and case).
create or replace function public.get_original_inventory_restriction_names()
returns jsonb language sql stable security invoker set search_path = '' as $$
  with reg as (
    select state from public.material_planning_state where id='original-inventory-catalog-register'
  ), blocked as (
    select b->>'name' as name, n from reg, jsonb_array_elements(state->'blocked') with ordinality as x(b,n)
  )
  select case when not exists(select 1 from reg)
    or (select state->'version' = '1'::jsonb and jsonb_typeof(state->'items')='array'
        and jsonb_typeof(state->'blocked')='array' from reg) then jsonb_build_object(
    'blocked', coalesce((select jsonb_agg(name order by n) from blocked),'[]'),
    'active', coalesce((select jsonb_agg(distinct a->>'name') from reg, jsonb_array_elements(state->'items') a
      where regexp_replace((a->>'name') collate "C",'[^0-9]','','g') in
        (select regexp_replace(name collate "C",'[^0-9]','','g') from blocked)),'[]'),
    'ids', coalesce((select state->'blockedCatalogIds' from reg),'[]') ||
           coalesce((select state->'ambiguousCatalogIds' from reg),'[]')
  ) end;
$$;

revoke all on function public.original_inventory_lookup_keys(text[],jsonb),
  public.get_original_inventory_lookup(text[],integer), public.get_original_inventory_restriction_names()
  from public, anon, authenticated;
grant execute on function public.original_inventory_lookup_keys(text[],jsonb),
  public.get_original_inventory_lookup(text[],integer), public.get_original_inventory_restriction_names()
  to service_role;
notify pgrst, 'reload schema';
commit;
select '14_odczyt_pozycji_spisu' as module, 'OK' as status;
