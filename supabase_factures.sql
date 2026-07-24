-- ============================================================================
--  Numérotation légale des factures — compteur séquentiel atomique
-- ----------------------------------------------------------------------------
--  Une facture doit porter un numéro basé sur une séquence CONTINUE, sans trou
--  ni doublon (art. 242 nonies A du CGI). On stocke un compteur unique et on
--  l'incrémente de façon atomique via une fonction : même si deux paiements
--  arrivent exactement au même instant, chacun obtient un numéro distinct.
--
--  À exécuter une fois dans l'éditeur SQL de Supabase.
-- ============================================================================

-- 1. Table compteur : une seule ligne (id = 1), verrouillée par la contrainte.
create table if not exists public.compteur_factures (
  id             integer primary key default 1,
  dernier_numero integer not null default 0,
  constraint compteur_ligne_unique check (id = 1)
);

-- Initialise la ligne unique si elle n'existe pas encore.
insert into public.compteur_factures (id, dernier_numero)
values (1, 0)
on conflict (id) do nothing;

-- 2. Fonction d'attribution : incrémente et renvoie le nouveau numéro.
--    SECURITY DEFINER : s'exécute avec les droits du propriétaire, donc
--    utilisable même si le RLS bloque l'accès direct à la table.
create or replace function public.attribuer_numero_facture()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  nouveau integer;
begin
  update public.compteur_factures
     set dernier_numero = dernier_numero + 1
   where id = 1
  returning dernier_numero into nouveau;
  return nouveau;
end;
$$;

-- 3. Sécurité : personne ne touche la table directement depuis le navigateur.
alter table public.compteur_factures enable row level security;
-- (aucune policy = aucun accès via la clé anon ; seule la clé service_role,
--  utilisée par le webhook serveur, et la fonction SECURITY DEFINER y accèdent.)

-- 4. Droit d'exécution de la fonction pour le rôle serveur.
grant execute on function public.attribuer_numero_facture() to service_role;

-- ----------------------------------------------------------------------------
--  Pour REPARTIR d'un numéro précis (ex. tu as déjà émis 12 factures ailleurs) :
--    update public.compteur_factures set dernier_numero = 12 where id = 1;
--  La prochaine facture portera alors le numéro 13.
-- ----------------------------------------------------------------------------
