// Module d'envoi d'emails — appelle la fonction serverless /api/envoyer-email
// qui elle-même contacte Resend de façon sécurisée.

// Les emails et SMS libres ci-dessous ne partent que si la propriétaire ou l'admin
// est connecté(e). Ce qu'un client déclenche passe par notifier() : le serveur
// relit la réservation et rédige lui-même le message (lib/messagerie.js).
// Types : "nouvelle-demande", "edl-a-valider" (email + SMS à la propriétaire),
// "annulation" (email au client).
export async function notifier(type, ref) {
  try {
    const reponse = await fetch('/api/envoyer-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ type, ref }),
    });
    if (!reponse.ok) console.error('Erreur notification:', type, await reponse.json().catch(() => ({})));
    return reponse.ok;
  } catch (e) {
    console.error('Erreur réseau notification:', e);
    return false;
  }
}

async function envoyerEmail(destinataire, sujet, html) {
  try {
    const reponse = await fetch('/api/envoyer-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ destinataire, sujet, html }),
    });
    if (!reponse.ok) {
      const err = await reponse.json().catch(() => ({}));
      console.error('Erreur envoi email:', err);
      return false;
    }
    return true;
  } catch (e) {
    console.error('Erreur réseau envoi email:', e);
    return false;
  }
}

// Convertit un numéro français saisi localement (ex : "06 12 34 56 78") au
// format international attendu par Twilio (ex : "+33612345678")
function normaliserTelephoneFR(tel) {
  const chiffres = (tel || "").replace(/\D/g, "");
  if (chiffres.startsWith("33") && chiffres.length === 11) return "+" + chiffres;
  if (chiffres.startsWith("0") && chiffres.length === 10) return "+33" + chiffres.slice(1);
  return chiffres ? "+" + chiffres : null;
}

async function envoyerSms(destinataire, message) {
  try {
    const reponse = await fetch('/api/envoyer-sms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ destinataire, message }),
    });
    if (!reponse.ok) {
      const err = await reponse.json().catch(() => ({}));
      console.error('Erreur envoi SMS:', err);
      return false;
    }
    return true;
  } catch (e) {
    console.error('Erreur réseau envoi SMS:', e);
    return false;
  }
}

// Lien vers l'espace locataire "Mon compte" (suivi, paiement, états des lieux, facture).
const LIEN_ESPACE_LOCATAIRE = "https://mypiscineprivee.com/";

// ─── SMS : demande acceptée, invitation à payer ──────────────────────────────
// Envoyé au client dès que la propriétaire valide sa demande. Le lien de
// paiement est directement cliquable depuis le téléphone : c'est l'étape où
// l'on perd le plus de clients si l'information reste enfouie dans un email.
export async function envoyerSmsInvitationPaiement(reservation, paiement) {
  const destinataire = normaliserTelephoneFR(reservation.telephone);
  if (!destinataire) return false;
  const message = `My Piscine Privée : bonne nouvelle, votre demande du ${reservation.date} de ${formatHeureEmail(reservation.heureDebut)} à ${formatHeureEmail(reservation.heureFin)} est acceptée ! Réglez ${formatEurEmail(paiement.montant)} ici pour garantir votre créneau : ${paiement.url} (le créneau reste ouvert aux autres tant qu'il n'est pas réglé). Réf ${reservation.ref}`;
  return envoyerSms(destinataire, message);
}

