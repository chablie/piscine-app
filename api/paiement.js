// Fonction serverless Vercel : POST /api/paiement
// Trois points d'entrée :
//   - creer-lien-paiement : lien de paiement Stripe envoyé après acceptation
//     (propriétaire/admin uniquement).
//   - annuler : un client annule SA réservation. Le barème est appliqué ici et
//     le remboursement part aussitôt si elle était payée.
//   - rembourser : remboursement (total ou partiel) d'une réservation déjà
//     payée, à l'initiative de la propriétaire. Protégé par
//     session (propriétaire/admin uniquement) car c'est un mouvement d'argent réel.

import { selectUn, upsert } from '../lib/supabaseAdmin.js';
import { sessionDepuisRequete, signerSession } from '../lib/session.js';
import { calculerPenalite } from '../lib/tarifs.js';
import { alerterRemboursementEchoue } from '../lib/messagerie.js';

const SITE_URL = "https://mypiscineprivee.com";

async function lireReservation(ref) {
  const row = await selectUn('reservations', 'ref', ref, 'data');
  return row ? row.data : null;
}

async function ecrireReservation(ref, data) {
  await upsert('reservations', {
    ref, data,
    date: data.date, email: data.email, statut: data.statut || 'en_attente',
    updated_at: new Date().toISOString(),
  });
}

// Rembourse sur Stripe. `cle` empêche un double remboursement si la même demande
// part deux fois (double clic, coupure réseau).
async function rembourserStripe(paymentIntentId, montant, cle, headers) {
  const rep = await fetch('https://api.stripe.com/v1/refunds', {
    method: 'POST', headers: { ...headers, 'Idempotency-Key': cle },
    body: new URLSearchParams({ payment_intent: paymentIntentId, amount: String(Math.round(montant * 100)) }),
  });
  const d = await rep.json();
  if (!rep.ok) { console.error('Erreur Stripe (refund):', d); throw new Error(d.error?.message || 'Erreur Stripe (remboursement)'); }
  return d.id;
}

// Note le remboursement en repartant de la réservation À JOUR : elle a pu
// changer pendant l'appel à Stripe.
async function noterRemboursement(ref, secours, montant, refundId) {
  const r = (await lireReservation(ref)) || secours;
  const data = {
    ...r,
    paiement: { ...r.paiement, rembourse: true, montantRembourseStripe: montant, dateRemboursement: new Date().toISOString(), refundId },
  };
  delete data.paiement.remboursementEchoue;
  await ecrireReservation(ref, data);
  return data;
}

