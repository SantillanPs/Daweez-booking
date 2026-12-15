-- Daily 2-page inventory logbook: Stock Out + From Restaurant roll-up + Auto-add to Expenses ON by default.
-- Applied to development (uopxfnyyitoxmyvrgngp) first.

-- ── 1. Stock Out table (Right page: manual staff entries) ────────────────────────────────

create table if not exists public.stock_out (
  id text primary key default gen_random_uuid()::text,
  book text not null check (book in ('kitchen', 'hotel')),
  item_id text not null references public.inventory_items(id),
  used_on date not null,
  amount numeric not null check (amount > 0),
  unit text not null check (unit in ('kg', 'pcs')),
  note text,
  counted boolean not null default false,
  removed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists stock_out_book_day on public.stock_out (book, used_on desc);

alter table public.stock_out enable row level security;
drop policy if exists "read stock_out" on public.stock_out;
create policy "read stock_out" on public.stock_out for select to authenticated using (true);
grant select on public.stock_out to authenticated;

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'stock_out') then
    alter publication supabase_realtime add table public.stock_out;
  end if;
end $$;

-- ── 2. Apply / reverse Stock Out onto inventory_items ────────────────────────────────────

create or replace function public.stock_out_apply(p_id text, p_sign integer)
 returns void language plpgsql security definer set search_path to 'public' as $$
declare
  l stock_out;
begin
  select * into l from stock_out where id = p_id;
  if p_sign > 0 then
    if (select unit from inventory_items where id = l.item_id) = l.unit then
      perform apply_stock_movement(
        l.item_id, 'out', l.amount,
        coalesce(nullif(btrim(l.note), ''), 'Stock out'),
        null, l.note, 'stock_out', l.id
      );
      update stock_out set counted = true where id = l.id;
    else
      update stock_out set counted = false where id = l.id;
    end if;
  elsif l.counted then
    perform apply_stock_movement(
      l.item_id, 'in', l.amount, 'Stock out taken back',
      null, null, 'stock_out', l.id
    );
    update stock_out set counted = false where id = l.id;
  end if;
end $$;

-- ── 3. Stock Out writers (write, fix, remove, restore) ───────────────────────────────────

create or replace function public.write_stock_out(
  p_book text, p_item_id text, p_used_on date, p_amount numeric, p_unit text, p_note text default null
) returns stock_out language plpgsql security definer set search_path to 'public' as $$
declare
  v_id text;
  l stock_out;
begin
  if p_book not in ('kitchen', 'hotel') then raise exception 'STOCK_BOOK: kitchen or hotel.'; end if;
  if p_used_on is null then raise exception 'STOCK_DAY: the day it was used is needed.'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'STOCK_AMOUNT: amount must be more than zero.'; end if;
  if p_unit not in ('kg', 'pcs') then raise exception 'STOCK_UNIT: kg or pcs.'; end if;
  if not exists (select 1 from inventory_items where id = p_item_id and book = p_book and active) then
    raise exception 'STOCK_ITEM: item not found in this book.';
  end if;

  insert into stock_out (book, item_id, used_on, amount, unit, note)
  values (p_book, p_item_id, p_used_on, p_amount, p_unit, nullif(btrim(coalesce(p_note, '')), ''))
  returning id into v_id;

  perform stock_out_apply(v_id, 1);
  select * into l from stock_out where id = v_id;
  return l;
end $$;

create or replace function public.fix_stock_out(
  p_id text, p_amount numeric, p_note text default null, p_used_on date default null
) returns stock_out language plpgsql security definer set search_path to 'public' as $$
declare
  l stock_out;
begin
  select * into l from stock_out where id = p_id for update;
  if l.id is null or l.removed_at is not null then raise exception 'STOCK_OUT_GONE: that line was taken out.'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'STOCK_AMOUNT: amount must be more than zero.'; end if;

  perform stock_out_apply(l.id, -1);
  update stock_out
     set amount = p_amount,
         note = nullif(btrim(coalesce(p_note, '')), ''),
         used_on = coalesce(p_used_on, used_on)
   where id = l.id;
  perform stock_out_apply(l.id, 1);
  select * into l from stock_out where id = p_id;
  return l;
end $$;

create or replace function public.remove_stock_out(p_id text)
 returns void language plpgsql security definer set search_path to 'public' as $$
declare
  l stock_out;
begin
  select * into l from stock_out where id = p_id for update;
  if l.id is null or l.removed_at is not null then return; end if;
  perform stock_out_apply(l.id, -1);
  update stock_out set removed_at = now() where id = l.id;
end $$;

create or replace function public.restore_stock_out(p_id text)
 returns void language plpgsql security definer set search_path to 'public' as $$
declare
  l stock_out;
begin
  select * into l from stock_out where id = p_id for update;
  if l.id is null or l.removed_at is null then return; end if;
  update stock_out set removed_at = null where id = l.id;
  perform stock_out_apply(l.id, 1);
end $$;

-- ── 4. From Restaurant daily roll-up (Kitchen) ───────────────────────────────────────────

create or replace function public.get_restaurant_stock_out(p_day date)
 returns table (
   item_id text,
   item_name text,
   unit text,
   total_qty numeric,
   orders jsonb
 ) language sql stable security definer set search_path to 'public' as $$
  with per_line as (
    select
      m.item_id,
      m.source_id,
      sum(case when m.direction = 'out' then m.quantity else -m.quantity end) as line_qty,
      max(m.created_at) as last_at
    from stock_movements m
    where m.source = 'tab_line'
      and (m.created_at at time zone 'Asia/Manila')::date = p_day
    group by m.item_id, m.source_id
    having sum(case when m.direction = 'out' then m.quantity else -m.quantity end) > 0
  )
  select
    pl.item_id,
    i.name as item_name,
    i.unit,
    sum(pl.line_qty) as total_qty,
    jsonb_agg(
      jsonb_build_object(
        'ref', coalesce(nullif(btrim(t.table_label), ''), nullif(btrim(t.label), ''), case when t.os_number is not null then 'OS-' || lpad(t.os_number::text, 4, '0') end, 'Order'),
        'dish', coalesce(tl.description, ''),
        'qty', pl.line_qty,
        'at', pl.last_at
      )
      order by pl.last_at desc
    ) as orders
  from per_line pl
  join inventory_items i on i.id = pl.item_id and i.book = 'kitchen'
  left join tab_lines tl on tl.id::text = pl.source_id
  left join tabs t on t.id = tl.tab_id
  group by pl.item_id, i.name, i.unit
  order by i.name;
$$;

-- ── 5. Auto-add Stock In to Money expenses ON by default ─────────────────────────────────

create or replace function public.stock_in_expenses_on()
 returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce((select (value->>'expenses')::boolean from app_settings where key = 'stock_in'), true)
$$;

insert into public.app_settings (key, value, updated_at)
values ('stock_in', '{"expenses": true}'::jsonb, now())
on conflict (key) do update set value = '{"expenses": true}'::jsonb, updated_at = now();

grant execute on function
  public.write_stock_out(text, text, date, numeric, text, text),
  public.fix_stock_out(text, numeric, text, date),
  public.remove_stock_out(text),
  public.restore_stock_out(text),
  public.get_restaurant_stock_out(date)
  to authenticated;

revoke execute on function public.stock_out_apply(text, integer) from anon, authenticated, public;