// ─── Email : code promo reçu suite à une bonne note ──────────────────────────
export async function envoyerEmailCodePromo(reservation, note, promo) {
  const html = enveloppe(`
    <h2 style="font-family:'Tenor Sans','Gill Sans','Trebuchet MS',Arial,sans-serif; font-weight:400; font-size:24px; line-height:1.25; color:#0d1a24; margin-top: 0;">Un code promo rien que pour vous !</h2>
    <p style="color: #0d1a24; font-size:15px;">Bonjour ${reservation.prenom}, suite à votre venue, la propriétaire vous a attribué la note de <strong>${"⭐".repeat(note)}</strong> — merci d'avoir été un(e) locataire exemplaire !</p>
    <p style="color: #0d1a24; font-size:15px;">Pour vous remercier, voici un code de réduction de <strong>-${promo.taux}%</strong> à utiliser sur votre prochaine réservation :</p>
    <div style="text-align:center; margin: 22px 0;">
      <div style="display:inline-block; background:#0d1a24; border-radius:3px; padding:14px 28px;">
        <div style="font-size:26px; font-weight:900; letter-spacing:4px; color:#fff; font-family:monospace;">${promo.code}</div>
      </div>
    </div>
    <p style="color: #5f6b75; font-size:13px; text-align:center;">Valable jusqu'au <strong>${promo.expiration}</strong> · usage unique</p>
    <p style="color: #0d1a24; font-size:15px;">À très bientôt à la piscine ! </p>
  `);
  return envoyerEmail(reservation.email, `-${promo.taux}% sur votre prochaine réservation !`, html);
}

// ─── Email : remboursement commercial effectué ───────────────────────────────
export async function envoyerEmailRemboursementCommercial(reservation, montantDemande, fraisGestion, netRembourse) {
  const html = enveloppe(`
    <h2 style="font-family:'Tenor Sans','Gill Sans','Trebuchet MS',Arial,sans-serif; font-weight:400; font-size:24px; line-height:1.25; color:#0d1a24; margin-top: 0;">Remboursement effectué</h2>
    <p style="color: #0d1a24; font-size:15px;">Bonjour ${reservation.prenom}, un remboursement commercial vient d'être effectué sur votre réservation <strong>${reservation.ref}</strong> :</p>
    <table style="width: 100%; margin: 16px 0;">
      ${ligneInfo('Montant du geste commercial', formatEurEmail(montantDemande))}
      ${ligneInfo('Frais de gestion (25%)', '− ' + formatEurEmail(fraisGestion))}
      ${ligneInfo('Montant remboursé', formatEurEmail(netRembourse))}
    </table>
    <p style="color: #0d1a24; font-size:15px;">La somme de <strong>${formatEurEmail(netRembourse)}</strong> sera recréditée sur votre moyen de paiement d'origine sous quelques jours (délai bancaire habituel).</p>
  `);
  return envoyerEmail(reservation.email, `Remboursement effectué — ${reservation.ref}`, html);
}

