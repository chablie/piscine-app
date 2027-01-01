// Librairie partagée : envoi des emails (Resend) et des SMS (Twilio).
// Uniquement importée par les fonctions serveur (api/). Rien ici n'est appelable
// directement depuis internet : c'est chaque fonction api/ qui vérifie QUI
// demande l'envoi, et le contenu destiné aux clients est rédigé ici.

import crypto from 'crypto';
import { insererSiAbsent, purgerEssais } from './supabaseAdmin.js';

const EMAIL_PROPRIO = 'aurelie.briand@yahoo.fr';
// Numéro de la propriétaire pour les alertes SMS instantanées (format E.164)
const TELEPHONE_PROPRIO = '+33679419114';
const LIEN_ESPACE_PROPRIO = 'https://mypiscineprivee.com/#acces-gestion';

// Les comptes Twilio en ESSAI GRATUIT rejettent souvent les SMS contenant une
// URL. Passer à true une fois le compte Twilio payant, en même temps que
// SMS_OBLIGATOIRE dans src/App.jsx.
const TWILIO_PAYANT = false;

// ─── Envois ─────────────────────────────────────────────────────────────────
export async function envoyerEmailResend(destinataire, sujet, html) {
  const cle = process.env.RESEND_API_KEY;
  if (!cle) throw new Error('RESEND_API_KEY manquante');
  const rep = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${cle}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: 'My Piscine Privée <contact@mypiscineprivee.com>', to: [destinataire], subject: sujet, html }),
  });
  const data = await rep.json().catch(() => ({}));
  if (!rep.ok) throw new Error(`Resend ${rep.status} : ${data.message || 'erreur inconnue'}`);
  return data.id;
}

// L'expéditeur est un nom de marque (TWILIO_SENDER_ID, compte Twilio payant) s'il
// est renseigné, sinon le numéro Twilio.
export async function envoyerSmsTwilio(destinataire, message) {
  const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: jeton, TWILIO_PHONE_NUMBER: numero, TWILIO_SENDER_ID: marque } = process.env;
  if (!sid || !jeton || !numero) throw new Error('Configuration Twilio manquante');
  const rep = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${sid}:${jeton}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ To: destinataire, From: (marque && marque.trim()) || numero, Body: message }),
  });
  const data = await rep.json().catch(() => ({}));
  if (!rep.ok) throw new Error(`Twilio ${data.code || rep.status} : ${data.message || 'erreur inconnue'}`);
  return data.sid;
}

// ─── Limites d'envoi ────────────────────────────────────────────────────────
// Consomme un essai parmi `max` par heure pour `cle` (email, téléphone, adresse
// IP…). Chaque essai est une ligne distincte créée atomiquement : des requêtes
// simultanées ne peuvent pas dépasser la limite. La clé est enregistrée sous
// forme d'empreinte, jamais en clair. Une erreur de base refuse l'opération.
export async function prendreEssai(type, cle, max) {
  const heure = Math.floor(Date.now() / 3600000);
  const empreinte = crypto.createHmac('sha256', process.env.SESSION_SECRET).update(`${type}:${cle}`).digest('hex').slice(0, 32);
  for (let n = 1; n <= max; n++) {
    const cree = await insererSiAbsent('tentatives_connexion', {
      id: `essai:${type}:${empreinte}:${heure}:${n}`, compteur: 1, updated_at: new Date().toISOString(),
    });
    if (cree) {
      if (n === 1) await purgerEssais().catch(e => console.error('purgerEssais (ignoré):', e.message));
      return true;
    }
  }
  return false;
}

export function adresseIp(req) {
  return String(req.headers?.['x-real-ip'] || req.headers?.['x-forwarded-for'] || 'inconnue').split(',')[0].trim();
}

