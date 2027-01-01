// Fonction serverless Vercel : POST /api/stripe-webhook
// Reçoit les événements Stripe. Sur "checkout.session.completed" :
//   1. vérifie la signature (STRIPE_WEBHOOK_SECRET)
//   2. marque la réservation comme payée dans Supabase — premier arrivé,
//      premier payé, gagne le créneau (voir statutHeures côté client, qui ne
//      bloque un créneau que pour les réservations effectivement payées)
//   3. annule automatiquement les autres demandes ACCEPTÉES mais non payées
//      qui chevauchent ce même créneau, et prévient leurs auteurs par email
//   4. désactive le lien de paiement pour éviter un double règlement
// Si la réservation n'est plus valable au moment du paiement (annulée, ou créneau
// déjà réglé par un autre client), la somme est remboursée aussitôt.
// L'app se met à jour toute seule grâce à l'abonnement temps réel Supabase.
//
// Utilise la clé service_role (via lib/supabaseAdmin) : depuis la sécurisation
// RLS, la clé publique ne peut plus modifier reservations. Ce webhook, appelé
// uniquement par Stripe après vérification de signature, doit contourner le RLS.

import crypto from 'crypto';
import { selectUn, selectPlusieurs, upsert, rpc } from '../lib/supabaseAdmin.js';
import { rembourserStripe, couperLien } from '../lib/stripe.js';
import { alerterRemboursementEchoue, enveloppe, echapper } from '../lib/messagerie.js';

const TAMPON = 0.5; // 30 minutes, doit rester cohérent avec le calcul côté client (src/App.jsx)

// Deux réservations sont en conflit si elles ne respectent pas entre elles le
// tampon de 30 min (même règle que côté client pour une nouvelle réservation :
// src/App.jsx, tamponsOk). Deux réservations exactement séparées par le tampon
// (ex. 14h-16h puis 16h30-18h) NE sont PAS en conflit — le tampon est partagé.
function seChevauchent(a, b) {
  const aDebut = parseFloat(a.heureDebut), aFin = parseFloat(a.heureFin);
  const bDebut = parseFloat(b.heureDebut), bFin = parseFloat(b.heureFin);
  const separees = (aFin + TAMPON <= bDebut) || (bFin + TAMPON <= aDebut);
  return !separees;
}

// Envoi d'email direct via Resend (le webhook est server-side, il ne peut pas
// réutiliser src/emails.js qui est écrit pour le navigateur)
async function envoyerEmailDirect(destinataire, sujet, html) {
  const RESEND_API_KEY = process.env.RESEND_API_KEY;
  if (!RESEND_API_KEY || !destinataire) return false;
  try {
    const rep = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: 'My Piscine Privée <contact@mypiscineprivee.com>', to: [destinataire], subject: sujet, html }),
    });
    if (!rep.ok) console.error('Erreur Resend (webhook):', await rep.text());
    return rep.ok;
  } catch (e) {
    console.error('Erreur réseau Resend (webhook):', e);
    return false;
  }
}

function formatHeure(h) {
  const n = parseFloat(h);
  const heure = Math.floor(n) % 24;
  const minutes = Math.round((n - Math.floor(n)) * 60);
  return `${heure}h${String(minutes).padStart(2, '0')}`;
}

// Convertit un numéro français saisi localement au format international E.164
function normaliserTelephoneFR(tel) {
  const chiffres = (tel || '').replace(/\D/g, '');
  if (chiffres.startsWith('33') && chiffres.length === 11) return '+' + chiffres;
  if (chiffres.startsWith('0') && chiffres.length === 10) return '+33' + chiffres.slice(1);
  return chiffres ? '+' + chiffres : null;
}

