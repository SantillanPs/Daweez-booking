-- What the staff use and in what order (Sebastian, 2026-12-01: "so that I can know what features are
-- worthless to them and which are useful"). The app writes a row for each screen opened and each
-- button tapped (`utils/usage.ts`); nothing in the app reads it back. `device` is a random id kept on
-- the tablet, `visit` one page load, so a visit's rows in order are one stretch of work.
create table if not exists public.usage_events (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  device text not null,
  visit text not null,
  kind text not null check (kind in ('screen', 'tap')),
  screen text not null,
  target text
);

create index if not exists usage_events_at_idx on public.usage_events (at);

alter table public.usage_events enable row level security;

-- Write only: the staff tablets add rows, they never read or change them (the owner reads them in
-- the dashboard). anon gets nothing, so the guests' website records nothing.
create policy usage_events_insert on public.usage_events for insert to authenticated with check (true);
grant insert on public.usage_events to authenticated;
