-- « Prévenez-moi de l'ouverture » : emails laissés par les visiteurs.
-- Lisible et modifiable par le serveur uniquement (service_role).
create table if not exists public.alertes_ouverture (
  email text primary key check (char_length(email) <= 120),
  cree_le timestamptz not null default now()
);
alter table public.alertes_ouverture enable row level security;
revoke all on public.alertes_ouverture from public, anon, authenticated;
grant select, insert, delete on public.alertes_ouverture to service_role;
