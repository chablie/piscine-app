// Fonction serverless Vercel : POST /api/sauvegarder-reservation
// Point de passage unique pour créer/modifier une réservation, quel que soit
// qui agit :
//   - Un locataire connecté peut CRÉER sa propre demande : le serveur recalcule
//     lui-même le prix (lib/tarifs.js). Ensuite il ne peut qu'ajouter ses états
//     des lieux et son avis (lib/reservationClient.js). Tout le reste (prix,
//     statut, paiement…) est ignoré. L'annulation passe par /api/paiement.
//   - Le propriétaire/admin peut modifier N'IMPORTE QUELLE réservation
//     (acceptation, refus, annulation, remboursement...).
// Sans session valide correspondant à ces règles, la requête est rejetée.

import { sessionDepuisRequete } from '../lib/session.js';
import { selectUn, upsert, insererSiAbsent, consommerCodePromo, rpc } from '../lib/supabaseAdmin.js';
import { nouvelleDemande, completerParClient } from '../lib/reservationClient.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Méthode non autorisée' });

  const SESSION_SECRET = process.env.SESSION_SECRET;
  if (!SESSION_SECRET) return res.status(500).json({ error: 'Configuration serveur manquante' });

  let { reservation } = req.body || {};
  if (!reservation || typeof reservation.ref !== 'string' || !reservation.ref) return res.status(400).json({ error: 'Réservation invalide' });

  const session = sessionDepuisRequete(req, ['proprio', 'admin', 'locataire'], SESSION_SECRET);
  if (!session) return res.status(401).json({ error: 'Non authentifié' });

  try {
    const existante = await selectUn('reservations', 'ref', reservation.ref, 'data');

    if (session.role === 'proprio' || session.role === 'admin') {
      // Le propriétaire/admin peut tout modifier
    } else {
      if (!existante) {
        const { erreur, demande, promo } = await nouvelleDemande(reservation, session.email);
        if (erreur) return res.status(400).json({ error: erreur });
        if (promo && !(await consommerCodePromo(promo.code, promo.data))) {
          return res.status(400).json({ error: "Ce code promo vient d'être utilisé. Retirez-le pour continuer." });
        }
        let creee = false;
        try {
          creee = await insererSiAbsent('reservations', {
            ref: demande.ref, data: demande, date: demande.date, email: demande.email, statut: demande.statut, updated_at: new Date().toISOString(),
          });
        } finally {
          if (!creee && promo) await upsert('codes_promo', { code: promo.code, data: promo.data }).catch(e => console.error('Code promo non rendu:', e.message));
        }
        if (!creee) return res.status(409).json({ error: 'Cette demande existe déjà. Rechargez la page.' });
        return res.status(200).json({ ok: true, numeroFacture: null, reservation: demande });
      }
      if ((existante.data.email || '').trim().toLowerCase() !== session.email) {
        return res.status(403).json({ error: 'Cette réservation ne vous appartient pas' });
      }
      reservation = completerParClient(existante.data, reservation);
    }

    // ── Filet de secours : numéro de facture ──
    // Le numéro est normalement attribué par le webhook Stripe au paiement.
    // Mais si le webhook a échoué (script SQL pas encore exécuté à ce moment-là,
    // erreur réseau…), la réservation reste payée SANS numéro. On le rattrape ici :
    // dès qu'une réservation payée sans numéro repasse par le serveur, on lui en
    // attribue un. L'attribution reste côté serveur (le client ne peut jamais
    // fabriquer ou imposer un numéro), à partir de la donnée en base pour éviter
    // qu'un client trafique le statut de paiement.
    const donneeSource = existante?.data || reservation;
    const estPayeeEnBase = donneeSource?.paiement?.statut === 'paye';
    const dejaNumerotee = !!donneeSource?.numeroFacture;
    let numeroAttribue = null, dateFactureAttribuee = null;
    if (estPayeeEnBase && !dejaNumerotee) {
      try {
        const annee = new Date().getFullYear();
        const seq = await rpc('attribuer_numero_facture', { p_annee: annee });
        const n = Array.isArray(seq) ? seq[0] : seq;
        numeroAttribue = 'FA' + annee + '-' + String(n).padStart(4, '0');
        dateFactureAttribuee = donneeSource?.paiement?.datePaiement || new Date().toISOString();
      } catch (e) {
        console.error('Filet de secours numéro de facture échoué pour', reservation.ref, e);
      }
    }

    // On repart TOUJOURS de la donnée reçue, mais on force le numéro de facture
    // à sa valeur en base (ou nouvellement attribuée) : le client ne peut ni le
    // changer, ni l'effacer.
    const donneeFinale = {
      ...reservation,
      ...(donneeSource?.numeroFacture ? { numeroFacture: donneeSource.numeroFacture, dateFacture: donneeSource.dateFacture } : {}),
      ...(numeroAttribue ? { numeroFacture: numeroAttribue, dateFacture: dateFactureAttribuee } : {}),
    };

    await upsert('reservations', {
      ref: reservation.ref,
      data: donneeFinale,
      date: reservation.date,
      email: reservation.email,
      statut: reservation.statut || 'en_attente',
      updated_at: new Date().toISOString(),
    });
    return res.status(200).json({ ok: true, numeroFacture: donneeFinale.numeroFacture || null });
  } catch (e) {
    console.error('Erreur sauvegarder-reservation:', e);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
}
