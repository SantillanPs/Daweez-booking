-- **Airbnb inquiries reach the front desk** (Sebastian, 2026-12-02: "someone has inquiries, and it's not accessible
-- unless you open airbnb"). Airbnb gives no messaging to anyone but its partners, but it emails the hotel Gmail for
-- every inquiry and message. A script in that Gmail hands each one to the edge function `airbnb-mail`, which reads
-- it and leaves a request here like the website's and Messenger's. The desk still answers on Airbnb (the
-- `channel_thread` link): a booking made there arrives by the calendar link, so the request books nothing.

alter table public.booking_requests drop constraint if exists booking_requests_source_check;
alter table public.booking_requests add constraint booking_requests_source_check
  check (source = any (array['whatsapp', 'website', 'messenger', 'airbnb']));

-- The conversation on Airbnb, so the desk can open it to reply, and whether the guest only asked or asked to book
-- (a request to book must be answered within 24 hours, or Airbnb turns it down and counts it against the host).
alter table public.booking_requests add column if not exists channel_thread text;
alter table public.booking_requests add column if not exists channel_kind text
  check (channel_kind is null or channel_kind in ('inquiry', 'request'));
-- One open request per Airbnb conversation: a guest's next message updates it instead of adding another.
alter table public.booking_requests add column if not exists thread_key text;
create unique index if not exists booking_requests_open_thread
  on public.booking_requests (thread_key) where status = 'open' and thread_key is not null;

-- The key the Gmail script sends. Only the edge function (service key) and the signed-in desk can read it.
insert into public.app_settings (key, value)
values ('airbnb_mail', jsonb_build_object('key', encode(extensions.gen_random_bytes(18), 'hex')))
on conflict (key) do nothing;
