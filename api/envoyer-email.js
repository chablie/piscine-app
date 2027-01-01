// Fonction serverless Vercel : POST /api/envoyer-email
// Deux usages, tous deux réservés à une personne connectée :
//   - { type, ref } : notification liée à une réservation. Le serveur relit la
//     réservation en base et rédige lui-même le message (client ou propriétaire).
//   - { destinataire, sujet, html } : email libre, propriétaire/admin UNIQUEMENT.

import { sessionDepuisRequete, sessionActive } from '../lib/session.js';
import { selectUn } from '../lib/supabaseAdmin.js';
import { envoyerEmailResend, envoyerSmsTwilio, construireNotification, prendreEssai } from '../lib/messagerie.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Méthode non autorisée' });
  const SESSION_SECRET = process.env.SESSION_SECRET;
  if (!SESSION_SECRET) return res.status(500).json({ error: 'Configuration serveur manquante' });

  const { type, ref, destinataire, sujet, html } = req.body || {};
  try {
    if (type) {
      const session = await sessionActive(req, ['proprio', 'admin', 'locataire'], SESSION_SECRET);
      if (!session) return res.status(401).json({ error: 'Non authentifié' });
      if (typeof ref !== 'string') return res.status(400).json({ error: 'Référence manquante' });
      const r = (await selectUn('reservations', 'ref', ref, 'data'))?.data;
      const aLui = r && (r.email || '').trim().toLowerCase() === session.email;
      if (!r || (session.role === 'locataire' && !aLui)) return res.status(404).json({ error: 'Réservation introuvable' });
      const notif = construireNotification(type, r);
      if (!notif) return res.status(400).json({ error: 'Notification impossible pour cette réservation' });
      if (!(await prendreEssai('notif', `${type}:${ref}`, 2)) || !(await prendreEssai('notif-compte', r.email, 10))) {
        return res.status(429).json({ error: 'Trop de messages envoyés. Réessayez plus tard.' });
      }
      // Email et SMS sont indépendants : l'échec de l'un n'empêche pas l'autre
      const [email, sms] = await Promise.allSettled([
        envoyerEmailResend(notif.email.a, notif.email.sujet, notif.email.html),
        notif.sms ? envoyerSmsTwilio(notif.sms.a, notif.sms.message) : Promise.resolve(null),
      ]);
      for (const x of [email, sms]) if (x.status === 'rejected') console.error(`Notification ${type} ${ref}:`, x.reason?.message);
      if (email.status === 'rejected') return res.status(502).json({ error: "Erreur lors de l'envoi" });
      return res.status(200).json({ success: true });
    }

    if (!sessionDepuisRequete(req, ['proprio', 'admin'], SESSION_SECRET)) return res.status(401).json({ error: 'Non authentifié' });
    if (typeof destinataire !== 'string' || !destinataire || !sujet || !html) {
      return res.status(400).json({ error: 'Paramètres manquants (destinataire, sujet, html requis)' });
    }
    const id = await envoyerEmailResend(destinataire, sujet, html);
    return res.status(200).json({ success: true, id });
  } catch (e) {
    console.error('Erreur envoi email:', e.message);
    return res.status(500).json({ error: "Erreur serveur lors de l'envoi" });
  }
}
