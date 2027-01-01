// Fonction serverless Vercel : POST /api/donnees
// Seul point de LECTURE des données personnelles (réservations, comptes, notes,
// codes promo) : la base les refuse à la clé publique du navigateur.
//   - charger : propriétaire/admin → tout ; client connecté → ses réservations ;
//     visiteur → rien de personnel. Hors propriétaire, les créneaux déjà pris
//     sont ajoutés avec la date et les heures seulement.
//   - code-promo : vérifie UN code saisi par le client.
//   - compte-existe : indique si un email a déjà un compte (à l'inscription).
//   - prevenir : un visiteur laisse son email pour être prévenu de l'ouverture.
//   - alertes / alerte-retirer / alertes-envoyer : liste de ces emails, réservée à
//     la gestion. Un seul message est envoyé, puis l'adresse est effacée.

import { sessionActive } from '../lib/session.js';
import { selectUn, selectTous, insererSiAbsent, supprimerUn } from '../lib/supabaseAdmin.js';
import { lireCodePromo } from '../lib/reservationClient.js';
import { prendreEssai, adresseIp, envoyerEmailResend, emailOuverture } from '../lib/messagerie.js';

// Envois par appel : la page rappelle la fonction tant qu'il reste des adresses
const ALERTES_PAR_APPEL = 10;

const parCle = (lignes, cle) => Object.fromEntries(lignes.map(l => [l[cle], l.data]));

async function creneauxPris(refsConnues) {
  const aujourdhui = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
  const lignes = await selectTous('reservations', 'ref,date,heureDebut:data->heureDebut,heureFin:data->heureFin',
    `&date=gte.${aujourdhui}&data->paiement->>statut=eq.paye&statut=not.in.(annulee,refusee)`);
  return lignes.filter(l => !refsConnues.has(l.ref)).map((l, i) => ({
    ref: `OCCUPE-${i}`, date: l.date, heureDebut: l.heureDebut, heureFin: l.heureFin, paiement: { statut: 'paye' },
  }));
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Méthode non autorisée' });
  const SESSION_SECRET = process.env.SESSION_SECRET;
  if (!SESSION_SECRET) return res.status(500).json({ error: 'Configuration serveur manquante' });
  res.setHeader('Cache-Control', 'no-store');
  const { action } = req.body || {};

  try {
    if (action === 'charger') {
      const session = await sessionActive(req, ['admin', 'proprio', 'locataire'], SESSION_SECRET);

      if (session && session.role !== 'locataire') {
        const [resas, comptes, codes, notes] = await Promise.all([
          selectTous('reservations', 'data', '&order=created_at.asc'), selectTous('comptes', 'email,data'),
          selectTous('codes_promo', 'code,data'), selectTous('notes_locataires', 'reservation_ref,data'),
        ]);
        return res.status(200).json({
          pour: 'gestion', reservations: resas.map(l => l.data),
          comptes: parCle(comptes, 'email'), codesPromo: parCle(codes, 'code'), notes: parCle(notes, 'reservation_ref'),
        });
      }

      let miennes = [], comptes = {}, notes = {};
      if (session) {
        const compte = (await selectUn('comptes', 'email', session.email, 'data'))?.data;
        if (compte) {
          comptes = { [session.email]: compte };
          miennes = (await selectTous('reservations', 'data', `&email=eq.${encodeURIComponent(session.email)}&order=created_at.asc`)).map(l => l.data);
          // Email pas encore confirmé : les réservations plus anciennes que le
          // compte peuvent appartenir à quelqu'un d'autre, on ne les montre pas.
          if (compte.emailVerifie === false && compte.creeLe) miennes = miennes.filter(r => r.demandeISO >= compte.creeLe);
          const refs = new Set(miennes.map(r => r.ref));
          if (refs.size) notes = parCle((await selectTous('notes_locataires', 'reservation_ref,data')).filter(n => refs.has(n.reservation_ref)), 'reservation_ref');
        }
      }
      const pris = await creneauxPris(new Set(miennes.map(r => r.ref)));
      return res.status(200).json({ pour: session ? session.email : 'public', reservations: [...miennes, ...pris], comptes, codesPromo: {}, notes });
    }

    if (action === 'code-promo') {
      if (!(await prendreEssai('code-promo', adresseIp(req), 20))) return res.status(429).json({ error: 'Trop de tentatives. Réessayez dans une heure.' });
      const { statut, taux } = await lireCodePromo(req.body.code);
      return res.status(200).json({ statut, taux });
    }

    if (action === 'compte-existe') {
      if (!(await prendreEssai('compte-existe', adresseIp(req), 30))) return res.status(429).json({ error: 'Trop de tentatives. Réessayez dans une heure.' });
      const email = String(req.body.email || '').trim().toLowerCase();
      return res.status(200).json({ existe: !!(await selectUn('comptes', 'email', email, 'email')) });
    }

    if (action === 'prevenir') {
      const email = String(req.body.email || '').trim().toLowerCase();
      if (email.length > 120 || !/^[^\s@<>"',;:]+@[^\s@<>"',;:]+\.[a-z]{2,}$/.test(email)) return res.status(400).json({ error: 'Cette adresse email semble incorrecte. Vérifiez-la.' });
      if (!(await prendreEssai('prevenir', adresseIp(req), 5))) return res.status(429).json({ error: 'Trop de demandes. Réessayez dans une heure.' });
      // Même réponse si l'adresse est déjà inscrite : rien n'est révélé
      await insererSiAbsent('alertes_ouverture', { email });
      return res.status(200).json({ ok: true });
    }

    if (['alertes', 'alerte-retirer', 'alertes-envoyer'].includes(action)) {
      if (!(await sessionActive(req, ['admin', 'proprio'], SESSION_SECRET))) return res.status(401).json({ error: 'Connexion requise' });
      const lister = () => selectTous('alertes_ouverture', 'email,cree_le', '&order=cree_le.asc');
      let erreur;
      if (action === 'alerte-retirer') await supprimerUn('alertes_ouverture', 'email', String(req.body.email || ''));
      if (action === 'alertes-envoyer') {
        const [config, annonce] = await Promise.all([selectUn('config', 'id', 1, 'mode_maintenance'), selectUn('annonce', 'id', 1, 'ouvert:data->ouvert')]);
        if (config?.mode_maintenance || annonce?.ouvert !== true) return res.status(409).json({ error: "Ouvrez d'abord le site et l'annonce." });
        for (const { email } of (await lister()).slice(0, ALERTES_PAR_APPEL)) {
          try {
            await envoyerEmailResend(email, 'La piscine est ouverte aux réservations', emailOuverture());
          } catch (e) {
            console.error('alertes-envoyer :', e.message);
            erreur = "L'envoi s'est arrêté (limite quotidienne d'emails ou adresse refusée). Les adresses restantes sont conservées : réessayez demain, ou retirez la première de la liste.";
            break;
          }
          await supprimerUn('alertes_ouverture', 'email', email);
        }
      }
      return res.status(200).json({ alertes: await lister(), erreur });
    }

    return res.status(400).json({ error: 'Action inconnue' });
  } catch (e) {
    console.error(`Erreur donnees/${action}:`, e);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
}
