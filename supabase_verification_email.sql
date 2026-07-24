-- Table des jetons de vérification d'email (inscription locataire)
-- Chaque jeton est à usage unique et expire au bout de 48h.
create table if not exists verification_email (
  token text primary key,
  email text not null,
  expire_le timestamptz not null,
  cree_le timestamptz default now()
);

-- Marqueur de vérification sur le compte : on l'ajoute dans le JSON `data` du
-- compte (data.emailVerifie = true), donc pas de colonne supplémentaire ici.

alter table verification_email enable row level security;
-- Aucune policy publique : accessible uniquement via la clé service_role (serveur).