// Informations d'accès envoyées au client dès que son paiement est confirmé :
// itinéraire précis, repères sur place et consignes pratiques.
// Envoyées à la fois par SMS (immédiat, lisible en route) et par email (plus
// complet, facile à retrouver le jour J). Si l'un des deux canaux échoue,
// l'autre assure quand même la transmission de l'information.
const TEXTE_ACCES = [
  "Il faudra prendre la 2eme entrée sur la GAUCHE après le radar, si vous allez en Direction de Briollay-Tierce.",
  "Le GPS va vous emmener à proximité du chemin « Bois SENE », il faut entrer et vous arriverez devant un portail rouge. Si vous ne voyez pas de portail rouge, c'est que vous n'êtes pas au bon endroit !",
  "Il y a un toilette extérieur. La chasse d'eau se trouve au sol. Il faut l'actionner avec le pied pour pomper. Merci de le faire délicatement pour ne pas abîmer la pompe.",
  "Merci également de faire l'état des lieux d'entrée et de sortie. Vous avez les instructions depuis votre téléphone.",
];
const LIEN_PLAN = "https://maps.app.goo.gl/qFNt1Ns2zswQzspc8?g_st=ic";
// Lien vers l'espace locataire "Mon compte" (états des lieux, factures, suivi).
const LIEN_ESPACE_LOCATAIRE = "https://mypiscineprivee.com/";

async function envoyerEmailAcces(r) {
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; background: #faf7f1; padding: 24px;">
      <div style="text-align:center; margin-bottom:18px;">
        <div style="font-family:'Tenor Sans','Gill Sans','Trebuchet MS',Arial,sans-serif; font-weight:400; font-size:24px; color:#0d1a24;">My Piscine Privée</div>
      </div>
      <div style="background:#fff; border-radius:3px; padding:22px;">
        <h2 style="font-family:'Tenor Sans','Gill Sans','Trebuchet MS',Arial,sans-serif; font-weight:400; font-size:24px; line-height:1.25; color:#0d1a24; margin-top:0;">Comment venir à la piscine</h2>
        <p style="color:#0d1a24; font-size:15px;">Bonjour ${r.prenom || ""}, votre réservation <strong>${r.ref}</strong> du <strong>${r.date}</strong> de ${formatHeure(r.heureDebut)} à ${formatHeure(r.heureFin)} est confirmée. Voici tout ce qu'il faut savoir pour nous rejoindre.</p>
        <div style="text-align:center; margin:20px 0;">
          <a href="${LIEN_PLAN}" style="display:inline-block; background:#0d1a24; color:#fff; text-decoration:none; padding:12px 24px; border-radius:3px; font-weight:700;">Ouvrir l'itinéraire</a>
        </div>
        ${TEXTE_ACCES.map(p => `<p style="color:#0d1a24; font-size:15px; line-height:1.6;">${p}</p>`).join("")}
        <div style="text-align:center; margin:22px 0 6px; padding-top:16px; border-top:1px solid #eef4f7;">
          <p style="color:#0d1a24; font-size:15px; margin:0 0 12px;">Retrouvez votre réservation, vos états des lieux et votre facture dans votre espace :</p>
          <a href="${LIEN_ESPACE_LOCATAIRE}" style="display:inline-block; background:#fff; color:#1f5f93; border:1.5px solid #1f5f93; text-decoration:none; padding:11px 24px; border-radius:3px; font-weight:700;">Accéder à mon espace</a>
        </div>
        <p style="color:#0d1a24; font-size:15px; margin-top:18px;">Bien cordialement,<br>Aurélie</p>
      </div>
    </div>`;
  return envoyerEmailDirect(r.email, `Votre accès à la piscine — ${r.ref}`, html);
}

// SMS de bienvenue : itinéraire et consignes pratiques, envoyé au client dès
// que son paiement confirme la réservation. Ne bloque jamais le webhook si
// Twilio n'est pas configuré ou si l'envoi échoue.
async function envoyerSmsBienvenue(r) {
  const TWILIO_ACCOUNT_SID = process.env.TWILIO_ACCOUNT_SID;
  const TWILIO_AUTH_TOKEN = process.env.TWILIO_AUTH_TOKEN;
  const TWILIO_PHONE_NUMBER = process.env.TWILIO_PHONE_NUMBER;
  const TWILIO_SENDER_ID = process.env.TWILIO_SENDER_ID;
  // Journalisation explicite : sans elle, un SMS non parti reste invisible
  if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN || !TWILIO_PHONE_NUMBER) {
    console.error(`SMS accès NON envoyé (${r.ref}) : variables Twilio absentes dans Vercel.`);
    return;
  }
  const destinataire = normaliserTelephoneFR(r.telephone);
  if (!destinataire) {
    console.error(`SMS accès NON envoyé (${r.ref}) : numéro de téléphone absent ou invalide sur la réservation (valeur reçue : "${r.telephone}").`);
    return;
  }
  const message = `Bonjour,
Vous avez effectué une réservation sur My Piscine Privée pour une piscine.
L'adresse :
https://maps.app.goo.gl/qFNt1Ns2zswQzspc8?g_st=ic
Il faudra prendre la 2eme entrée sur la GAUCHE après le radar, si vous allez en Direction de Briollay-Tierce.
Le GPS va vous emmener à proximité du chemin « Bois SENE », il faut entrer et vous arriverez devant un portail rouge. Si vous ne voyez pas de portail rouge, c'est que vous n'êtes pas au bon endroit !
Il y a un toilette extérieur. La chasse d'eau se trouve au sol. Il faut l'actionner avec le pied pour pomper. Merci de le faire délicatement pour ne pas abîmer la pompe.
Merci également de faire l'état des lieux d'entrée et de sortie. Vous avez les instructions depuis votre téléphone.
Bien cordialement
Aurélie`;
  try {
    const url = `https://api.twilio.com/2010-04-01/Accounts/${TWILIO_ACCOUNT_SID}/Messages.json`;
    const expediteur = (TWILIO_SENDER_ID && TWILIO_SENDER_ID.trim()) || TWILIO_PHONE_NUMBER;
    const auth = Buffer.from(`${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`).toString('base64');
    const rep = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ To: destinataire, From: expediteur, Body: message }),
    });
    if (!rep.ok) {
      const err = await rep.json().catch(() => ({}));
      console.error(`SMS accès NON envoyé (${r.ref}) vers ${destinataire} — Twilio code ${err.code || "?"} : ${err.message || "erreur inconnue"}`);
    } else {
      console.log(`SMS accès envoyé (${r.ref}) vers ${destinataire}.`);
    }
  } catch (e) {
    console.error(`SMS accès NON envoyé (${r.ref}) : erreur réseau`, e);
  }
}

