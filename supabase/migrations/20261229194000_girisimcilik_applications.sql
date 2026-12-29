-- Kulüp etkinlik başvuruları. Kişisel alanlar sunucuda AES-256-GCM ile şifrelenip encrypted_payload içine yazılır.
create table public.girisimcilik_applications (
  id uuid primary key,
  event text not null check (event in ('mindon', 'beeyond')),
  status text not null,
  created_at timestamptz not null,
  updated_at timestamptz,
  encrypted_payload text not null
);
create index girisimcilik_applications_created_at_idx on public.girisimcilik_applications (created_at desc);

-- Yalnızca site sunucusu (service_role) erişir. Politika yok: anon ve authenticated hiçbir satır göremez.
alter table public.girisimcilik_applications enable row level security;
revoke all on public.girisimcilik_applications from public, anon, authenticated;
grant select, insert, update, delete on public.girisimcilik_applications to service_role;