// ─── Templates ──────────────────────────────────────────────────────────────
function enveloppe(contenu) {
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
    </div>
  `;
}

function ligneInfo(label, valeur) {
  return `<tr><td style="padding: 4px 0; color: #4c5b66; font-size:15px;">${label}</td><td style="padding: 4px 0; color: #0d1a24; font-size:15px; font-weight: 600; text-align: right;">${valeur}</td></tr>`;
}

function formatEurEmail(n) { return (n || 0).toFixed(2).replace(".", ",") + " €"; }

// Formate une heure décimale pour email : 14 → "14h00", 14.5 → "14h30"
function formatHeureEmail(h) {
  const n = parseFloat(h);
  const heure = Math.floor(n) % 24;
  const minutes = Math.round((n - Math.floor(n)) * 60);
  return `${heure}h${String(minutes).padStart(2, "0")}`;
}

// ─── Email : réservation acceptée (au locataire) ─────────────────────────────
export async function envoyerEmailAcceptation(reservation) {
  const p = reservation.paiement;
  let blocPaiement = "";
  if (p?.statut === "paye") {
    // Cas rare : paiement déjà confirmé au moment de l'envoi de cet email
    blocPaiement = `
    <div style="background: #f4f8fb; border: 1.5px solid #9fb0bd; border-radius:3px; padding: 14px 16px; margin: 16px 0;">
      <div style="font-size:15px; font-weight: 700; color: #1f5f93; margin-bottom: 4px;">Paiement effectué</div>
      <div style="font-size:15px; color: #0d1a24;">
        Votre règlement de <strong>${formatEurEmail(p.montantPaye ?? p.montant)}</strong> a bien été reçu.
        ${reservation.modePaiement === "especes"
          ? ` Le solde de ${formatEurEmail((reservation.totalGeneral || reservation.prix || 0) - (p.montantPaye ?? p.montant))} sera à régler en espèces sur place.`
          : ""}
      </div>
    </div>`;
  } else if (p?.url) {
    // Cas nominal : lien de paiement envoyé à l'acceptation
    blocPaiement = `
    <div style="background: #f4f8fb; border: 1.5px solid #9fb0bd; border-radius:3px; padding: 16px; margin: 16px 0; text-align: center;">
      <div style="font-size:15px; font-weight: 700; color: #1f5f93; margin-bottom: 6px;">Dernière étape : le règlement</div>
      <div style="font-size:15px; color: #0d1a24; margin-bottom: 12px;">
        ${reservation.modePaiement === "especes"
          ? `Réglez l'acompte de <strong>${formatEurEmail(p.montant)}</strong> pour confirmer définitivement votre réservation. Le solde de ${formatEurEmail((reservation.totalGeneral || reservation.prix || 0) - p.montant)} sera à régler en espèces sur place.`
          : `Réglez <strong>${formatEurEmail(p.montant)}</strong> pour confirmer définitivement votre réservation.`}
      </div>
      <a href="${p.url}" style="display: inline-block; background:#0d1a24; color: #fff; text-decoration: none; font-weight: 700; font-size:15px; padding: 12px 28px; border-radius:3px;">
        Payer ${formatEurEmail(p.montant)} en ligne
      </a>
      <div style="font-size:13px; color: #4c5b66; margin-top: 10px;">Paiement sécurisé par Stripe. Vous retrouverez aussi ce lien dans votre espace "Mon compte".</div>
    </div>
    <p style="color: #77500f; font-size:15px; background: #fbf5ea; border-radius:3px; padding: 10px 14px; margin: 0 0 16px;">
      <strong>Votre créneau n'est pas encore garanti.</strong> D'autres personnes peuvent avoir demandé le même horaire — le premier qui règle obtient la réservation. Nous vous conseillons de payer rapidement pour ne pas risquer de le voir attribué à quelqu'un d'autre.
    </p>`;
  }
  const html = enveloppe(`
    <h2 style="font-family:'Tenor Sans','Gill Sans','Trebuchet MS',Arial,sans-serif; font-weight:400; font-size:24px; line-height:1.25; color:#0d1a24; margin-top: 0;">Réservation acceptée !</h2>
    <p style="color: #0d1a24; font-size:15px;">Bonne nouvelle ${reservation.prenom}, votre demande de réservation a été acceptée !</p>
    <table style="width: 100%; margin: 16px 0;">
      ${ligneInfo('Référence', reservation.ref)}
      ${ligneInfo('Date', reservation.date)}
      ${ligneInfo('Créneau', `${formatHeureEmail(reservation.heureDebut)} → ${formatHeureEmail(reservation.heureFin)}`)}
    </table>
    ${blocPaiement}
    <p style="color: #0d1a24; font-size:15px;">Le jour de votre venue, vous pourrez réaliser l'état des lieux d'entrée et de sortie directement depuis votre espace "Mon compte".</p>
    <div style="text-align:center; margin: 18px 0;">
      <a href="${LIEN_ESPACE_LOCATAIRE}" style="display:inline-block; background:#fff; color:#1f5f93; border:1.5px solid #1f5f93; text-decoration:none; font-weight:700; font-size:15px; padding:11px 26px; border-radius:3px;">Accéder à mon espace</a>
    </div>
    <p style="color: #0d1a24; font-size:15px;">À bientôt ! </p>
  `);
  return envoyerEmail(reservation.email, `Réservation acceptée — ${reservation.ref}`, html);
}

// ─── Email : réservation refusée (au locataire) ──────────────────────────────
export async function envoyerEmailRefus(reservation) {
  const html = enveloppe(`
    <h2 style="font-family:'Tenor Sans','Gill Sans','Trebuchet MS',Arial,sans-serif; font-weight:400; font-size:24px; line-height:1.25; color: #a8322a; margin-top: 0;">Demande non acceptée</h2>
    <p style="color: #0d1a24; font-size:15px;">Bonjour ${reservation.prenom}, le propriétaire n'a pas pu accepter votre demande pour le créneau suivant :</p>
    <table style="width: 100%; margin: 16px 0;">
      ${ligneInfo('Référence', reservation.ref)}
      ${ligneInfo('Date', reservation.date)}
      ${ligneInfo('Créneau', `${formatHeureEmail(reservation.heureDebut)} → ${formatHeureEmail(reservation.heureFin)}`)}
    </table>
    ${reservation.motifRefus ? `<p style="color: #0d1a24; font-size:15px; font-style: italic;">"${reservation.motifRefus}"</p>` : ''}
    <p style="color: #0d1a24; font-size:15px;">Vous serez remboursé(e) intégralement. N'hésitez pas à choisir un autre créneau.</p>
  `);
  return envoyerEmail(reservation.email, `Demande refusée — ${reservation.ref}`, html);
}

// ─── Email : réservation annulée après acceptation (au locataire) ───────────
export async function envoyerEmailAnnulation(reservation) {
  const montantRembourse = reservation.paiement?.rembourse ? reservation.paiement.montantRembourseStripe : (reservation.montantRembourse ?? null);
  const dejaPayeMaisPasRembourse = reservation.paiement?.statut === "paye" && !reservation.paiement?.rembourse;
  let texteRemboursement;
  if (montantRembourse != null && reservation.paiement?.rembourse) {
    texteRemboursement = `Vous avez été remboursé(e) de <strong>${formatEurEmail(montantRembourse)}</strong> sur votre moyen de paiement d'origine (délai habituel de quelques jours selon votre banque).`;
  } else if (dejaPayeMaisPasRembourse) {
    texteRemboursement = "Votre remboursement est en cours de traitement, vous recevrez une confirmation séparée.";
  } else {
    texteRemboursement = "Aucune somme n'avait été prélevée, vous n'avez rien à faire.";
  }
  const html = enveloppe(`
    <h2 style="font-family:'Tenor Sans','Gill Sans','Trebuchet MS',Arial,sans-serif; font-weight:400; font-size:24px; line-height:1.25; color: #a8322a; margin-top: 0;">Réservation annulée</h2>
    <p style="color: #0d1a24; font-size:15px;">Bonjour ${reservation.prenom}, votre réservation pourtant confirmée a dû être annulée :</p>
    <table style="width: 100%; margin: 16px 0;">
      ${ligneInfo('Référence', reservation.ref)}
      ${ligneInfo('Date', reservation.date)}
      ${ligneInfo('Créneau', `${formatHeureEmail(reservation.heureDebut)} → ${formatHeureEmail(reservation.heureFin)}`)}
    </table>
    ${reservation.motifAnnulation ? `<p style="color: #0d1a24; font-size:15px; font-style: italic;">"${reservation.motifAnnulation}"</p>` : ''}
    <p style="color: #0d1a24; font-size:15px;">${texteRemboursement} Nous sommes désolés pour la gêne occasionnée.</p>
  `);
  return envoyerEmail(reservation.email, `Réservation annulée — ${reservation.ref}`, html);
}

