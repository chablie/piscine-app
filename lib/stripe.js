// Librairie partagée : opérations Stripe communes à api/paiement.js,
// api/stripe-webhook.js et api/rappels-edl.js.

async function appel(chemin, corps, cle) {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) throw new Error('STRIPE_SECRET_KEY manquante');
  const rep = await fetch(`https://api.stripe.com/v1/${chemin}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secret}`, 'Content-Type': 'application/x-www-form-urlencoded',
      ...(cle ? { 'Idempotency-Key': cle } : {}),
    },
    body: new URLSearchParams(corps),
  });
  const d = await rep.json().catch(() => ({}));
  if (!rep.ok) { console.error('Erreur Stripe:', chemin, d); throw new Error(d.error?.message || 'Erreur Stripe'); }
  return d;
}

// Rembourse. `cle` empêche un double remboursement si la même demande part deux
// fois (double clic, coupure réseau).
export async function rembourserStripe(paymentIntentId, montant, cle) {
  return (await appel('refunds', { payment_intent: paymentIntentId, amount: String(Math.round(montant * 100)) }, cle)).id;
}

// Coupe un lien de paiement : personne ne doit pouvoir régler une réservation
// annulée. Un échec n'est pas bloquant, le webhook rembourse en dernier recours.
export async function couperLien(lienId) {
  if (!lienId) return;
  await appel(`payment_links/${encodeURIComponent(lienId)}`, { active: 'false' })
    .catch(e => console.error('Désactivation du lien échouée:', lienId, e.message));
}