function emailCreneauPerdu(r) {
  return `
    <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; background: #faf7f1; padding: 24px;">
      <div style="text-align: center; margin-bottom: 20px;">
        <div style="font-family:'Tenor Sans','Gill Sans','Trebuchet MS',Arial,sans-serif; font-weight:400; font-size:24px; color:#0d1a24; margin-top: 4px;">My Piscine Privée</div>
      </div>
      <div style="background: #fff; border-radius:3px; padding: 24px; border-top:3px solid #f2c879;">
        <h2 style="font-family:'Tenor Sans','Gill Sans','Trebuchet MS',Arial,sans-serif; font-weight:400; font-size:24px; line-height:1.25; color: #a8322a; margin-top: 0;">Créneau attribué à un autre client</h2>
        <p style="color: #0d1a24; font-size:15px;">Bonjour ${r.prenom || ''}, votre demande avait bien été acceptée, mais un autre client a réglé ce créneau avant vous :</p>
        <table style="width: 100%; margin: 16px 0;">
          <tr><td style="padding:4px 0;color:#4c5b66;font-size:15px;">Référence</td><td style="padding:4px 0;color:#0d1a24;font-size:15px;font-weight:600;text-align:right;">${r.ref}</td></tr>
          <tr><td style="padding:4px 0;color:#4c5b66;font-size:15px;">Date</td><td style="padding:4px 0;color:#0d1a24;font-size:15px;font-weight:600;text-align:right;">${r.date}</td></tr>
          <tr><td style="padding:4px 0;color:#4c5b66;font-size:15px;">Créneau</td><td style="padding:4px 0;color:#0d1a24;font-size:15px;font-weight:600;text-align:right;">${formatHeure(r.heureDebut)} → ${formatHeure(r.heureFin)}</td></tr>
        </table>
        <p style="color: #0d1a24; font-size:15px;">Aucune somme ne vous a été prélevée. N'hésitez pas à choisir un autre créneau — n'attendez pas trop longtemps pour régler la prochaine fois afin de garantir votre place !</p>
      </div>
    </div>`;
}

