// Fonction serverless Vercel : POST /api/envoyer-sms
// Envoie un SMS libre via Twilio. Réservé à la propriétaire / l'admin connecté(e)
// (ex : invitation à payer). Les codes de vérification passent par /api/auth et
// les alertes à la propriétaire par /api/envoyer-email.

import { sessionDepuisRequete } from '../lib/session.js';
import { envoyerSmsTwilio } from '../lib/messagerie.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Méthode non autorisée' });
  const SESSION_SECRET = process.env.SESSION_SECRET;
  if (!SESSION_SECRET) return res.status(500).json({ error: 'Configuration serveur manquante' });
  if (!sessionDepuisRequete(req, ['proprio', 'admin'], SESSION_SECRET)) return res.status(401).json({ error: 'Non authentifié' });

  const { destinataire, message } = req.body || {};
  if (typeof destinataire !== 'string' || !destinataire || !message) {
    return res.status(400).json({ error: 'Paramètres manquants (destinataire, message requis)' });
  }
  try {
    const sid = await envoyerSmsTwilio(destinataire, message);
    return res.status(200).json({ success: true, sid });
  } catch (e) {
    console.error('Erreur envoi SMS:', e.message);
    return res.status(500).json({ error: "Erreur serveur lors de l'envoi du SMS" });
  }
}
