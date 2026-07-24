-- ============================================================================
--  Numérotation légale des factures — compteur séquentiel atomique PAR ANNÉE
-- ----------------------------------------------------------------------------
--  Format : FA<année>-<chrono 4 chiffres>, ex. FA2026-0001, FA2026-0002…
--  Le compteur repart à 0001 chaque 1er janvier (chaque année = une série
--  distincte, ce qui est conforme : la suite reste continue au sein de l'année,
--  sans trou ni doublon, art. 242 nonies A du CGI). L'incrément est atomique :
--  deux paiements simultanés obtiennent toujours deux numéros distincts.
--
--  À exécuter une fois dans l'éditeur SQL de Supabase.
-- ============================================================================

-- 1. Table compteur : une ligne par année.
create table if not exists public.compteur_factures (
  annee          integer primary key,
  dernier_numero integer not null default 0
);

-- 2. Fonction d'attribution : incrémente le compteur de l'année demandée et
--    renvoie le nouveau numéro (crée la ligne de l'année au 1er appel).
--    SECURITY DEFINER : s'exécute avec les droits du propriétaire, donc
--    utilisable même quand le RLS bloque l'accès direct à la table.
create or replace function public.attribuer_numero_facture(p_annee integer)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  nouveau integer;
begin
  insert into public.compteur_factures (annee, dernier_numero)
       values (p_annee, 1)
  on conflict (annee) do update
       set dernier_numero = public.compteur_factures.dernier_numero + 1
  returning dernier_numero into nouveau;
  return nouveau;
end;
$$;

-- 3. Sécurité : personne ne touche la table directement depuis le navigateur.
alter table public.compteur_factures enable row level security;
-- (aucune policy = aucun accès via la clé anon ; seuls la clé service_role
--  utilisée par le webhook serveur et la fonction SECURITY DEFINER y accèdent.)

-- 4. Droit d'exécution de la fonction pour le rôle serveur.
grant execute on function public.attribuer_numero_facture(integer) to service_role;

-- ----------------------------------------------------------------------------
--  Pour REPARTIR d'un numéro précis sur une année donnée (ex. tu as déjà émis
--  12 factures en 2026 par un autre moyen) :
--    insert into public.compteur_factures (annee, dernier_numero)
--    values (2026, 12)
--    on conflict (annee) do update set dernier_numero = 12;
--  La prochaine facture 2026 portera alors le numéro FA2026-0013.
-- ----------------------------------------------------------------------------