// Paiement arrivé trop tard : tout est remboursé et le client est prévenu.
// Renvoie true si le remboursement a abouti.
async function rembourserPaiement(session, data) {
  const montant = (session.amount_total || 0) / 100;
  let refundId = null;
  try {
    if (!session.payment_intent) throw new Error('identifiant de paiement introuvable');
    refundId = await rembourserStripe(session.payment_intent, montant, `rejet-${session.id}`);
  } catch (e) {
    console.error('Remboursement du paiement refusé échoué:', data.ref, e.message);
    await alerterRemboursementEchoue({ ...data, montantRembourse: montant }).catch(err => console.error('Alerte non envoyée:', data.ref, err.message));
  }
  const somme = montant.toFixed(2).replace('.', ',') + ' €';
  await envoyerEmailDirect(data.email, `Paiement remboursé — ${data.ref}`, enveloppe(`
    <h2 style="font-weight:400; font-size:24px; line-height:1.25; color:#a8322a; margin-top:0;">Votre paiement est remboursé</h2>
    <p style="color:#0d1a24; font-size:15px;">Bonjour ${echapper(data.prenom)}, nous avons reçu votre paiement de <strong>${somme}</strong> pour la réservation <strong>${echapper(data.ref)}</strong>, mais elle était déjà réglée ou n'était plus disponible.</p>
    <p style="color:#0d1a24; font-size:15px;">La somme vous est rendue en totalité sur votre moyen de paiement. Le délai dépend de votre banque.</p>`));
  return refundId;
}

// Lecture du corps brut (indispensable pour vérifier la signature Stripe)
async function lireCorpsBrut(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  return Buffer.concat(chunks);
}

