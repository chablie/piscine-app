// Fonction serverless Vercel : POST /api/auth
// Regroupe toutes les actions d'authentification en UN SEUL point d'entrée,
// pour rester sous la limite de 12 fonctions serverless du forfait Vercel Hobby.
// Le champ "action" du corps de la requête détermine l'opération effectuée :
//   - connexion-admin, connexion-proprio, connexion-locataire
//   - creer-compte, demander-code-mdp-locataire, reinitialiser-mdp-locataire
//   - demander-code-contact, verifier-code-contact
//   - sauvegarder-compte, supprimer-mon-compte
//   - deconnexion

import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { signerSession, verifierSession, cookieSession, cookieEffacer, sessionActive, DUREE_LOCATAIRE } from '../lib/session.js';
import { selectUn, upsert, supprimerUn } from '../lib/supabaseAdmin.js';
import { envoyerEmailResend, envoyerSmsTwilio, prendreEssai, adresseIp, emailCode, nomSur } from '../lib/messagerie.js';

const SITE_URL = "https://mypiscineprivee.com";

// Génère un jeton de vérification unique (48h) et envoie au client l'email
// contenant le lien de validation. Utilise Resend (lib/messagerie.js).
async function creerEtEnvoyerVerification(emailNorm, prenom) {
  const token = crypto.randomBytes(32).toString('hex');
  const expire = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
  await upsert('verification_email', { token, email: emailNorm, expire_le: expire, cree_le: new Date().toISOString() });
  const lien = `${SITE_URL}/?verifier=${encodeURIComponent(token)}`;
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; background: #faf7f1; padding: 24px;">
      <div style="text-align:center; margin-bottom:20px;">
        <div style="font-family:'Tenor Sans','Gill Sans','Trebuchet MS',Arial,sans-serif; font-weight:400; font-size:24px; color:#0d1a24;">My Piscine Privée</div>
      </div>
      <div style="background:#fff; border-radius:3px; padding:24px;">
        <h2 style="font-family:'Tenor Sans','Gill Sans','Trebuchet MS',Arial,sans-serif; font-weight:400; font-size:24px; line-height:1.25; color:#0d1a24; margin-top:0;">Bienvenue ${nomSur(prenom)} !</h2>
        <p style="color:#0d1a24; font-size:15px;">Merci d'avoir créé votre compte. Il ne reste qu'une étape : confirmez votre adresse email en cliquant sur le bouton ci-dessous.</p>
        <div style="text-align:center; margin:24px 0;">
          <a href="${lien}" style="display:inline-block; background:#0d1a24; color:#fff; text-decoration:none; padding:13px 28px; border-radius:3px; font-weight:700;">Confirmer mon email</a>
        </div>
        <p style="color:#5f6b75; font-size:13px;">Ce lien est valable 48 heures. Si vous n'êtes pas à l'origine de cette inscription, ignorez simplement cet email.</p>
        <p style="color:#5f6b75; font-size:13px; word-break:break-all;">Ou copiez ce lien : ${lien}</p>
      </div>
    </div>`;
  await envoyerEmailResend(emailNorm, 'Confirmez votre email — My Piscine Privée', html);
}

// Identifiant de connexion seulement : aucun email n'est envoyé à cette adresse
const ADMIN_EMAIL = "admin@mapiscine.fr";
const PROPRIO_EMAIL = "aurelie.briand@yahoo.fr";
const SESSION_COURTE = 60 * 60 * 8;       // 8h (admin/proprio)
const SESSION_LONGUE = DUREE_LOCATAIRE;   // 30 jours (locataire)

// ─── Anti-bruteforce côté serveur ──────────────────────────────────────────
// Persisté en base (table tentatives_connexion) : contrairement à un compteur
// React, ceci ne peut pas être contourné par un F5 ou un appel direct à l'API.
const MAX_TENTATIVES = 5;
const DUREE_BLOCAGE_MS = 30 * 60 * 1000; // 30 minutes

// Plafond horaire compté de façon atomique : des essais envoyés tous en même
// temps ne peuvent pas passer entre les mailles du blocage ci-dessous.
const MAX_CONNEXIONS_PAR_HEURE = 20;

// Compare deux mots de passe en temps constant
function memeTexte(a, b) {
  const h = v => crypto.createHash('sha256').update(String(v)).digest();
  return crypto.timingSafeEqual(h(a), h(b));
}

// Vérifie si l'identifiant est actuellement bloqué. Renvoie le nombre de
// minutes restantes si bloqué, ou null si l'accès est autorisé.
// Fail-open : si la table est absente ou en erreur, on n'empêche jamais une
// connexion légitime — l'anti-bruteforce est une protection additionnelle,
// pas un point de défaillance pour l'authentification elle-même.
async function verifierBlocage(id) {
  if (!(await prendreEssai('connexion', id, MAX_CONNEXIONS_PAR_HEURE))) return 60;
  try {
    const row = await selectUn('tentatives_connexion', 'id', id, 'compteur,bloque_jusqua');
    if (!row || !row.bloque_jusqua) return null;
    const finBlocage = new Date(row.bloque_jusqua).getTime();
    if (finBlocage <= Date.now()) return null; // le blocage a expiré
    return Math.ceil((finBlocage - Date.now()) / 60000);
  } catch (e) {
    console.error('verifierBlocage (ignoré, fail-open):', e.message);
    return null;
  }
}

// Enregistre une tentative échouée ; bloque l'identifiant après MAX_TENTATIVES
async function enregistrerEchec(id) {
  try {
    const row = await selectUn('tentatives_connexion', 'id', id, 'compteur').catch(() => null);
    const compteur = (row?.compteur || 0) + 1;
    const bloque = compteur >= MAX_TENTATIVES;
    await upsert('tentatives_connexion', {
      id, compteur,
      bloque_jusqua: bloque ? new Date(Date.now() + DUREE_BLOCAGE_MS).toISOString() : null,
      updated_at: new Date().toISOString(),
    });
    return { compteur, bloque };
  } catch (e) {
    console.error('enregistrerEchec (ignoré, fail-open):', e.message);
    return { compteur: 0, bloque: false };
  }
}

// Réinitialise le compteur après une connexion réussie
async function reinitialiserTentatives(id) {
  await supprimerUn('tentatives_connexion', 'id', id).catch(() => {});
}

// ─── Mot de passe oublié (locataire) ───────────────────────────────────────
const DUREE_CODE_MS = 15 * 60 * 1000;
const MAX_CODES_PAR_HEURE = 3;
const MAX_ESSAIS_CODE_PAR_HEURE = 10;

function normaliserEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

// Empreinte du code : impossible à recalculer sans le secret du serveur
function empreinteCode(email, code, secret) {
  return crypto.createHmac('sha256', secret).update(`reinit-mdp:${email}:${code}`).digest('hex');
}

async function envoyerCodeMdp(email, code) {
  await envoyerEmailResend(email, 'Votre code de réinitialisation — My Piscine Privée',
    emailCode('Réinitialisation de mot de passe', 'Voici votre code de vérification pour réinitialiser votre mot de passe :', code, 15));
}

// ─── Code de vérification avant réservation (SMS ou email) ────────────────
const DUREE_CODE_CONTACT_MS = 10 * 60 * 1000;

// Les SMS sont payants : seuls les mobiles français sont acceptés, sinon un
// robot pourrait vider le crédit Twilio avec des numéros étrangers surtaxés.
// Un client avec un numéro étranger reçoit son code par email.
function mobileFrancais(tel) {
  const c = String(tel || '').replace(/\D/g, '').replace(/^0033/, '33').replace(/^330/, '33');
  const n = c.startsWith('33') ? c.slice(2) : c.startsWith('0') ? c.slice(1) : '';
  return /^[67]\d{8}$/.test(n) ? `+33${n}` : null;
}

function empreinteContact(contact, code, secret) {
  return crypto.createHmac('sha256', secret).update(`contact:${contact}:${code}`).digest('hex');
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Méthode non autorisée' });

  const SESSION_SECRET = process.env.SESSION_SECRET;
  if (!SESSION_SECRET) return res.status(500).json({ error: 'Configuration serveur manquante' });

  const { action } = req.body || {};

  try {
    // ── connexion-admin ──
    if (action === 'connexion-admin') {
      const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
      if (!ADMIN_PASSWORD) return res.status(500).json({ error: 'Configuration serveur manquante' });
      const { email, motdepasse } = req.body;
      const idTentative = `admin:${email || ''}`;
      const minutesRestantes = await verifierBlocage(idTentative);
      if (minutesRestantes) return res.status(429).json({ error: `Trop de tentatives. Réessayez dans ${minutesRestantes} min.` });
      const ok = email === ADMIN_EMAIL && typeof motdepasse === 'string' && memeTexte(motdepasse, ADMIN_PASSWORD);
      if (!ok) {
        await new Promise(r => setTimeout(r, 400));
        const { bloque } = await enregistrerEchec(idTentative);
        return res.status(401).json({ error: bloque ? 'Trop de tentatives. Compte bloqué 30 minutes.' : 'Email ou mot de passe incorrect' });
      }
      await reinitialiserTentatives(idTentative);
      const token = signerSession({ role: 'admin', exp: Date.now() + SESSION_COURTE * 1000 }, SESSION_SECRET);
      res.setHeader('Set-Cookie', cookieSession('sp_admin', token, SESSION_COURTE));
      return res.status(200).json({ ok: true });
    }

    // ── connexion-proprio ──
    if (action === 'connexion-proprio') {
      const PROPRIO_PASSWORD = process.env.PROPRIO_PASSWORD;
      if (!PROPRIO_PASSWORD) return res.status(500).json({ error: 'Configuration serveur manquante' });
      const { email, motdepasse } = req.body;
      const idTentative = `proprio:${email || ''}`;
      const minutesRestantes = await verifierBlocage(idTentative);
      if (minutesRestantes) return res.status(429).json({ error: `Trop de tentatives. Réessayez dans ${minutesRestantes} min.` });
      const ok = email === PROPRIO_EMAIL && typeof motdepasse === 'string' && memeTexte(motdepasse, PROPRIO_PASSWORD);
      if (!ok) {
        await new Promise(r => setTimeout(r, 400));
        const { bloque } = await enregistrerEchec(idTentative);
        return res.status(401).json({ error: bloque ? 'Trop de tentatives. Compte bloqué 30 minutes.' : 'Email ou mot de passe incorrect' });
      }
      await reinitialiserTentatives(idTentative);
      const token = signerSession({ role: 'proprio', exp: Date.now() + SESSION_COURTE * 1000 }, SESSION_SECRET);
      res.setHeader('Set-Cookie', cookieSession('sp_proprio', token, SESSION_COURTE));
      return res.status(200).json({ ok: true });
    }

    // ── demander-code-contact : code de vérification par SMS ou email ──
    // Comme pour le mot de passe oublié, le code n'est jamais renvoyé au navigateur.
    if (action === 'demander-code-contact') {
      const canal = req.body.canal === 'email' ? 'email' : 'sms';
      const contact = canal === 'email' ? normaliserEmail(req.body.contact) : mobileFrancais(req.body.contact);
      if (!contact || (canal === 'email' && !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(contact))) {
        return res.status(400).json({ error: canal === 'email' ? 'Adresse email invalide.' : 'Numéro de mobile français invalide.' });
      }
      const autorise = await prendreEssai('code-ip', adresseIp(req), 10)
        && await prendreEssai('code-contact', contact, 4)
        && (canal === 'email' || await prendreEssai('code-sms-total', 'site', 30));
      if (!autorise) return res.status(429).json({ error: 'Trop de codes demandés. Réessayez dans une heure.' });
      const code = String(crypto.randomInt(100000, 1000000));
      if (canal === 'email') {
        await envoyerEmailResend(contact, 'Votre code de vérification — My Piscine Privée',
          emailCode('Votre code de vérification', "Saisissez ce code dans l'application pour confirmer votre réservation :", code, 10));
      } else {
        await envoyerSmsTwilio(contact, `My Piscine Privée : votre code de vérification est ${code} (valable 10 minutes).`);
      }
      const demande = signerSession({
        role: 'code-contact', contact, empreinte: empreinteContact(contact, code, SESSION_SECRET), exp: Date.now() + DUREE_CODE_CONTACT_MS,
      }, SESSION_SECRET);
      return res.status(200).json({ ok: true, demande });
    }

    // ── verifier-code-contact ──
    // Plusieurs demandes possibles : un SMS arrivé en retard reste utilisable
    // même si le client a entre-temps demandé un code par email.
    if (action === 'verifier-code-contact') {
      const demandes = (Array.isArray(req.body.demandes) ? req.body.demandes : []).slice(-4)
        .map(d => verifierSession(d, SESSION_SECRET)).filter(d => d?.role === 'code-contact');
      if (!demandes.length) return res.status(401).json({ error: 'Ce code a expiré. Demandez-en un nouveau.', expire: true });
      for (const contact of new Set(demandes.map(d => d.contact))) {
        if (!(await prendreEssai('essai-contact', contact, 10))) return res.status(429).json({ error: 'Trop de tentatives. Réessayez dans une heure.' });
      }
      const code = String(req.body.code || '').trim();
      const ok = demandes.some(d => {
        const recu = Buffer.from(empreinteContact(d.contact, code, SESSION_SECRET)), attendu = Buffer.from(String(d.empreinte));
        return recu.length === attendu.length && crypto.timingSafeEqual(recu, attendu);
      });
      return ok ? res.status(200).json({ ok: true }) : res.status(401).json({ error: 'Code incorrect. Vérifiez votre message et réessayez.' });
    }

    // ── creer-compte ──
    if (action === 'creer-compte') {
      const { prenom, nom, email, telephone, adresse, codePostal, ville, motdepasse } = req.body;
      const emailNorm = (email || '').trim().toLowerCase();
      if (!prenom || !nom || !emailNorm.includes('@') || !telephone || !motdepasse) return res.status(400).json({ error: 'Champs requis manquants' });
      if (motdepasse.length < 8) return res.status(400).json({ error: 'Le mot de passe doit contenir au moins 8 caractères' });
      const existant = await selectUn('comptes', 'email', emailNorm, 'email');
      if (existant) return res.status(409).json({ error: 'Un compte existe déjà avec cet email' });
      if (!(await prendreEssai('creer-compte', adresseIp(req), 10))) return res.status(429).json({ error: 'Trop de comptes créés. Réessayez dans une heure.' });
      const motdepasseHache = bcrypt.hashSync(motdepasse, 10);
      // Le compte naît "email non vérifié" : il faudra cliquer sur le lien reçu
      // par email. Cela détecte immédiatement une adresse mal saisie.
      const compteData = { prenom, nom, telephone, adresse: adresse || '', codePostal: codePostal || '', ville: ville || '', reservations: [], emailVerifie: false, creeLe: new Date().toISOString() };
      await upsert('comptes', { email: emailNorm, data: compteData });
      await upsert('comptes_auth', { email: emailNorm, motdepasse_hache: motdepasseHache, updated_at: new Date().toISOString() });
      // Génération et envoi du lien de vérification (échec non bloquant : le
      // compte existe, le client pourra redemander l'email s'il ne l'a pas reçu)
      await creerEtEnvoyerVerification(emailNorm, prenom).catch(e => console.error('Envoi vérification échoué:', e));
      const token = signerSession({ role: 'locataire', email: emailNorm, exp: Date.now() + SESSION_LONGUE * 1000 }, SESSION_SECRET);
      res.setHeader('Set-Cookie', cookieSession('sp_locataire', token, SESSION_LONGUE));
      return res.status(200).json({ ok: true, email: emailNorm, compte: compteData });
    }

    // ── verifier-email : le client a cliqué sur le lien reçu par email ──
    if (action === 'verifier-email') {
      const { token: jeton } = req.body;
      if (!jeton) return res.status(400).json({ error: 'Lien invalide' });
      const ligne = await selectUn('verification_email', 'token', jeton, 'token,email,expire_le');
      if (!ligne) return res.status(404).json({ error: 'Ce lien de vérification est invalide ou a déjà été utilisé.' });
      if (new Date(ligne.expire_le).getTime() < Date.now()) {
        return res.status(410).json({ error: 'Ce lien de vérification a expiré. Demandez-en un nouveau depuis votre espace.' });
      }
      const compte = await selectUn('comptes', 'email', ligne.email, 'email,data');
      if (compte) {
        await upsert('comptes', { email: ligne.email, data: { ...compte.data, emailVerifie: true } });
      }
      await supprimerUn('verification_email', 'token', jeton); // jeton à usage unique
      return res.status(200).json({ ok: true, email: ligne.email });
    }

    // ── renvoyer-verification : renvoyer le lien de validation ──
    if (action === 'renvoyer-verification') {
      const { email } = req.body;
      const emailNorm = (email || '').trim().toLowerCase();
      const compte = await selectUn('comptes', 'email', emailNorm, 'email,data');
      if (!compte) return res.status(404).json({ error: 'Compte introuvable' });
      if (compte.data?.emailVerifie) return res.status(200).json({ ok: true, dejaVerifie: true });
      if (!(await prendreEssai('renvoi-verif', emailNorm, 3))) return res.status(429).json({ error: 'Trop de demandes. Réessayez dans une heure.' });
      await creerEtEnvoyerVerification(emailNorm, compte.data?.prenom || '').catch(e => console.error('Renvoi vérification échoué:', e));
      return res.status(200).json({ ok: true });
    }

    // ── connexion-locataire ──
    if (action === 'connexion-locataire') {
      const { email, motdepasse } = req.body;
      const emailNorm = (email || '').trim().toLowerCase();
      if (!emailNorm || !motdepasse) return res.status(400).json({ error: 'Email et mot de passe requis' });
      const idTentative = `locataire:${emailNorm}`;
      const minutesRestantes = await verifierBlocage(idTentative);
      if (minutesRestantes) return res.status(429).json({ error: `Trop de tentatives. Réessayez dans ${minutesRestantes} min, ou utilisez « Mot de passe oublié ».` });
      const auth = await selectUn('comptes_auth', 'email', emailNorm, 'motdepasse_hache');
      if (!auth || !bcrypt.compareSync(motdepasse, auth.motdepasse_hache)) {
        await new Promise(r => setTimeout(r, 300));
        const { bloque } = await enregistrerEchec(idTentative);
        return res.status(401).json({ error: bloque ? 'Trop de tentatives. Compte bloqué 30 minutes. Utilisez « Mot de passe oublié ».' : 'Email ou mot de passe incorrect' });
      }
      await reinitialiserTentatives(idTentative);
      const profil = await selectUn('comptes', 'email', emailNorm, 'data');
      const token = signerSession({ role: 'locataire', email: emailNorm, exp: Date.now() + SESSION_LONGUE * 1000 }, SESSION_SECRET);
      res.setHeader('Set-Cookie', cookieSession('sp_locataire', token, SESSION_LONGUE));
      return res.status(200).json({ ok: true, email: emailNorm, compte: profil?.data || {} });
    }

    // ── connexion-retour-paiement : reconnexion automatique après un paiement ──
    // effectué depuis un lien reçu par email (session éventuellement absente
    // ou expirée dans ce navigateur). Le jeton est signé côté serveur au moment
    // de la création du lien Stripe, valable 30 minutes, à usage limité à CE
    // retour de paiement (voir /api/paiement, action creer-lien-paiement).
    if (action === 'connexion-retour-paiement') {
      const { jeton } = req.body;
      const payload = jeton ? verifierSession(jeton, SESSION_SECRET) : null;
      if (!payload || payload.role !== 'paiement-retour' || !payload.email) {
        return res.status(401).json({ error: 'Jeton de reconnexion invalide ou expiré' });
      }
      const emailNorm = payload.email;
      const profil = await selectUn('comptes', 'email', emailNorm, 'data');
      if (!profil) return res.status(404).json({ error: 'Compte introuvable' });
      const token = signerSession({ role: 'locataire', email: emailNorm, exp: Date.now() + SESSION_LONGUE * 1000 }, SESSION_SECRET);
      res.setHeader('Set-Cookie', cookieSession('sp_locataire', token, SESSION_LONGUE));
      return res.status(200).json({ ok: true, email: emailNorm, compte: profil.data || {} });
    }

    // ── demander-code-mdp-locataire : envoie un code à 6 chiffres par email ──
    // Le code n'est JAMAIS renvoyé au navigateur : il part uniquement par email.
    // Le navigateur reçoit une "demande" signée, à renvoyer avec le code. La
    // réponse est la même que le compte existe ou non.
    if (action === 'demander-code-mdp-locataire') {
      const emailNorm = normaliserEmail(req.body.email);
      if (!emailNorm.includes('@')) return res.status(400).json({ error: 'Email requis' });
      if (!(await prendreEssai('mdp-envoi', emailNorm, MAX_CODES_PAR_HEURE))) {
        return res.status(429).json({ error: 'Trop de codes demandés. Réessayez dans une heure.' });
      }
      const code = String(crypto.randomInt(100000, 1000000));
      const compte = await selectUn('comptes', 'email', emailNorm, 'email');
      if (compte) await envoyerCodeMdp(emailNorm, code);
      const demande = signerSession({
        role: 'reinit-mdp', email: emailNorm,
        empreinte: empreinteCode(emailNorm, code, SESSION_SECRET),
        exp: Date.now() + DUREE_CODE_MS,
      }, SESSION_SECRET);
      return res.status(200).json({ ok: true, demande });
    }

    // ── reinitialiser-mdp-locataire : exige le code reçu par email ──
    if (action === 'reinitialiser-mdp-locataire') {
      const { nouveauMotdepasse, code, demande } = req.body;
      const emailNorm = normaliserEmail(req.body.email);
      if (!emailNorm || !nouveauMotdepasse || !code || !demande) return res.status(400).json({ error: 'Champs requis manquants' });
      if (typeof nouveauMotdepasse !== 'string' || nouveauMotdepasse.length < 8) return res.status(400).json({ error: 'Le mot de passe doit contenir au moins 8 caractères' });
      const payload = verifierSession(demande, SESSION_SECRET);
      if (!payload || payload.role !== 'reinit-mdp' || payload.email !== emailNorm) {
        return res.status(401).json({ error: 'Code expiré. Demandez un nouveau code.', codeInvalide: true });
      }
      if (!(await prendreEssai('mdp-essai', emailNorm, MAX_ESSAIS_CODE_PAR_HEURE))) {
        return res.status(429).json({ error: 'Trop de tentatives. Réessayez dans une heure.' });
      }
      const attendu = Buffer.from(String(payload.empreinte));
      const recu = Buffer.from(empreinteCode(emailNorm, String(code).trim(), SESSION_SECRET));
      if (attendu.length !== recu.length || !crypto.timingSafeEqual(attendu, recu)) {
        return res.status(401).json({ error: 'Code incorrect. Réessayez.', codeInvalide: true });
      }
      const compte = await selectUn('comptes', 'email', emailNorm, 'email');
      if (!compte) return res.status(401).json({ error: 'Code incorrect. Réessayez.', codeInvalide: true });
      const motdepasseHache = bcrypt.hashSync(nouveauMotdepasse, 10);
      await upsert('comptes_auth', { email: emailNorm, motdepasse_hache: motdepasseHache, updated_at: new Date().toISOString() });
      await reinitialiserTentatives(`locataire:${emailNorm}`);
      return res.status(200).json({ ok: true });
    }

    // ── sauvegarder-compte (profil uniquement, jamais le mot de passe) ──
    if (action === 'sauvegarder-compte') {
      const { email, data } = req.body;
      const emailNorm = (email || '').trim().toLowerCase();
      if (!emailNorm || !data) return res.status(400).json({ error: 'Champs requis manquants' });
      const session = await sessionActive(req, ['locataire', 'proprio', 'admin'], SESSION_SECRET);
      if (!session) return res.status(401).json({ error: 'Non authentifié' });
      if (session.role === 'locataire' && session.email !== emailNorm) return res.status(403).json({ error: 'Vous ne pouvez modifier que votre propre profil' });
      const { prenom, nom, telephone, adresse, codePostal, ville, reservations } = data;
      // On complète le compte existant : l'état de vérification de l'email est conservé
      const existant = (await selectUn('comptes', 'email', emailNorm, 'data'))?.data || {};
      await upsert('comptes', { email: emailNorm, data: { ...existant, prenom, nom, telephone, adresse, codePostal, ville, reservations } });
      return res.status(200).json({ ok: true });
    }

    // ── supprimer-mon-compte (RGPD) ──
    if (action === 'supprimer-mon-compte') {
      const session = await sessionActive(req, ['locataire'], SESSION_SECRET);
      if (!session) return res.status(401).json({ error: 'Non authentifié' });
      await supprimerUn('comptes', 'email', session.email);
      await supprimerUn('comptes_auth', 'email', session.email);
      res.setHeader('Set-Cookie', cookieEffacer('sp_locataire'));
      return res.status(200).json({ ok: true });
    }

    // ── deconnexion ──
    if (action === 'deconnexion') {
      const { roles } = req.body;
      const liste = Array.isArray(roles) && roles.length ? roles : ['admin', 'proprio', 'locataire'];
      res.setHeader('Set-Cookie', liste.map(r => cookieEffacer(`sp_${r}`)));
      return res.status(200).json({ ok: true });
    }

    // ── verifier-session (restaure l'état de connexion au chargement de l'app) ──
    if (action === 'verifier-session') {
      const session = await sessionActive(req, ['admin', 'proprio', 'locataire'], SESSION_SECRET);
      if (!session) return res.status(200).json({ role: null });
      if (session.role === 'locataire') {
        const profil = await selectUn('comptes', 'email', session.email, 'data');
        return res.status(200).json({ role: 'locataire', email: session.email, compte: profil?.data || {} });
      }
      return res.status(200).json({ role: session.role });
    }

    return res.status(400).json({ error: 'Action inconnue' });
  } catch (e) {
    console.error(`Erreur auth/${action}:`, e);
    return res.status(500).json({ error: 'Erreur serveur. Réessayez dans un instant.' });
  }
}