// ─── Email : créneau perdu au profit d'un autre client plus rapide à payer ───
export async function envoyerEmailCreneauPerdu(reservation) {
  const html = enveloppe(`
    <h2 style="font-family:'Tenor Sans','Gill Sans','Trebuchet MS',Arial,sans-serif; font-weight:400; font-size:24px; line-height:1.25; color: #a8322a; margin-top: 0;">Créneau attribué à un autre client</h2>
    <p style="color: #0d1a24; font-size:15px;">Bonjour ${reservation.prenom}, votre demande avait bien été acceptée, mais un autre client a réglé ce créneau avant vous :</p>
    <table style="width: 100%; margin: 16px 0;">
      ${ligneInfo('Référence', reservation.ref)}
      ${ligneInfo('Date', reservation.date)}
      ${ligneInfo('Créneau', `${formatHeureEmail(reservation.heureDebut)} → ${formatHeureEmail(reservation.heureFin)}`)}
    </table>
    <p style="color: #0d1a24; font-size:15px;">Aucune somme ne vous a été prélevée. N'hésitez pas à choisir un autre créneau disponible — n'attendez pas trop longtemps pour régler la prochaine fois afin de garantir votre place !</p>
  `);
  return envoyerEmail(reservation.email, `Créneau attribué à un autre client — ${reservation.ref}`, html);
}