// Vérification de la signature Stripe (header "stripe-signature": t=...,v1=...)
function signatureValide(rawBody, header, secret) {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(',').map(p => p.split('=')));
  const t = parts.t, v1 = parts.v1;
  if (!t || !v1) return false;
  // Tolérance de 5 minutes contre le rejeu
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
  const attendu = crypto.createHmac('sha256', secret)
    .update(`${t}.${rawBody.toString('utf8')}`)
    .digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(attendu, 'hex'), Buffer.from(v1, 'hex'));
  } catch { return false; }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Méthode non autorisée' });

  const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET;
  if (!STRIPE_WEBHOOK_SECRET) {
    return res.status(500).json({ error: 'Configuration serveur manquante (secret webhook)' });
  }

  let rawBody;
  try { rawBody = await lireCorpsBrut(req); }
  catch { return res.status(400).json({ error: 'Corps illisible' }); }

  if (!signatureValide(rawBody, req.headers['stripe-signature'], STRIPE_WEBHOOK_SECRET)) {
    return res.status(400).json({ error: 'Signature invalide' });
  }

  let event;
  try { event = JSON.parse(rawBody.toString('utf8')); }
  catch { return res.status(400).json({ error: 'JSON invalide' }); }

  // On ne traite que la finalisation d'un paiement
  if (event.type !== 'checkout.session.completed') {
    return res.status(200).json({ received: true });
  }

  const session = event.data?.object || {};
  const ref = session.metadata?.ref;
  if (!ref) {
    console.error('Webhook sans ref dans metadata', session.id);
    return res.status(200).json({ received: true });
  }

  try {
    // 1. Lire la réservation payée (service_role : bypass RLS)
    const row = await selectUn('reservations', 'ref', ref, 'data');
    if (!row) {
      console.error('Réservation introuvable pour le webhook:', ref);
      return res.status(200).json({ received: true });
    }
    const data = row.data;

    // Déjà traité (webhook potentiellement reçu plusieurs fois) : rien à refaire
    if (data.paiement?.statut === 'paye') {
      // Deuxième règlement de la même réservation : il est rendu au client
      if (data.paiement.sessionId && data.paiement.sessionId !== session.id) await rembourserPaiement(session, data);
      return res.status(200).json({ received: true, deja: true });
    }

    // Réservation annulée entre-temps, ou créneau déjà réglé par quelqu'un d'autre
    const memeJour = await selectPlusieurs('reservations', 'date', data.date, 'ref,data');
    const dejaPris = memeJour.some(a => a.ref !== ref && a.data.paiement?.statut === 'paye'
      && !['annulee', 'refusee'].includes(a.data.statut) && seChevauchent(data, a.data));
    if (data.statut !== 'acceptee' || dejaPris) {
      const montantPaye = (session.amount_total || 0) / 100, maintenant = new Date().toISOString();
      const refundId = await rembourserPaiement(session, data);
      const rejetee = {
        ...data, statut: data.statut === 'refusee' ? 'refusee' : 'annulee',
        motifAnnulation: data.motifAnnulation || 'Créneau réglé par un autre client avant vous',
        paiement: {
          ...data.paiement, statut: 'paye', datePaiement: maintenant, montantPaye, sessionId: session.id, paymentIntentId: session.payment_intent,
          ...(refundId ? { rembourse: true, montantRembourseStripe: montantPaye, dateRemboursement: maintenant, refundId } : { remboursementEchoue: true }),
        },
      };
      await upsert('reservations', { ref, data: rejetee, date: data.date, email: data.email, statut: rejetee.statut, updated_at: maintenant });
      await couperLien(session.payment_link);
      return res.status(200).json({ received: true, rembourse: !!refundId });
    }

    data.paiement = {
      ...(data.paiement || {}),
      statut: 'paye',
      datePaiement: new Date().toISOString(),
      montantPaye: (session.amount_total || 0) / 100,
      sessionId: session.id,
      ...(session.payment_intent ? { paymentIntentId: session.payment_intent } : {}),
    };

    // ── Numéro de facture légal : attribué UNE SEULE FOIS, figé pour toujours ──
    // Format FA<année>-<chrono>, compteur atomique par année côté base (aucun
    // trou, aucun doublon, même en cas de paiements simultanés). On ne
    // réattribue jamais si la facture en a déjà un.
    if (!data.numeroFacture) {
      try {
        const annee = new Date().getFullYear();
        const seq = await rpc('attribuer_numero_facture', { p_annee: annee });
        const n = Array.isArray(seq) ? seq[0] : seq;
        data.numeroFacture = 'FA' + annee + '-' + String(n).padStart(4, '0');
        data.dateFacture = data.paiement.datePaiement; // date de facture figée
      } catch (e) {
        // On ne bloque pas la confirmation du paiement si la numérotation échoue ;
        // le numéro pourra être régénéré, mais on trace l'incident.
        console.error('Attribution du numéro de facture échouée pour', ref, e);
      }
    }

    await upsert('reservations', {
      ref, data,
      date: data.date, email: data.email, statut: data.statut || 'en_attente',
      updated_at: new Date().toISOString(),
    });

    // 2. Premier arrivé, premier payé : annuler les autres demandes acceptées
    //    mais non payées qui chevauchent ce même créneau, et prévenir leurs auteurs
    try {
      for (const autre of memeJour) {
        if (autre.ref === ref) continue;
        const ad = autre.data;
        if (ad.statut !== 'acceptee' || ad.paiement?.statut === 'paye') continue;
        if (!seChevauchent(data, ad)) continue;
        ad.statut = 'annulee';
        ad.motifAnnulation = 'Créneau réglé par un autre client avant vous';
        ad.annulationConflitPaiement = true;
        await upsert('reservations', {
          ref: autre.ref, data: ad,
          date: ad.date, email: ad.email, statut: 'annulee',
          updated_at: new Date().toISOString(),
        });
        await couperLien(ad.paiement?.lienId);
        await envoyerEmailDirect(ad.email, `Créneau attribué à un autre client — ${autre.ref}`, emailCreneauPerdu(ad));
      }
    } catch (e) {
      // Ne bloque pas la confirmation du paiement principal si cette étape échoue
      console.error('Erreur résolution de conflit de créneau:', e);
    }

    // 3. Désactiver le lien de paiement (évite un double paiement)
    await couperLien(session.payment_link);

    // 4. Informations d'accès au client : SMS (immédiat) ET email (complet).
    //    Les deux canaux sont indépendants : si l'un échoue, l'autre passe quand même.
    await Promise.allSettled([
      envoyerSmsBienvenue(data),
      envoyerEmailAcces(data),
    ]);

    return res.status(200).json({ received: true });
  } catch (e) {
    console.error('Erreur webhook:', e);
    // 500 → Stripe réessaiera automatiquement. On inclut le détail pour le
    // diagnostic (visible dans Stripe Dashboard → Webhooks → événement → réponse).
    return res.status(500).json({ error: e.message || 'Erreur serveur' });
  }
}