function montantAregler(r) {
  const total = Number(r.totalGeneral ?? r.prix ?? 0);
  return r.modePaiement === 'especes' ? Number(r.acompte ?? +(total * 0.20).toFixed(2)) : total;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Méthode non autorisée' });

  const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY;
  if (!STRIPE_SECRET_KEY) return res.status(500).json({ error: 'Configuration serveur manquante (clé Stripe)' });

  const stripeHeaders = { Authorization: `Bearer ${STRIPE_SECRET_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' };
  const { action, ref } = req.body || {};
  if (typeof ref !== 'string' || !ref) return res.status(400).json({ error: 'Paramètre manquant (ref requis)' });

  try {
    const SESSION_SECRET = process.env.SESSION_SECRET;
    if (!SESSION_SECRET) return res.status(500).json({ error: 'Configuration serveur manquante' });
    const roles = action === 'annuler' ? ['locataire'] : ['proprio', 'admin'];
    const session = sessionDepuisRequete(req, roles, SESSION_SECRET);
    if (!session) return res.status(401).json({ error: 'Non authentifié' });

    const r = await lireReservation(ref);
    if (!r) return res.status(404).json({ error: 'Réservation introuvable' });

    // ── creer-lien-paiement : lien de paiement envoyé après acceptation ──
    if (action === 'creer-lien-paiement') {
      if (r.paiement?.statut === 'paye') return res.status(409).json({ error: 'Cette réservation est déjà payée.' });
      const montant = montantAregler(r);
      if (!montant || montant <= 0) return res.status(400).json({ error: 'Montant invalide' });
      const centimes = Math.round(montant * 100);
      const libelle = r.modePaiement === 'especes' ? `Acompte réservation piscine ${ref} (solde sur place)` : `Réservation piscine ${ref}`;
      const prixBody = new URLSearchParams({ currency: 'eur', unit_amount: String(centimes), 'product_data[name]': libelle });
      const prixRep = await fetch('https://api.stripe.com/v1/prices', { method: 'POST', headers: stripeHeaders, body: prixBody });
      const prix = await prixRep.json();
      if (!prixRep.ok) { console.error('Erreur Stripe (price):', prix); return res.status(502).json({ error: prix.error?.message || 'Erreur Stripe (prix)' }); }
      // Jeton de reconnexion automatique : le paiement se fait souvent depuis un
      // lien reçu par email (autre appareil, session déjà expirée). Sans ce jeton,
      // le locataire retombe sur "Mes réservations" déconnecté et doit se
      // ré-authentifier juste après avoir payé. Le jeton est à courte durée de
      // vie (30 min, largement suffisant pour aller-retour Stripe) et ne fait que
      // rétablir SA propre session — même niveau de sécurité qu'un lien de
      // réinitialisation de mot de passe.
      let urlJeton = "";
      if (SESSION_SECRET && r.email) {
        const jeton = signerSession({ role: "paiement-retour", email: r.email, ref, exp: Date.now() + 30 * 60 * 1000 }, SESSION_SECRET);
        urlJeton = `&jeton=${encodeURIComponent(jeton)}`;
      } else {
        console.error("SESSION_SECRET manquant ou email absent : reconnexion automatique après paiement désactivée pour", ref);
      }
      const lienBody = new URLSearchParams({
        'line_items[0][price]': prix.id, 'line_items[0][quantity]': '1', 'metadata[ref]': ref,
        'after_completion[type]': 'redirect', 'after_completion[redirect][url]': `${SITE_URL}/?paiement=succes&ref=${encodeURIComponent(ref)}${urlJeton}`,
      });
      const lienRep = await fetch('https://api.stripe.com/v1/payment_links', { method: 'POST', headers: stripeHeaders, body: lienBody });
      const lien = await lienRep.json();
      if (!lienRep.ok) { console.error('Erreur Stripe (payment_link):', lien); return res.status(502).json({ error: lien.error?.message || 'Erreur Stripe (lien)' }); }
      return res.status(200).json({ url: lien.url, montant, lienId: lien.id });
    }

    // ── annuler : par le client, avec remboursement selon le barème ──
    if (action === 'annuler') {
      if ((r.email || '').trim().toLowerCase() !== session.email) return res.status(404).json({ error: 'Réservation introuvable' });
      if (!['en_attente', 'acceptee'].includes(r.statut)) return res.status(409).json({ error: "Cette réservation ne peut plus être annulée." });
      const pen = calculerPenalite(r);
      if (pen.impossible) return res.status(409).json({ error: pen.label });
      const motif = typeof req.body.motif === 'string' ? req.body.motif.trim().slice(0, 500) : '';

      // Le lien de paiement est coupé d'abord : personne ne doit pouvoir régler
      // une réservation annulée.
      if (!pen.paye && r.paiement?.lienId) {
        const rep = await fetch(`https://api.stripe.com/v1/payment_links/${encodeURIComponent(r.paiement.lienId)}`, {
          method: 'POST', headers: stripeHeaders, body: new URLSearchParams({ active: 'false' }),
        });
        if (!rep.ok) console.error('Désactivation du lien échouée:', ref, rep.status);
      }

      let data = {
        ...r, statut: 'annulee', motifAnnulation: motif || 'Annulation à la demande du locataire', annulationParLocataire: true,
        ...(pen.paye ? { penaliteTaux: pen.taux, montantRetenu: pen.retenu, montantRembourse: pen.rembourse } : {}),
      };
      await ecrireReservation(ref, data);

      if (pen.rembourse > 0 && !r.paiement.rembourse) {
        try {
          if (!r.paiement.paymentIntentId) throw new Error('identifiant de paiement introuvable');
          const refundId = await rembourserStripe(r.paiement.paymentIntentId, pen.rembourse, `annulation-${ref}`, stripeHeaders);
          data = await noterRemboursement(ref, data, pen.rembourse, refundId);
        } catch (e) {
          // L'annulation reste acquise au client : la propriétaire est prévenue
          console.error('Remboursement automatique échoué:', ref, e.message);
          data = { ...data, paiement: { ...data.paiement, remboursementEchoue: true } };
          await ecrireReservation(ref, data).catch(err => console.error('Échec non noté:', ref, err.message));
          await alerterRemboursementEchoue(data).catch(err => console.error('Alerte non envoyée:', ref, err.message));
        }
      }
      return res.status(200).json({ ok: true, reservation: data });
    }

    // ── rembourser : remboursement total ou partiel d'une réservation payée ──
    if (action === 'rembourser') {
      if (r.paiement?.statut !== 'paye') return res.status(400).json({ error: "Cette réservation n'a pas été payée, rien à rembourser." });
      const paymentIntentId = r.paiement?.paymentIntentId;
      if (!paymentIntentId) return res.status(400).json({ error: "Identifiant de paiement introuvable — remboursement à faire manuellement depuis Stripe." });
      if (r.paiement?.rembourse) return res.status(409).json({ error: 'Cette réservation a déjà été remboursée.' });

      const montantPaye = Number(r.paiement.montantPaye ?? r.paiement.montant ?? 0);
      const montantDemande = req.body.montant != null ? Number(req.body.montant) : montantPaye;
      if (!montantDemande || montantDemande <= 0 || montantDemande > montantPaye + 0.01) {
        return res.status(400).json({ error: `Montant de remboursement invalide (entre 0,01 € et ${montantPaye} €).` });
      }
      const refundId = await rembourserStripe(paymentIntentId, montantDemande, `remboursement-${ref}-${Math.round(montantDemande * 100)}`, stripeHeaders);
      await noterRemboursement(ref, r, montantDemande, refundId);
      return res.status(200).json({ ok: true, montantRembourse: montantDemande, refundId });
    }

    return res.status(400).json({ error: 'Action inconnue' });
  } catch (e) {
    console.error(`Erreur paiement/${action}:`, e);
    return res.status(500).json({ error: e.message || 'Erreur serveur' });
  }
}