// ─── Mise en forme sûre ─────────────────────────────────────────────────────
// Tout ce qu'un visiteur a pu saisir passe par l'une de ces fonctions : sinon il
// pourrait glisser un lien ou un faux message dans un email signé du site.
export function echapper(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Prénom / nom : lettres, espaces, apostrophes et tirets uniquement
export function nomSur(v) {
  return String(v ?? '').replace(/[^\p{L}\p{M} '’-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
}

const nombre = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
const euros = v => nombre(v).toFixed(2).replace('.', ',') + ' €';
function heure(v) {
  const n = nombre(v);
  return `${Math.floor(n) % 24}h${String(Math.round((n - Math.floor(n)) * 60)).padStart(2, '0')}`;
}

export function enveloppe(contenu) {
  return `
    <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; background: #faf7f1; padding: 24px;">
      <div style="text-align: center; margin-bottom: 20px;">
        <div style="font-family:'Tenor Sans','Gill Sans','Trebuchet MS',Arial,sans-serif; font-weight:400; font-size:24px; color:#0d1a24; margin-top: 4px;">My Piscine Privée</div>
        <div style="font-size:15px; color: #4c5b66;">Écouflant • Maine-et-Loire</div>
      </div>
      <div style="background: #fff; border-radius:3px; padding: 24px; border-top:3px solid #f2c879;">
        ${contenu}
      </div>
      <div style="text-align: center; margin-top: 16px; font-size:13px; color: #5f6b75;">
        Cet email a été envoyé automatiquement, merci de ne pas y répondre directement.
      </div>
    </div>`;
}

function ligneInfo(label, valeur) {
  return `<tr><td style="padding: 4px 0; color: #4c5b66; font-size:15px;">${label}</td><td style="padding: 4px 0; color: #0d1a24; font-size:15px; font-weight: 600; text-align: right;">${valeur}</td></tr>`;
}

export function emailCode(titre, phrase, code, minutes) {
  return enveloppe(`
    <h2 style="font-family:'Tenor Sans','Gill Sans','Trebuchet MS',Arial,sans-serif; font-weight:400; font-size:24px; line-height:1.25; color:#0d1a24; margin-top:0;">${titre}</h2>
    <p style="color:#0d1a24; font-size:15px;">${phrase}</p>
    <div style="text-align:center; font-size:40px; font-weight:900; letter-spacing:10px; color:#1f5f93; margin:24px 0; font-family:monospace;">${code}</div>
    <p style="color:#5f6b75; font-size:13px; text-align:center;">Ce code est valable ${minutes} minutes. Si vous n'avez rien demandé, ignorez cet email.</p>`);
}

// Message unique aux personnes qui ont demandé à être prévenues de l'ouverture
export function emailOuverture() {
  return enveloppe(`
    <h2 style="font-family:'Tenor Sans','Gill Sans','Trebuchet MS',Arial,sans-serif; font-weight:400; font-size:24px; line-height:1.25; color:#0d1a24; margin-top:0;">La piscine est ouverte</h2>
    <p style="color:#0d1a24; font-size:15px; line-height:1.6;">Bonjour, vous aviez demandé à être prévenu(e) : les réservations sont ouvertes. Le bassin est couvert et chauffé à 28 °C, à Écouflant, à côté d'Angers.</p>
    <div style="text-align:center; margin:26px 0;"><a href="https://mypiscineprivee.com" style="display:inline-block; background:#0d1a24; color:#fff; text-decoration:none; padding:14px 28px; border-radius:2px; font-size:16px; font-weight:600;">Choisir mon créneau</a></div>
    <p style="color:#5f6b75; font-size:13px;">C'est le seul message que vous recevrez : votre adresse a été effacée de la liste.</p>`);
}

// Alerte la propriétaire quand un remboursement automatique n'a pas abouti
export async function alerterRemboursementEchoue(r) {
  await envoyerEmailResend(EMAIL_PROPRIO, `Remboursement à faire — ${r.ref}`, enveloppe(`
    <h2 style="font-family:'Tenor Sans','Gill Sans','Trebuchet MS',Arial,sans-serif; font-weight:400; font-size:24px; line-height:1.25; color:#a8322a; margin-top:0;">Remboursement à faire à la main</h2>
    <p style="color:#0d1a24; font-size:15px;">${echapper(nomSur(r.prenom))} ${echapper(nomSur(r.nom))} a annulé la réservation <strong>${echapper(r.ref)}</strong>. Le remboursement automatique de <strong>${euros(r.montantRembourse)}</strong> n'a pas abouti.</p>
    <p style="color:#0d1a24; font-size:15px;">Vérifiez ce paiement dans Stripe, puis remboursez-le depuis Stripe s'il ne l'est pas déjà.</p>`));
}

// ─── Notifications déclenchées par un client ────────────────────────────────
// Construites à partir de la réservation ENREGISTRÉE EN BASE. Renvoie null si la
// réservation ne correspond pas à l'événement annoncé.
export function construireNotification(type, r) {
  if (!/^RES-[A-Z0-9]{1,20}$/.test(r?.ref || '')) return null;
  const qui = { prenom: nomSur(r.prenom), nom: nomSur(r.nom) };
  const date = /^\d{4}-\d{2}-\d{2}$/.test(r.date || '') ? r.date : '—';
  const debut = heure(r.heureDebut), fin = heure(r.heureFin);
  const infos = `${ligneInfo('Référence', r.ref)}${ligneInfo('Date', date)}${ligneInfo('Créneau', `${debut} → ${fin}`)}`;
  const p = 'style="color: #0d1a24; font-size:15px;"';

  if (type === 'nouvelle-demande') {
    if (r.statut !== 'en_attente') return null;
    const montant = euros(r.totalGeneral ?? r.prix);
    return {
      email: {
        a: EMAIL_PROPRIO, sujet: `Nouvelle demande de réservation — ${r.ref}`,
        html: enveloppe(`
          <h2 style="font-family:'Tenor Sans','Gill Sans','Trebuchet MS',Arial,sans-serif; font-weight:400; font-size:24px; line-height:1.25; color:#0d1a24; margin-top: 0;">Nouvelle demande de réservation</h2>
          <p ${p}>Une nouvelle demande de réservation est en attente de votre validation.</p>
          <table style="width: 100%; margin: 16px 0;">
            ${ligneInfo('Locataire', `${echapper(qui.prenom)} ${echapper(qui.nom)}`)}${infos}
            ${ligneInfo('Participants', `${nombre(r.adultes)} adulte(s)${nombre(r.enfants12) ? ` + ${nombre(r.enfants12)} enfant(s)` : ''}`)}
            ${ligneInfo('Montant', montant)}
          </table>
          <p ${p}>Connectez-vous à votre espace propriétaire pour accepter ou refuser cette demande.</p>
          <div style="text-align:center; margin: 18px 0;">
            <a href="${LIEN_ESPACE_PROPRIO}" style="display:inline-block; background:#0d1a24; color:#fff; text-decoration:none; font-weight:700; font-size:15px; padding:12px 28px; border-radius:3px;">Ouvrir mon espace propriétaire</a>
          </div>`),
      },
      sms: {
        a: TELEPHONE_PROPRIO,
        message: `My Piscine Privée : nouvelle demande de ${qui.prenom} ${qui.nom} le ${date} de ${debut} à ${fin} — ${montant}. Réf ${r.ref}.${TWILIO_PAYANT ? ` Gérer : ${LIEN_ESPACE_PROPRIO}` : ''}`,
      },
    };
  }

  if (type === 'edl-a-valider') {
    if (!r.edlSortieFait) return null;
    const anomalies = Object.entries(r.edlSortie?.reponses || {})
      .filter(([, rep]) => !rep?.present || !rep?.fonctionnel).slice(0, 50)
      .map(([item, rep]) => `<li>${echapper(item)} : ${!rep?.present ? 'absent' : 'présent'}${!rep?.fonctionnel ? ', non fonctionnel' : ''}</li>`);
    const commentaire = echapper(String(r.edlSortie?.commentaire || '').slice(0, 1000));
    const casse = echapper(String(r.descriptionCasse || '').slice(0, 1000));
    return {
      email: {
        a: EMAIL_PROPRIO, sujet: `État des lieux à valider — ${r.ref}`,
        html: enveloppe(`
          <h2 style="font-family:'Tenor Sans','Gill Sans','Trebuchet MS',Arial,sans-serif; font-weight:400; font-size:24px; line-height:1.25; color:#0d1a24; margin-top: 0;">État des lieux à valider</h2>
          <p ${p}>${echapper(qui.prenom)} ${echapper(qui.nom)} vient de clôturer sa session (réservation <strong>${r.ref}</strong>) et a signé son état des lieux de sortie.</p>
          ${anomalies.length
            ? `<div style="background:#faeeec; border-radius:3px; padding:12px 14px; margin:14px 0;"><strong style="color:#a8322a;">${anomalies.length} anomalie(s) signalée(s) :</strong><ul style="color:#0d1a24; font-size:15px; margin:8px 0 0;">${anomalies.join('')}</ul></div>`
            : '<p style="color: #2f7d56; font-size:15px;">Tous les éléments sont indiqués présents et fonctionnels.</p>'}
          ${commentaire ? `<p style="color: #0d1a24; font-size:15px; font-style: italic;">« ${commentaire} »</p>` : ''}
          ${casse ? `<p style="color: #a8322a; font-size:15px;"><strong>Dégât signalé :</strong> ${casse}</p>` : ''}
          <p ${p}>Faites le tour de la piscine, puis validez cet état des lieux depuis votre espace propriétaire (onglet Résas).</p>`),
      },
      sms: {
        a: TELEPHONE_PROPRIO,
        message: `My Piscine Privée : ${qui.prenom} a clôturé sa session (${r.ref}). État des lieux signé, à valider dans ton espace après ton tour de la piscine.${TWILIO_PAYANT ? ` Ouvrir : ${LIEN_ESPACE_PROPRIO}` : ''}`,
      },
    };
  }

  if (type === 'annulation') {
    if (r.statut !== 'annulee' || !r.email) return null;
    let remboursement = "Aucune somme n'avait été prélevée, vous n'avez rien à faire.";
    if (r.paiement?.rembourse) remboursement = `Vous avez été remboursé(e) de <strong>${euros(r.paiement.montantRembourseStripe)}</strong> sur votre moyen de paiement d'origine (délai habituel de quelques jours selon votre banque).`;
    else if (r.paiement?.statut === 'paye' && r.montantRembourse === 0) remboursement = "Selon nos conditions d'annulation, la somme déjà réglée est conservée.";
    else if (r.paiement?.statut === 'paye') remboursement = 'Votre remboursement est en cours de traitement, vous recevrez une confirmation séparée.';
    return {
      email: {
        a: r.email, sujet: `Réservation annulée — ${r.ref}`,
        html: enveloppe(`
          <h2 style="font-family:'Tenor Sans','Gill Sans','Trebuchet MS',Arial,sans-serif; font-weight:400; font-size:24px; line-height:1.25; color: #a8322a; margin-top: 0;">Réservation annulée</h2>
          <p ${p}>Bonjour ${echapper(qui.prenom)}, votre réservation a bien été annulée à votre demande :</p>
          <table style="width: 100%; margin: 16px 0;">${infos}</table>
          <p ${p}>${remboursement}</p>`),
      },
    };
  }
  return null;
}
