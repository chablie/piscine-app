// Librairie partagée : requêtes Supabase authentifiées par la clé service_role.
// Cette clé contourne totalement le RLS — elle ne doit JAMAIS être envoyée au navigateur.
// Utilisée uniquement par les fonctions serverless, après vérification d'une session.

const SUPABASE_URL = "https://tfklwizeioivhpnmhryp.supabase.co";

function headers() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY manquante');
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
  };
}

export async function selectUn(table, colonne, valeur, select = '*') {
  const rep = await fetch(
    `${SUPABASE_URL}/rest/v1/${table}?${colonne}=eq.${encodeURIComponent(valeur)}&select=${encodeURIComponent(select)}`,
    { headers: headers() }
  );
  if (!rep.ok) throw new Error(`selectUn ${table} : ${rep.status}`);
  const rows = await rep.json();
  return rows[0] || null;
}

// Sélectionne plusieurs lignes selon une égalité simple (colonne = valeur)
export async function selectPlusieurs(table, colonne, valeur, select = '*') {
  const rep = await fetch(
    `${SUPABASE_URL}/rest/v1/${table}?${colonne}=eq.${encodeURIComponent(valeur)}&select=${encodeURIComponent(select)}`,
    { headers: headers() }
  );
  if (!rep.ok) throw new Error(`selectPlusieurs ${table} : ${rep.status}`);
  return await rep.json();
}

// `filtres` : paramètres PostgREST supplémentaires, ex. '&date=gte.2027-01-01'
export async function selectTous(table, select = '*', filtres = '') {
  const rep = await fetch(`${SUPABASE_URL}/rest/v1/${table}?select=${encodeURIComponent(select)}${filtres}`, { headers: headers() });
  if (!rep.ok) throw new Error(`selectTous ${table} : ${rep.status}`);
  return await rep.json();
}

// Marque un code promo comme utilisé, SEULEMENT s'il ne l'était pas déjà
// (atomique côté base). Renvoie false s'il vient d'être utilisé ailleurs.
export async function consommerCodePromo(code, data) {
  const rep = await fetch(`${SUPABASE_URL}/rest/v1/codes_promo?code=eq.${encodeURIComponent(code)}&data->>utilise=eq.false`, {
    method: 'PATCH',
    headers: { ...headers(), Prefer: 'return=representation' },
    body: JSON.stringify({ data: { ...data, utilise: true } }),
  });
  if (!rep.ok) throw new Error(`consommerCodePromo : ${rep.status}`);
  return (await rep.json()).length === 1;
}

export async function upsert(table, ligne) {
  const rep = await fetch(`${SUPABASE_URL}/rest/v1/${table}`, {
    method: 'POST',
    headers: { ...headers(), Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(ligne),
  });
  if (!rep.ok) throw new Error(`upsert ${table} : ${rep.status} ${await rep.text()}`);
  return true;
}

// Insère une ligne SANS jamais écraser l'existant. Renvoie true si elle a été
// créée, false si la clé existait déjà (opération atomique côté base).
export async function insererSiAbsent(table, ligne) {
  const rep = await fetch(`${SUPABASE_URL}/rest/v1/${table}`, {
    method: 'POST',
    headers: { ...headers(), Prefer: 'return=minimal' },
    body: JSON.stringify(ligne),
  });
  if (rep.status === 409) return false;
  if (!rep.ok) throw new Error(`insererSiAbsent ${table} : ${rep.status} ${await rep.text()}`);
  return true;
}

// Efface les compteurs d'essais de plus de 48h (voir prendreEssai, lib/messagerie.js)
// et les échecs de connexion de plus de 30 jours (politique de confidentialité)
export async function purgerEssais() {
  for (const [motif, heures] of [['essai:*', 48], ['*', 30 * 24]]) {
    const limite = new Date(Date.now() - heures * 3600 * 1000).toISOString();
    const rep = await fetch(
      `${SUPABASE_URL}/rest/v1/tentatives_connexion?id=like.${motif}&updated_at=lt.${encodeURIComponent(limite)}`,
      { method: 'DELETE', headers: headers() }
    );
    if (!rep.ok) throw new Error(`purgerEssais : ${rep.status}`);
  }
  // Emails laissés pour être prévenu de l'ouverture : un an au maximum
  const unAn = new Date(Date.now() - 365 * 86400e3).toISOString();
  const rep = await fetch(`${SUPABASE_URL}/rest/v1/alertes_ouverture?cree_le=lt.${encodeURIComponent(unAn)}`, { method: 'DELETE', headers: headers() });
  if (!rep.ok) throw new Error(`purge alertes_ouverture : ${rep.status}`);
}

// Appelle une fonction Postgres (RPC) via PostgREST. Sert notamment au compteur
// de factures atomique (attribuer_numero_facture), garanti sans doublon.
export async function rpc(fonction, params = {}) {
  const rep = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fonction}`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify(params),
  });
  if (!rep.ok) throw new Error(`rpc ${fonction} : ${rep.status} ${await rep.text()}`);
  return await rep.json();
}

export async function supprimerUn(table, colonne, valeur) {
  const rep = await fetch(
    `${SUPABASE_URL}/rest/v1/${table}?${colonne}=eq.${encodeURIComponent(valeur)}`,
    { method: 'DELETE', headers: headers() }
  );
  if (!rep.ok) throw new Error(`supprimerUn ${table} : ${rep.status}`);
  return true;
}

export async function supprimerTout(table, colonneCle) {
  const rep = await fetch(
    `${SUPABASE_URL}/rest/v1/${table}?${colonneCle}=neq.__never__`,
    { method: 'DELETE', headers: headers() }
  );
  if (!rep.ok) throw new Error(`supprimerTout ${table} : ${rep.status}`);
  return true;
}
