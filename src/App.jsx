import { useState, useMemo, useEffect, useCallback, useRef } from "react";
import {
  chargerAnnonce, sauvegarderAnnonce,
  chargerDisponibilites, sauvegarderDisponibilitesPartiel, supprimerDateDisponibilite,
  chargerDonnees, sauvegarderReservation, verifierCodePromo, compteExiste,
  sauvegarderCompte,
  chargerInventaire, sauvegarderInventaireItem, supprimerInventaireItem,
  chargerElementsEdl, sauvegarderElementsEdl,
  chargerExtras, sauvegarderExtras, supprimerExtra,
  chargerBanqueImages, sauvegarderImageBanque, supprimerImageBanque,
  sauvegarderCodePromo,
  sauvegarderNoteLocataire,
  chargerConfig, sauvegarderConfig,
  supprimerToutesReservations, supprimerToutesNotesLocataires, supprimerTousCodesPromo,
  ecouterAnnonce,
} from "./supabase.js";
import {
  envoyerEmailAcceptation,
  envoyerEmailRefus, envoyerEmailAnnulation,
  envoyerEmailCodePromo, envoyerEmailRemboursementCommercial,
  envoyerSmsInvitationPaiement, notifier,
} from "./emails.js";
import {
  TARIF_BASE, TARIF_SOIREE, PAS, MIN_SLOTS, FORMULES_GROUPE,
  extrasProposes, calculerMontants, calculerPenalite, montantEncaisse,
} from "../lib/tarifs.js";

// ─── Constantes ───────────────────────────────────────────────────────────────
// Accès caché aux espaces propriétaire et admin : aucun bouton n'est visible sur
// le site public. Pour se connecter, taper l'URL avec le "hash" secret, ex. :
//   mypiscineprivee.com/#acces-gestion   → connexion propriétaire
//   mypiscineprivee.com/#acces-admin     → connexion admin
// Modifiables librement ci-dessous (mettre à jour ses favoris en conséquence).
const HASH_ACCES_PROPRIO = "#acces-gestion";
const HASH_ACCES_ADMIN = "#acces-admin";
const REGLEMENT = `RÈGLEMENT INTÉRIEUR – PISCINE PRIVÉE

1. Accès réservé aux personnes inscrites sur la réservation.
2. Douche obligatoire avant l'entrée dans l'eau.
3. Pas de verre ni bouteille en verre dans l'espace piscine.
4. Les enfants de moins de 12 ans doivent être surveillés en permanence par un adulte.
5. Interdiction de plonger (fond peu profond).
6. Respecter les horaires réservés — entrée et sortie ponctuelles.
7. Laisser les lieux dans l'état initial : mobilier replacé, déchets jetés.
8. Tout dégât constaté sera facturé au locataire.
9. Le propriétaire décline toute responsabilité en cas d'accident lié au non-respect du règlement.
10. En cas de problème, contacter immédiatement le propriétaire.`;

const MOBILIER = ["Transat 1","Transat 2","Transat 3","Table basse","Parasol","Douche extérieure","Portail d'accès","Local technique","Escalier piscine"];



// Emoji suggérés pour illustrer un extra rapidement, sans avoir à les taper
const EMOJI_SUGGESTIONS = [
  "🏊","🛟","🔵","🟠","🦺","🩱","🏖️","🌂","🕶️","💦",
  "🍖","🍹","🧊","🥤","🍉","🎉","🎈","🎊","🎁","🎯",
  "🎵","🔊","📸","🎮","🪁","🎪","🎨","🧺","🚲","⚽",
  "🏐","🎾","🥏","🌿","🌸","🌙","☀️","🔥","❄️","✨",
  "🚿","🧴","📦","🚗","🅿️","🧖","🛶","🏝️","⭐","💧",
];

// ─── Zone de signature (doigt sur mobile, souris sur ordinateur) ─────────────
// Utilisée à la fin de l'état des lieux : le locataire signe, la signature est
// convertie en image (dataURL) et jointe à l'état des lieux envoyé à la
// propriétaire pour validation.
function ZoneSignature({ onChange }) {
  const canvasRef = useRef(null);
  const dessinEnCours = useRef(false);
  const [vide, setVide] = useState(true);

  function coords(e) {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const src = e.touches ? e.touches[0] : e;
    return { x: (src.clientX - rect.left) * (canvas.width / rect.width), y: (src.clientY - rect.top) * (canvas.height / rect.height) };
  }
  function debut(e) {
    e.preventDefault();
    dessinEnCours.current = true;
    const ctx = canvasRef.current.getContext("2d");
    const { x, y } = coords(e);
    ctx.beginPath(); ctx.moveTo(x, y);
  }
  function trace(e) {
    if (!dessinEnCours.current) return;
    e.preventDefault();
    const ctx = canvasRef.current.getContext("2d");
    ctx.strokeStyle = "#0d1a24"; ctx.lineWidth = 2.5; ctx.lineCap = "round";
    const { x, y } = coords(e);
    ctx.lineTo(x, y); ctx.stroke();
    if (vide) setVide(false);
  }
  function fin() {
    if (!dessinEnCours.current) return;
    dessinEnCours.current = false;
    onChange(vide ? null : canvasRef.current.toDataURL("image/png"));
  }
  function effacer() {
    const canvas = canvasRef.current;
    canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height);
    setVide(true);
    onChange(null);
  }
  return (
    <div>
      <canvas ref={canvasRef} width={600} height={200}
        onMouseDown={debut} onMouseMove={trace} onMouseUp={fin} onMouseLeave={fin}
        onTouchStart={debut} onTouchMove={trace} onTouchEnd={fin}
        style={{ width: "100%", height: 120, background: "#fff", border: "1px dashed #d5dde3", borderRadius: 3, touchAction: "none", cursor: "crosshair" }} />
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 5 }}>
        <span style={{ fontSize: 11, color: "#4c5b66" }}>{vide ? "✍️ Signez ci-dessus (doigt ou souris)" : "✓ Signature enregistrée"}</span>
        {!vide && <button type="button" onClick={effacer} style={{ background: "none", border: "none", color: "#b5382c", fontSize: 12, cursor: "pointer", textDecoration: "underline" }}>Effacer</button>}
      </div>
    </div>
  );
}

function SelecteurEmoji({ onChoisir }) {
  return (
    <div style={{ display:"flex", flexWrap:"wrap", gap:6, marginTop:10, background:"#f9f9f9", borderRadius:3, padding:10, border:"1px solid #dfe4e8", maxHeight:160, overflowY:"auto" }}>
      {EMOJI_SUGGESTIONS.map(em => (
        <button key={em} onClick={()=>onChoisir(em)} type="button"
          style={{ width:34, height:34, borderRadius:3, border:"1px solid #dfe4e8", background:"#fff", fontSize:18, cursor:"pointer", display:"flex", alignItems:"center", justifyContent:"center" }}>
          {em}
        </button>
      ))}
    </div>
  );
}

// ─── Géolocalisation approximative par code postal ──────────────────────────
// Coordonnées (lat, lng) du centre de chaque département métropolitain, indexées
// par les 2 premiers chiffres du code postal. Sert à estimer la distance des
// clients SANS appel à une API externe (pas de clé, pas de réseau). L'estimation
// vise l'ordre de grandeur de la zone de chalandise, pas la précision au km.
const CENTROIDES_DEPT = {
  "01":[46.10,5.35],"02":[49.55,3.55],"03":[46.40,3.20],"04":[44.10,6.25],"05":[44.65,6.30],"06":[43.90,7.20],"07":[44.75,4.40],"08":[49.65,4.65],"09":[42.95,1.55],"10":[48.30,4.15],
  "11":[43.10,2.40],"12":[44.30,2.60],"13":[43.55,5.10],"14":[49.10,-0.30],"15":[45.10,2.65],"16":[45.70,0.15],"17":[45.75,-0.80],"18":[47.05,2.50],"19":[45.35,1.90],"21":[47.45,4.75],
  "22":[48.40,-2.85],"23":[46.05,2.05],"24":[45.15,0.75],"25":[47.15,6.35],"26":[44.70,5.15],"27":[49.10,1.05],"28":[48.35,1.35],"29":[48.25,-4.05],"2A":[41.75,9.00],"2B":[42.45,9.20],
  "30":[43.95,4.25],"31":[43.45,1.30],"32":[43.70,0.55],"33":[44.85,-0.55],"34":[43.65,3.45],"35":[48.15,-1.65],"36":[46.80,1.65],"37":[47.25,0.70],"38":[45.25,5.60],"39":[46.75,5.75],
  "40":[43.95,-0.75],"41":[47.60,1.35],"42":[45.75,4.15],"43":[45.05,3.85],"44":[47.35,-1.65],"45":[47.90,2.25],"46":[44.60,1.60],"47":[44.35,0.60],"48":[44.50,3.50],"49":[47.45,-0.55],
  "50":[49.10,-1.30],"51":[48.95,4.15],"52":[48.10,5.15],"53":[48.15,-0.65],"54":[48.75,6.15],"55":[48.95,5.35],"56":[47.85,-2.80],"57":[49.05,6.55],"58":[47.15,3.55],"59":[50.45,3.20],
  "60":[49.40,2.45],"61":[48.60,0.10],"62":[50.50,2.35],"63":[45.75,3.15],"64":[43.30,-0.80],"65":[43.05,0.15],"66":[42.60,2.55],"67":[48.60,7.55],"68":[47.85,7.25],"69":[45.75,4.65],
  "70":[47.65,6.15],"71":[46.65,4.55],"72":[48.00,0.20],"73":[45.50,6.45],"74":[46.05,6.45],"75":[48.85,2.35],"76":[49.65,1.05],"77":[48.60,2.95],"78":[48.80,1.90],"79":[46.45,-0.35],
  "80":[49.90,2.30],"81":[43.80,2.15],"82":[44.05,1.30],"83":[43.45,6.25],"84":[44.00,5.15],"85":[46.65,-1.30],"86":[46.55,0.45],"87":[45.90,1.25],"88":[48.15,6.45],"89":[47.80,3.55],
  "90":[47.60,6.85],"91":[48.50,2.25],"92":[48.85,2.25],"93":[48.90,2.45],"94":[48.75,2.45],"95":[49.05,2.15],
};
// Piscine (Écouflant, 49000) — point de référence pour les distances.
const PISCINE_COORD = [47.52, -0.52];

function toRad(d) { return d * Math.PI / 180; }
// Distance à vol d'oiseau (km) entre deux points GPS — formule de Haversine.
function distanceKm(a, b) {
  const R = 6371;
  const dLat = toRad(b[0] - a[0]), dLng = toRad(b[1] - a[1]);
  const s = Math.sin(dLat/2)**2 + Math.cos(toRad(a[0]))*Math.cos(toRad(b[0]))*Math.sin(dLng/2)**2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1-s)));
}
// Distance estimée (km) d'un code postal jusqu'à la piscine, via le centroïde
// de son département. Retourne null si le code postal est inexploitable.
function distanceDepuisPiscine(codePostal) {
  if (!codePostal || codePostal.length < 2) return null;
  const dept = codePostal.slice(0, 2);
  const coord = CENTROIDES_DEPT[dept];
  if (!coord) return null;
  return distanceKm(PISCINE_COORD, coord);
}

const ALL_HOURS = [7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23];
const TAMPON = 0.5; // tampon de 30 min avant et après chaque réservation
const ALL_SLOTS = ALL_HOURS.flatMap(h => [h, h + 0.5]); // créneaux de 30 min : 7:00, 7:30, ... 23:30
// Délai minimum entre la demande et le début de la session (en heures) : laisse
// à la propriétaire le temps de nettoyer et préparer la piscine. Un créneau qui
// commence dans moins de ce délai n'est pas réservable aujourd'hui. 0.75 = 45 min.
const DELAI_MIN_RESERVATION = 0.75;

// ─── Comptes Admin & Propriétaire ──────────────────────────────────────────────
// Les mots de passe ne sont plus ici : ils vivent uniquement dans les variables
// d'environnement Vercel (ADMIN_PASSWORD / PROPRIO_PASSWORD) et sont vérifiés
// côté serveur par /api/connexion-admin et /api/connexion-proprio.
const ADMIN_EMAIL = "admin@mapiscine.fr"; // identifiant seulement, aucun email n'y est envoyé
const PROPRIO_EMAIL = "aurelie.briand@yahoo.fr";
const JOURS = ["Lun","Mar","Mer","Jeu","Ven","Sam","Dim"];
const MOIS = ["Janvier","Février","Mars","Avril","Mai","Juin","Juillet","Août","Septembre","Octobre","Novembre","Décembre"];

// ─── Helpers ──────────────────────────────────────────────────────────────────

// Détail du prix pour affichage (en heures)
function detailPrix(adultes, enfants12, creneaux) {
  const normal = creneaux.filter(h => h < 20);
  const soir = creneaux.filter(h => h >= 20);
  return { normal: normal.length * PAS, soir: soir.length * PAS };
}
function formatEur(n) { return (n || 0).toFixed(2).replace(".", ",") + " €"; }
// Une réservation n'est définitivement réservée qu'une fois le paiement confirmé.
// Sert notamment à verrouiller l'état des lieux tant que la réservation n'est pas réglée.
function estPayee(r) { return r?.paiement?.statut === "paye"; }

// Une session est terminée si son jour est passé, OU si c'est aujourd'hui et que
// l'heure de fin est dépassée. Empêche de noter/clôturer une session en cours ou
// à venir le jour même (avant, r.date <= today() suffisait, ce qui autorisait la
// notation dès le matin d'une session de l'après-midi).
function sessionTerminee(reservation, maintenant = new Date()) {
  if (!reservation?.date) return false;
  const aujourdhuiISO = maintenant.toISOString().split("T")[0];
  if (reservation.date < aujourdhuiISO) return true;
  if (reservation.date > aujourdhuiISO) return false;
  const heureActuelle = maintenant.getHours() + maintenant.getMinutes() / 60;
  return heureActuelle >= parseFloat(reservation.heureFin);
}

// Ajoute automatiquement au contrôle de l'état des lieux les extras loués par
// CE locataire (barbecue, hamac, bouées…), en plus du mobilier fixe de la
// piscine — pas besoin de les ajouter à la main à chaque réservation.
function elementsEdlAvecExtras(elementsBase, extrasDisponibles, reservation) {
  const labelsExtras = (extrasDisponibles || [])
    .filter(e => (reservation?.extrasChoisis?.[e.id] || 0) > 0)
    .map(e => {
      const qte = reservation.extrasChoisis[e.id];
      const suffixe = e.type === "personne" && qte > 1 ? ` (×${qte})` : "";
      return `${e.emoji ? e.emoji + " " : ""}${e.nom}${suffixe}`;
    });
  return [...elementsBase, ...labelsExtras];
}

// ─── Facturation ────────────────────────────────────────────────────────────
// Numéro de facture affiché : le numéro légal figé (r.numeroFacture) s'il existe,
// sinon on retombe sur la référence technique pour les anciennes réservations.
function numeroFactureAffiche(r) {
  return r.numeroFacture || r.ref;
}
// Date de facture FIGÉE (attribuée au paiement, jamais recalculée). Pour les
// anciennes réservations sans date stockée, on retombe sur la date de session.
function dateFactureAffichee(r) {
  const iso = r.dateFacture || r.paiement?.datePaiement;
  if (iso) return new Date(iso).toLocaleDateString("fr-FR");
  return r.date || new Date().toLocaleDateString("fr-FR");
}
// Construit les lignes détaillées de la facture (partagé écran + impression).
function construireLignesFacture(r, extras) {
  const lignes = [];
  const detailPers = `${r.adultes} adulte${r.adultes > 1 ? "s" : ""}${r.enfants12 > 0 ? ` + ${r.enfants12} enfant${r.enfants12 > 1 ? "s" : ""}` : ""}${r.moins3 > 0 ? ` + ${r.moins3} bébé${r.moins3 > 1 ? "s" : ""}` : ""}`;
  const soir = r.creneaux?.some(h => h >= 20);
  lignes.push({
    label: "Location piscine privée",
    detail: `${padH(r.heureDebut)} → ${padH(r.heureFin)} · ${detailPers}${soir ? " · majoration soirée incluse" : ""}`,
    montant: r.prix,
  });
  const extrasRes = (extras || []).filter(e => r.extrasChoisis?.[e.id]);
  extrasRes.forEach(e => {
    const qte = r.extrasChoisis?.[e.id] || 0;
    const nb = e.type === "personne" ? qte : 1;
    const offert = e.id === "e1" && (r.prixBrut ?? r.prix) >= 30;
    lignes.push({
      label: `${e.emoji ? e.emoji + " " : ""}${e.nom}`,
      detail: e.type === "personne" ? `${e.tarif} € × ${nb}` : "Forfait",
      montant: offert ? 0 : e.tarif * nb,
      gratuit: offert,
    });
  });
  const remisePromo = r.remise > 0 ? r.prix * (r.remise / 100) : 0;
  const total = r.totalGeneral || r.prix;
  // Décomposition TVA si assujettie : le total est traité comme TTC.
  const tvaInfo = ASSUJETTI_TVA
    ? (() => {
        const ht = total / (1 + TAUX_TVA / 100);
        return { ht, tva: total - ht, ttc: total };
      })()
    : null;
  return { lignes, remisePromo, total, tvaInfo };
}
// Génère et imprime une facture A4 autonome, propre, tenant sur UNE page,
// indépendamment du reste de l'application (le window.print() global imprimait
// toute la page). Ouvre une fenêtre dédiée qui se ferme après impression.
function imprimerFactureA4(r, extras) {
  const { lignes, remisePromo, total, tvaInfo } = construireLignesFacture(r, extras);
  const esc = s => String(s ?? "").replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
  const ligneHtml = l => `
    <tr>
      <td class="desc"><span class="d1">${esc(l.label)}</span><span class="d2">${esc(l.detail)}</span></td>
      <td class="mt">${l.gratuit ? "Offert" : formatEur(l.montant)}</td>
    </tr>`;
  const mentionTva = ASSUJETTI_TVA
    ? `<tr class="tot-line"><td>Total HT</td><td>${formatEur(tvaInfo.ht)}</td></tr>
       <tr class="tot-line"><td>TVA ${TAUX_TVA} %</td><td>${formatEur(tvaInfo.tva)}</td></tr>
       <tr class="tot-final"><td>Total TTC</td><td>${formatEur(tvaInfo.ttc)}</td></tr>`
    : `<tr class="tot-final"><td>Total net à payer</td><td>${formatEur(total)}</td></tr>`;
  const mentionLegaleTva = ASSUJETTI_TVA
    ? `N° TVA intracommunautaire : ${esc(SOCIETE_EUID)}`
    : "TVA non applicable, art. 293 B du CGI.";
  const idFiscal = SOCIETE_SIRET
    ? `SIRET ${esc(SOCIETE_SIRET)} · ${esc(SOCIETE_RCS)}`
    : `SIREN ${esc(SOCIETE_SIREN)} · ${esc(SOCIETE_RCS)}`;
  const paiement = r.modePaiement === "especes"
    ? `<div class="pay">Règlement : espèces — acompte de ${formatEur(r.acompte)} réglé en ligne, reste de ${formatEur(r.resteARegler)} à régler sur place.</div>`
    : `<div class="pay">Règlement : carte bancaire — payé le ${dateFactureAffichee(r)}.</div>`;

  const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8">
  <title>Facture ${esc(numeroFactureAffiche(r))}</title>
  <style>
    @page { size: A4; margin: 14mm; }
    * { box-sizing: border-box; }
    body { font-family: -apple-system, "Segoe UI", Roboto, Arial, sans-serif; color: #1f2d3a; margin: 0; font-size: 12px; line-height: 1.5; }
    .sheet { max-width: 182mm; margin: 0 auto; }
    .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 1px solid #1f5f93; padding-bottom: 12px; margin-bottom: 16px; }
    .em { font-size: 18px; font-weight: 800; color: #1f5f93; }
    .em-sub { font-size: 11px; color: #4c5b66; }
    .fac-titre { text-align: right; }
    .fac-titre .t { font-size: 20px; font-weight: 800; letter-spacing: 1px; color: #1f2d3a; }
    .fac-titre .n { font-size: 13px; font-weight: 700; color: #1f5f93; }
    .fac-titre .dt { font-size: 11px; color: #4c5b66; }
    .parties { display: flex; justify-content: space-between; gap: 20px; margin-bottom: 16px; }
    .bloc { flex: 1; }
    .bloc h3 { font-size: 10px; text-transform: uppercase; letter-spacing: .5px; color: #4c5b66; margin: 0 0 4px; }
    .bloc p { margin: 0; font-size: 11.5px; }
    .bloc .nom { font-weight: 700; }
    table.items { width: 100%; border-collapse: collapse; margin-bottom: 14px; }
    table.items thead th { text-align: left; font-size: 10px; text-transform: uppercase; letter-spacing: .5px; color: #4c5b66; border-bottom: 1px solid #1f5f93; padding: 6px 4px; }
    table.items thead th:last-child { text-align: right; }
    table.items td { padding: 7px 4px; border-bottom: 1px solid #e6eef3; vertical-align: top; }
    td.desc .d1 { display: block; font-weight: 600; }
    td.desc .d2 { display: block; font-size: 10.5px; color: #4c5b66; }
    td.mt { text-align: right; white-space: nowrap; font-weight: 600; }
    table.totaux { width: 46%; margin-left: auto; border-collapse: collapse; }
    table.totaux td { padding: 4px 4px; font-size: 12px; }
    table.totaux td:last-child { text-align: right; white-space: nowrap; }
    tr.remise td { color: #1f5f93; }
    tr.tot-line td { color: #4c5b66; }
    tr.tot-final td { font-size: 14px; font-weight: 800; color: #1f5f93; border-top: 1px solid #1f5f93; padding-top: 8px; }
    .pay { margin: 14px 0; font-size: 11.5px; }
    .pied { margin-top: 20px; border-top: 1px solid #e6eef3; padding-top: 10px; font-size: 9.5px; color: #8a99a6; line-height: 1.6; }
    .merci { text-align: center; font-size: 11px; color: #1f5f93; margin-top: 10px; font-weight: 600; }
    @media print { .noprint { display: none; } }
  </style></head>
  <body><div class="sheet">
    <div class="head">
      <div>
        <div class="em">🏊 My Piscine Privée</div>
        <div class="em-sub">${esc(SOCIETE_NOM)} · Écouflant, Maine-et-Loire</div>
      </div>
      <div class="fac-titre">
        <div class="t">FACTURE</div>
        <div class="n">${esc(numeroFactureAffiche(r))}</div>
        <div class="dt">Émise le ${dateFactureAffichee(r)}</div>
        <div class="dt">Réf. réservation : ${esc(r.ref)}</div>
      </div>
    </div>
    <div class="parties">
      <div class="bloc">
        <h3>Émetteur</h3>
        <p class="nom">${esc(SOCIETE_NOM)}</p>
        <p>${esc(SOCIETE_FORME)}</p>
        <p>Capital social : ${esc(SOCIETE_CAPITAL)}</p>
        <p>${esc(SOCIETE_ADRESSE)}</p>
        <p>${idFiscal}</p>
        <p>${esc(EMAIL_CONTACT)}</p>
      </div>
      <div class="bloc">
        <h3>Facturé à</h3>
        <p class="nom">${esc(r.prenom || "")} ${esc(r.nom || "")}</p>
        ${r.email ? `<p>${esc(r.email)}</p>` : ""}
        <p>Session du ${esc(r.date)}</p>
      </div>
    </div>
    <table class="items">
      <thead><tr><th>Désignation</th><th>Montant</th></tr></thead>
      <tbody>${lignes.map(ligneHtml).join("")}</tbody>
    </table>
    <table class="totaux">
      ${r.remiseFidelite > 0 ? `<tr class="remise"><td>Remise fidélité -${r.remiseFidelite} %</td><td>offerte</td></tr>` : ""}
      ${remisePromo > 0 ? `<tr class="remise"><td>Code promo -${r.remise} %</td><td>-${formatEur(remisePromo)}</td></tr>` : ""}
      ${mentionTva}
    </table>
    ${paiement}
    <div class="pied">
      ${mentionLegaleTva}<br>
      ${esc(SOCIETE_NOM)} — ${esc(SOCIETE_FORME)} au capital de ${esc(SOCIETE_CAPITAL)} — ${esc(SOCIETE_ADRESSE)} — ${idFiscal}.<br>
      En cas de retard de paiement : pénalités au taux légal en vigueur et indemnité forfaitaire de recouvrement de 40 € (professionnels). Pas d'escompte pour paiement anticipé.
    </div>
    <div class="merci">Merci de votre confiance — My Piscine Privée 🏊</div>
    <div class="noprint" style="text-align:center;margin-top:24px">
      <button id="imprimer" style="padding:10px 24px;border:none;border-radius:8px;background:#1f5f93;color:#fff;font-size:14px;font-weight:700;cursor:pointer">🖨️ Imprimer / Enregistrer en PDF</button>
    </div>
  </div>
  </body></html>`;

  const w = window.open("", "_blank");
  if (!w) { alert("Autorise les fenêtres pop-up pour imprimer la facture."); return; }
  w.document.open();
  w.document.write(html);
  w.document.close();
  w.document.getElementById("imprimer").onclick = () => w.print();
  setTimeout(() => w.print(), 300);
}

// L'état des lieux de sortie n'a de sens qu'en toute fin de session : on
// l'ouvre 30 minutes avant l'heure de fin, et il reste accessible ensuite
// (un locataire qui traîne un peu doit toujours pouvoir le remplir).
const MINUTES_AVANT_SORTIE = 30;
function sortieAutorisee(reservation, maintenant = new Date()) {
  if (!reservation) return false;
  const aujourdhuiISO = maintenant.toISOString().split("T")[0];
  if (reservation.date < aujourdhuiISO) return true;   // session déjà passée
  if (reservation.date > aujourdhuiISO) return false;  // pas encore le jour J
  const heureActuelle = maintenant.getHours() + maintenant.getMinutes() / 60;
  return heureActuelle >= parseFloat(reservation.heureFin) - MINUTES_AVANT_SORTIE / 60;
}

// L'état des lieux d'entrée ne s'ouvre qu'à partir de l'heure de début RÉELLE de
// la session (pas avant), et pas avant le jour J. Empêche de le remplir en
// avance — le locataire doit être sur place, la session commencée.
const MINUTES_AVANT_ENTREE = 0;
function entreeAutorisee(reservation, maintenant = new Date()) {
  if (!reservation) return false;
  const aujourdhuiISO = maintenant.toISOString().split("T")[0];
  if (reservation.date < aujourdhuiISO) return true;   // jour déjà passé (rattrapage)
  if (reservation.date > aujourdhuiISO) return false;  // pas encore le jour J
  const heureActuelle = maintenant.getHours() + maintenant.getMinutes() / 60;
  return heureActuelle >= parseFloat(reservation.heureDebut) - MINUTES_AVANT_ENTREE / 60;
}

// ─── Compression d'image ─────────────────────────────────────────────────────
// Les photos de téléphone pèsent 3 à 10 Mo. Encodées en base64 pour être
// stockées, elles dépassent les limites de la base de données et l'enregistrement
// échoue silencieusement. On les redimensionne donc avant tout enregistrement :
// 1600 px sur le plus grand côté en JPEG qualité 0,82 suffit largement pour un
// affichage web et ramène le poids autour de 200 à 400 Ko.
function compresserImage(file, maxDimension = 1600, qualite = 0.82) {
  return new Promise((resolve, reject) => {
    const lecteur = new FileReader();
    lecteur.onerror = () => reject(new Error("Lecture du fichier impossible"));
    lecteur.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Image illisible"));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDimension || height > maxDimension) {
          const ratio = Math.min(maxDimension / width, maxDimension / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement("canvas");
        canvas.width = width; canvas.height = height;
        const ctx = canvas.getContext("2d");
        // Fond blanc : évite qu'un PNG transparent devienne noir en JPEG
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", qualite));
      };
      img.src = lecteur.result;
    };
    lecteur.readAsDataURL(file);
  });
}
function today() { return new Date().toISOString().split("T")[0]; }
function padH(h) {
  const n = parseFloat(h);
  const heure = Math.floor(n) % 24;
  const minutes = Math.round((n - Math.floor(n)) * 60);
  return String(heure).padStart(2, "0") + ":" + String(minutes).padStart(2, "0");
}
// Durée lisible à partir d'un nombre de créneaux de 30 min : 2 → "1h", 3 → "1h30"
function formatDuree(nbSlots) {
  const heures = Math.floor(nbSlots * PAS);
  const demi = nbSlots % 2 !== 0;
  if (heures === 0) return "30 min";
  return `${heures}h${demi ? "30" : ""}`;
}
// Heure décimale → "HH:MM:SS" (pour construire des Date)
function heureToTime(h) {
  const n = parseFloat(h);
  const heure = Math.floor(n);
  const minutes = Math.round((n - heure) * 60);
  return `${String(heure).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:00`;
}
function isoDate(y, m, d) { return `${y}-${String(m+1).padStart(2,"0")}-${String(d).padStart(2,"0")}`; }

function genererCodePromo() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "PISCINE-";
  for (let i = 0; i < 5; i++) code += chars[Math.floor(Math.random() * chars.length)];
  const exp = new Date();
  exp.setMonth(exp.getMonth() + 1);
  return { code, expiration: exp.toLocaleDateString("fr-FR"), dateExpISO: exp.toISOString().split("T")[0], utilise: false };
}

// Une réservation payée puis annulée ne retient plus son créneau
function occupeCreneau(r) {
  return r.paiement?.statut === "paye" && r.statut !== "annulee" && r.statut !== "refusee";
}

function heuresBloquees(reservations, date) {
  const blocked = new Set();
  // Seules les réservations effectivement PAYÉES bloquent le créneau — une
  // demande en attente ou acceptée mais non payée n'empêche pas d'autres
  // visiteurs de demander (et potentiellement obtenir) le même créneau.
  reservations.filter(r => r.date === date && occupeCreneau(r)).forEach(r => {
    const debut = parseFloat(r.heureDebut), fin = parseFloat(r.heureFin);
    // Tampon de 30 min avant et après la réservation
    for (let h = debut - TAMPON; h < fin + TAMPON; h += PAS) blocked.add(h);
  });
  return blocked;
}

// Pour une date donnée : retourne le statut créneau par créneau (pas de 30 min)
function statutHeures(disponibilites, reservations, date, maintenant = new Date()) {
  const plages = disponibilites[date] || [];
  const blocked = heuresBloquees(reservations, date);
  // Un créneau déjà commencé aujourd'hui, OU qui commence dans moins du délai
  // minimum de réservation (préparation/nettoyage), n'est plus réservable.
  const aujourdhuiISO = maintenant.toISOString().split("T")[0];
  const estAujourdhui = date === aujourdhuiISO;
  const heureActuelle = maintenant.getHours() + maintenant.getMinutes() / 60;
  const heureMiniReservable = heureActuelle + DELAI_MIN_RESERVATION;
  const result = {};
  ALL_SLOTS.forEach(h => {
    if (estAujourdhui && h < heureMiniReservable) { result[h] = "passe"; return; }
    const dispo = plages.some(p => h >= p.debut && h < p.fin);
    const res = reservations.find(r => r.date === date && occupeCreneau(r) && parseFloat(r.heureDebut) <= h && parseFloat(r.heureFin) > h);
    if (res) result[h] = "reserve";
    else if (blocked.has(h)) result[h] = "tampon";
    else if (dispo) result[h] = "libre";
    else result[h] = "ferme";
  });
  return result;
}

// Vérifie si une heure est libre
function heureLibre(disponibilites, reservations, date, h) {
  const statuts = statutHeures(disponibilites, reservations, date);
  return statuts[h] === "libre";
}

// Vérifie que les créneaux sélectionnés + tampons sont cohérents
function tamponsOk(disponibilites, reservations, date, creneaux) {
  if (creneaux.length === 0) return true;
  const statuts = statutHeures(disponibilites, reservations, date);
  const min = Math.min(...creneaux);
  const max = Math.max(...creneaux);
  // Le créneau de 30 min avant et celui après doivent être libres ou hors plage
  const avant = statuts[min - PAS];
  const apres = statuts[max + PAS]; // créneau de 30 min juste après la fin de la sélection
  if (avant === "reserve") return false;
  if (apres === "reserve") return false;
  return true;
}

// ─── Données annonce par défaut ───────────────────────────────────────────────
const ANNONCE_DEFAUT = {
  titre: "💦 Piscine chauffée & couverte à louer – détente, sport et plaisir au rendez-vous !",
  description: `Envie d'un moment de détente, d'un entraînement sportif ou d'un après-midi en famille ? Notre piscine privée s'adapte à toutes vos envies !

🏊 Piscine chauffée à 28°C, couverte, entretenue, de 11 m x 5 m, avec une profondeur de 1,10 m à 1,80 m : parfaite pour les longueurs sportives, les cours de natation, les jeux en famille ou simplement en solo-perso pour se relaxer.

🪑 Inclus gratuitement :
• 3 bains de soleil pour bronzer ou se reposer
• Fauteuils, table et chaises en extérieur
• Une tonnelle aménagée pour se détendre à l'ombre ou se changer en toute tranquillité
• 1 ballon de piscine pour s'amuser petits et grands
• 1 hamac flottant

👨‍👩‍👧‍👦 Idéal pour tous :
• Seul(e) pour se ressourcer
• Familles avec enfants (toujours la responsabilité exclusive de l'accompagnateur)
• Groupes d'amis en quête de fun
• Coachs sportifs et maîtres-nageurs pour organiser des cours ou séances privées
• Personnes âgées ou en rééducation pour un moment bien-être
• Couples en recherche d'un espace calme et agréable

🔒 Intimité modulable :
L'espace piscine est partiellement ouvert sur le jardin, mais reste discret (vis-à-vis léger). Pour plus d'intimité, des rideaux sont disponibles autour de la piscine et sous la tonnelle. Vous pouvez opter pour l'option « Zéro vis-à-vis » avec rideaux fermés et jardin/terrasse réservés.

🎉 Événements : Anniversaire, baby shower, moment entre amis, barbecue en famille ? Contactez-moi à l'avance pour organiser votre venue dans les meilleures conditions.`,
  adresse: "Écouflant", ville: "Écouflant", codePostal: "49000", pays: "France",
  capaciteMax: 10,
  equipements: {
    "piscineChauffee": true, "piscineCoverte": true, "piscineExterieure": false,
    "douche": true, "toilette": true, "jacuzzi": false, "sauna": false,
    "jardin": true, "transats": true, "tableChaises": true,
    "barbecue": true, "bouees": true, "jeuxExterieur": true,
    "tennis": false, "petanque": false, "wifi": false,
  },
  visAVis: "leger",
  presenceProprietaire: "occasionnellement",
  produitEntretien: "chlore",
  reglement: {
    enfants: true, naturisme: true, burkini: true, evenements: true,
    alcool: false, fumeur: false, animaux: true, musique: true,
  },
  delaiReservation: 2,
  precisions: [
    { id:"p1", emoji:"🛟", texte:"Enfants/Adultes non nageurs : le port de brassards ou de bouées est obligatoire. Les enfants restent sous la responsabilité exclusive des parents ou accompagnateurs." },
    { id:"p2", emoji:"🚿", texte:"Douche obligatoire avant la baignade." },
    { id:"p3", emoji:"💇", texte:"Cheveux longs doivent être attachés avant et durant la baignade." },
    { id:"p4", emoji:"💍", texte:"Bijoux interdits dans l'eau." },
    { id:"p5", emoji:"👙", texte:"Tenue de bain obligatoire. Seuls les maillots de bain adaptés sont autorisés." },
    { id:"p6", emoji:"☀️", texte:"Crème solaire : ne pas appliquer avant la baignade." },
    { id:"p7", emoji:"🚫", texte:"Interdiction de plonger (fond peu profond)." },
    { id:"p8", emoji:"🏃", texte:"Comportements à éviter : courir autour de la piscine, manger dans la piscine, fumer dans l'espace piscine." },
    { id:"p9", emoji:"🐶", texte:"Animaux acceptés hors de l'espace piscine, à l'extérieur uniquement." },
    { id:"p10", emoji:"🧘", texte:"Naturisme autorisé dans l'espace réservé et privatisé." },
    { id:"p11", emoji:"📅", texte:"Toute réservation effectuée est due. Aucun remboursement en cas de retard." },
    { id:"p12", emoji:"✅", texte:"En réservant, vous confirmez avoir pris connaissance des règles." },
  ],
  dispositifs: {
    barriere: false, bache: false, abri: true, alarme: false,
  },
  photos: [], // URLs des photos
  photoUne: null, // index de la photo mise en avant
  ouvert: true,
};

const EQUIPEMENTS_LABELS = {
  piscineChauffee:["🌡️","Piscine chauffée"], piscineCoverte:["🏊","Piscine couverte"],
  piscineExterieure:["🏊‍♂️","Piscine extérieure"], douche:["🚿","Douche"], toilette:["🚽","Toilette"],
  jacuzzi:["🛁","Jacuzzi"], sauna:["🧖","Sauna"], jardin:["☀️","Jardin"], transats:["⛱️","Transats"],
  tableChaises:["🪑","Table et chaises"], barbecue:["🍖","Barbecue"], bouees:["🤽","Bouées gonflables"],
  jeuxExterieur:["🥏","Jeux d'extérieur"], tennis:["🎾","Terrain de tennis"],
  petanque:["🎯","Terrain de pétanque"], wifi:["💻","Wi-Fi"],
};

// ─── Textes légaux (RGPD) ───────────────────────────────────────────────────
// ─── Identité légale de l'entreprise ─────────────────────────────────────────
// Ces constantes alimentent les mentions légales, les CGV et la politique de
// confidentialité. Une seule source de vérité : modifier ici met tout à jour.
const SOCIETE_NOM = "AB KAIZEN";
const SOCIETE_FORME = "Société par actions simplifiée à associé unique (SASU)";
const SOCIETE_CAPITAL = "1 000 €";
const SOCIETE_RCS = "107 413 965 R.C.S. Angers";
const SOCIETE_SIREN = "107 413 965";
// SIRET du siège = SIREN + code établissement (NIC, 5 chiffres). À compléter dès
// que tu l'as (sur ton avis de situation INSEE / extrait Kbis). Laisse "" tant que
// tu ne l'as pas : la facture affichera alors le SIREN + RCS, déjà suffisant.
const SOCIETE_SIRET = "107 413 965 00016";
// ── Paramètres de facturation ──
// Numéro de facture : FA + année en cours + compteur à 4 chiffres, remis à
// 0001 chaque 1er janvier (ex. FA2026-0001, FA2026-0002… puis FA2027-0001).
// Le numéro complet est calculé et figé côté serveur (Supabase) au paiement ;
// le client se contente de l'afficher (r.numeroFacture).
// TVA : mets à false tant que tu es en franchise en base (art. 293 B du CGI).
// Passe à true UNIQUEMENT après confirmation de ton assujettissement : la facture
// affichera alors automatiquement le détail HT / TVA / TTC.
const ASSUJETTI_TVA = false;
// Vérification du numéro de téléphone à la réservation :
//   - false (actuel) : si le SMS échoue (Twilio en essai gratuit ne peut envoyer
//     qu'à des numéros vérifiés), on bascule sur un code par email pour ne pas
//     bloquer le client. Le numéro n'est alors PAS confirmé joignable.
//   - true : SMS UNIQUEMENT, aucune bascule email. À activer quand Twilio passe
//     en version payante — le but étant bien de vérifier le NUMÉRO. (La vérif de
//     l'email, elle, se fait déjà à la création du compte via le lien reçu.)
const SMS_OBLIGATOIRE = false;
// Lien "Écrire un avis" Google de l'établissement. Proposé au locataire après un
// bon retour (4-5★) pour qu'il publie lui-même son avis sur Google (on ne peut
// pas publier à sa place : Google exige un acte volontaire depuis son compte).
// Pour l'obtenir : fiche d'établissement Google → "Demander des avis" → copier
// le lien court (de la forme https://g.page/r/XXXX/review ou https://search.google.com/local/writereview?placeid=XXXX).
// Laisser "" tant que la fiche n'est pas prête : le bouton n'apparaîtra pas.
const LIEN_AVIS_GOOGLE = "";
const TAUX_TVA = 20; // en %, utilisé seulement si ASSUJETTI_TVA = true
const SOCIETE_EUID = "FR4901.107413965";
// Mention TVA unique, réutilisée dans les mentions légales, les CGV, le pied de
// page et la facture. Bascule automatiquement avec ASSUJETTI_TVA.
const MENTION_TVA = ASSUJETTI_TVA
  ? `TVA intracommunautaire : ${SOCIETE_EUID}`
  : "TVA non applicable, art. 293 B du CGI.";
const SOCIETE_IMMATRICULATION = "22/07/2026";
const SOCIETE_ADRESSE = "Lieu-dit le Bois Séné, 49000 Écouflant";
const SOCIETE_DIRECTEUR_PUBLICATION = "Aurélie BRIAND, Présidente";
const EMAIL_CONTACT = "contact@mypiscineprivee.com";
// Numéro volontairement non publié sur le site. Le contact se fait par email
// (et par WhatsApp via le bouton flottant). Voir la note de conformité :
// l'article L111-1 du Code de la consommation demande un numéro de téléphone
// pour la vente à distance — à réactiver ici si un numéro pro est ouvert.
const TELEPHONE_CONTACT = "";

// Médiateur de la consommation — OBLIGATOIRE pour toute activité B2C en France
// (art. L612-1 du Code de la consommation). Renseigner dès l'adhésion à un
// médiateur agréé, puis les coordonnées s'affichent automatiquement dans les CGV.
const MEDIATEUR_NOM = "";       // ex : "CM2C"
const MEDIATEUR_ADRESSE = "";   // ex : "14 rue Saint Jean, 75017 Paris"
const MEDIATEUR_SITE = "";      // ex : "https://www.cm2c.net"

// Conservés pour compatibilité avec le reste du code
// À changer à la main quand l'un des textes ci-dessous est modifié
const TEXTES_LEGAUX_MAJ = "01/01/2027";
const RESPONSABLE_TRAITEMENT = SOCIETE_NOM;
const ADRESSE_RESPONSABLE = SOCIETE_ADRESSE;
const EMAIL_CONTACT_RGPD = EMAIL_CONTACT;

const MENTIONS_LEGALES = `MENTIONS LÉGALES

Dernière mise à jour : ${TEXTES_LEGAUX_MAJ}

1. ÉDITEUR DU SITE

Dénomination sociale : ${SOCIETE_NOM}
Forme juridique : ${SOCIETE_FORME}
Capital social : ${SOCIETE_CAPITAL}
Siège social : ${SOCIETE_ADRESSE}
Immatriculation : ${SOCIETE_RCS}, le ${SOCIETE_IMMATRICULATION}
Numéro SIREN : ${SOCIETE_SIREN}
Numéro SIRET (siège) : ${SOCIETE_SIRET}
${MENTION_TVA}
Identifiant européen (EUID) : ${SOCIETE_EUID}

Directrice de la publication : ${SOCIETE_DIRECTEUR_PUBLICATION}
Contact : ${EMAIL_CONTACT}${TELEPHONE_CONTACT ? " — " + TELEPHONE_CONTACT : ""}

2. HÉBERGEUR

Le site est hébergé par Vercel Inc.
340 S Lemon Ave #4133, Walnut, CA 91789, États-Unis
https://vercel.com

La base de données est hébergée par Supabase (infrastructure située dans l'Union européenne).

3. ACTIVITÉ

Le site mypiscineprivee.com propose la réservation en ligne de créneaux de location d'une piscine privée située à Écouflant (49000), à destination de particuliers.

4. PROPRIÉTÉ INTELLECTUELLE

L'ensemble des contenus présents sur ce site (textes, photographies, éléments graphiques, structure) est la propriété exclusive de ${SOCIETE_NOM}, sauf mention contraire. Toute reproduction ou représentation, totale ou partielle, sans autorisation écrite préalable est interdite.

5. SIGNALER UN CONTENU

Pour toute question, réclamation ou signalement relatif au site : ${EMAIL_CONTACT}`;

const POLITIQUE_CONFIDENTIALITE = `POLITIQUE DE CONFIDENTIALITÉ

Dernière mise à jour : ${TEXTES_LEGAUX_MAJ}

1. RESPONSABLE DU TRAITEMENT

Le responsable du traitement des données collectées sur ce site est :
${SOCIETE_NOM} — ${SOCIETE_FORME}
${SOCIETE_ADRESSE}
${SOCIETE_RCS}
Email : ${EMAIL_CONTACT}

2. DONNÉES COLLECTÉES

Dans le cadre de l'utilisation de ce service de réservation de piscine privée, les données suivantes sont collectées :
• Identité : prénom, nom
• Coordonnées : email, téléphone, adresse postale
• Données de connexion : mot de passe (stocké sous forme chiffrée et irréversible), historique de connexion
• Données de réservation : dates, horaires, nombre de participants, options choisies, montants payés
• Photos : état des lieux d'entrée et de sortie, signalement de dégâts
• Signature électronique apposée sur les états des lieux
• Avis et commentaires laissés sur la prestation

Aucune donnée bancaire (numéro de carte) n'est collectée ni stockée par ce site — les paiements sont traités directement par Stripe, prestataire de paiement certifié PCI-DSS.

3. FINALITÉS ET BASES LÉGALES

Chaque traitement repose sur une base légale précise :

• Gestion des réservations, des paiements et des états des lieux
  → Exécution du contrat de location (art. 6.1.b du RGPD)

• Envoi des emails et SMS liés à la réservation (confirmation, code de vérification, itinéraire d'accès, annulation)
  → Exécution du contrat (art. 6.1.b du RGPD)

• Établissement et conservation des factures
  → Obligation légale comptable (art. 6.1.c du RGPD)

• Avis, notation et attribution de codes promotionnels
  → Intérêt légitime à améliorer le service et fidéliser la clientèle (art. 6.1.f du RGPD)

• Alerte d'ouverture des réservations, si vous laissez votre email pour être prévenu
  → Consentement (art. 6.1.a du RGPD), que vous pouvez retirer à tout moment en nous écrivant

• Sécurisation des accès (limitation des tentatives de connexion)
  → Intérêt légitime à protéger les comptes contre les accès frauduleux (art. 6.1.f du RGPD)

4. DESTINATAIRES ET SOUS-TRAITANTS

Vos données ne sont jamais vendues, louées ni cédées à des tiers à des fins commerciales.

Elles sont accessibles au responsable du traitement, et transmises aux sous-traitants techniques strictement nécessaires au fonctionnement du service, tous liés par un contrat conforme à l'article 28 du RGPD :

• Supabase — hébergement de la base de données (Union européenne)
• Vercel Inc. — hébergement du site (États-Unis, encadré par les clauses contractuelles types de la Commission européenne et le Data Privacy Framework)
• Stripe Payments Europe Ltd. — traitement des paiements (Irlande)
• Resend — acheminement des emails transactionnels (États-Unis, encadré par les clauses contractuelles types)
• Twilio Inc. — acheminement des SMS transactionnels (États-Unis, encadré par les clauses contractuelles types)

5. TRANSFERTS HORS UNION EUROPÉENNE

Certains sous-traitants (Vercel, Resend, Twilio) sont établis aux États-Unis. Ces transferts sont encadrés par les clauses contractuelles types adoptées par la Commission européenne et, le cas échéant, par la certification au Data Privacy Framework, garantissant un niveau de protection adéquat.

6. DURÉE DE CONSERVATION

• Compte client et données de réservation : 3 ans à compter de la dernière réservation
• Factures et pièces comptables : 10 ans (obligation légale, art. L123-22 du Code de commerce)
• États des lieux, photos et signatures : 1 an après la prestation, ou jusqu'à la résolution d'un litige en cours
• Tentatives de connexion échouées : 30 jours
• Email laissé pour être prévenu de l'ouverture : jusqu'à l'envoi du message, un an au maximum
• Avis et commentaires : jusqu'à leur suppression à votre demande

Au terme de ces durées, les données sont supprimées ou anonymisées.

7. VOS DROITS

Conformément au Règlement Général sur la Protection des Données (RGPD) et à la loi Informatique et Libertés, vous disposez des droits suivants :
• Droit d'accès : obtenir une copie des données vous concernant
• Droit de rectification : corriger des données inexactes
• Droit à l'effacement : demander la suppression de vos données
• Droit à la limitation du traitement
• Droit d'opposition, notamment aux traitements fondés sur l'intérêt légitime
• Droit à la portabilité : recevoir vos données dans un format structuré
• Droit de définir des directives sur le sort de vos données après votre décès

Vous pouvez exercer ces droits directement depuis votre espace "Mon compte" (consultation, modification, suppression de votre compte) ou en écrivant à ${EMAIL_CONTACT}. Une réponse vous sera apportée dans un délai maximum d'un mois.

Vous disposez également du droit d'introduire une réclamation auprès de la Commission Nationale de l'Informatique et des Libertés (CNIL) :
3 place de Fontenoy, TSA 80715, 75334 Paris Cedex 07 — www.cnil.fr

8. SÉCURITÉ

Les mesures suivantes protègent vos données : chiffrement des échanges (HTTPS), mots de passe stockés de façon chiffrée et irréversible, sessions signées côté serveur, restriction des accès à la base de données par politiques de sécurité, limitation automatique des tentatives de connexion, et absence totale de stockage de données bancaires.

9. COOKIES ET STOCKAGE LOCAL

Ce site n'utilise aucun cookie publicitaire, aucun traceur tiers et aucun outil de mesure d'audience.

Seuls sont utilisés les cookies et le stockage local strictement nécessaires au fonctionnement du service :
• Cookie de session : maintien de votre connexion pendant votre visite
• Stockage local : mémorisation de votre réservation en cours et de vos préférences d'affichage

Ces éléments sont exemptés de consentement préalable au titre de l'article 82 de la loi Informatique et Libertés et des recommandations de la CNIL, car strictement nécessaires à la fourniture du service que vous demandez. Aucun bandeau cookies n'est donc affiché.`;

const CGU_TEXTE = `CONDITIONS GÉNÉRALES DE VENTE ET D'UTILISATION

Dernière mise à jour : ${TEXTES_LEGAUX_MAJ}

1. IDENTIFICATION DU PRESTATAIRE

${SOCIETE_NOM} — ${SOCIETE_FORME}
Capital social : ${SOCIETE_CAPITAL}
Siège social : ${SOCIETE_ADRESSE}
${SOCIETE_RCS} — SIRET (siège) : ${SOCIETE_SIRET}
${MENTION_TVA}
Email : ${EMAIL_CONTACT}${TELEPHONE_CONTACT ? " — Téléphone : " + TELEPHONE_CONTACT : ""}

2. OBJET

Les présentes conditions régissent l'utilisation du site mypiscineprivee.com et l'ensemble des réservations de créneaux de location de la piscine privée située à Écouflant (49000), conclues par son intermédiaire entre ${SOCIETE_NOM} et le client, personne physique non professionnelle.

3. RÉSERVATION

Toute réservation implique l'acceptation pleine et entière des présentes conditions ainsi que du règlement intérieur de la piscine, communiqué avant validation.

Le processus est le suivant : le client soumet une demande de réservation sans paiement ; le prestataire l'accepte ou la refuse ; en cas d'acceptation, un lien de paiement sécurisé est envoyé par email. Le créneau n'est définitivement réservé qu'après règlement effectif. En cas de demandes concurrentes sur un même créneau, le premier paiement reçu emporte la réservation, les autres demandes étant automatiquement annulées sans frais et leurs auteurs informés par email.

Le client dispose de 30 minutes après l'acceptation pour régler. Passé ce délai, la demande est annulée automatiquement, sans frais, et le créneau redevient disponible.

4. PRIX ET PAIEMENT

Les prix sont indiqués en euros. ${ASSUJETTI_TVA ? `Ils s'entendent toutes taxes comprises (TVA ${TAUX_TVA} %).` : `${MENTION_TVA} Les tarifs affichés sont nets, aucune TVA n'est facturée.`} Le tarif applicable est celui affiché au moment de la réservation.

Le paiement s'effectue en ligne par carte bancaire via Stripe, prestataire certifié PCI-DSS : l'intégralité du montant, ou sur option un acompte de 20 % en ligne avec solde en espèces le jour de la prestation.

Les remises éventuelles (fidélité, code promotionnel, extras offerts) sont appliquées automatiquement selon les conditions affichées lors de la réservation. Les codes promotionnels sont nominatifs, à usage unique, non cumulables entre eux et valables un mois à compter de leur attribution.

5. DROIT DE RÉTRACTATION

Conformément à l'article L221-28 12° du Code de la consommation, le droit de rétractation de quatorze jours ne s'applique pas aux prestations de services de loisirs fournies à une date ou selon une périodicité déterminée. La réservation d'un créneau de piscine à une date et une heure précises entre dans ce cadre : le client ne dispose donc pas de droit de rétractation.

Les conditions d'annulation prévues à l'article 6 s'appliquent en lieu et place.

6. ANNULATION ET REMBOURSEMENT

• Refus de la demande par le prestataire : aucune somme n'est prélevée, ou remboursement intégral si un paiement a déjà été effectué.
• Annulation à l'initiative du prestataire : remboursement intégral automatique.
• Annulation à la demande du client, selon le délai avant le début du créneau :
  – plus de 48 heures : remboursement intégral ;
  – entre 24 et 48 heures : 20 % du prix total est retenu ;
  – moins de 24 heures : 50 % du prix total est retenu ;
  – créneau déjà commencé : annulation impossible.
  La somme retenue ne dépasse jamais ce qui a été payé en ligne.
• Réservation confirmée et non honorée sans annulation préalable : la prestation reste due intégralement.

Les remboursements sont effectués automatiquement sur le moyen de paiement d'origine. Le délai de mise à disposition des fonds dépend de l'établissement bancaire du client (généralement 5 à 10 jours ouvrés).

7. RESPONSABILITÉ ET SÉCURITÉ

La piscine est mise à disposition sans surveillance ni maître-nageur. Le client est seul responsable de la sécurité des personnes qu'il accompagne, en particulier des enfants mineurs et des personnes ne sachant pas nager, qui doivent faire l'objet d'une surveillance constante et rapprochée d'un adulte.

Le client s'engage à respecter le règlement intérieur, le nombre maximum de baigneurs indiqué et les consignes de sécurité communiquées. Le prestataire ne saurait être tenu responsable des dommages résultant du non-respect de ces règles.

8. ÉTAT DES LIEUX

Un état des lieux contradictoire est réalisé par le client à l'arrivée et au départ, via le site, avec signature électronique. Il porte sur la présence et le bon fonctionnement des équipements mis à disposition.

Tout dégât constaté au départ et non signalé par le client lors de l'état des lieux de sortie pourra lui être facturé sur justificatif.

9. DONNÉES PERSONNELLES

Le traitement des données personnelles est décrit dans la Politique de confidentialité, accessible depuis le pied de page du site.

10. RÉCLAMATIONS ET MÉDIATION

Toute réclamation doit être adressée en priorité à ${EMAIL_CONTACT}, afin de rechercher une solution amiable.

${MEDIATEUR_NOM
  ? `Conformément à l'article L612-1 du Code de la consommation, le client peut recourir gratuitement au médiateur de la consommation dont relève le prestataire :\n${MEDIATEUR_NOM}\n${MEDIATEUR_ADRESSE}\n${MEDIATEUR_SITE}`
  : `Conformément à l'article L612-1 du Code de la consommation, le client peut recourir gratuitement à un médiateur de la consommation en vue de la résolution amiable de tout litige. Les coordonnées du médiateur compétent sont communiquées sur demande à ${EMAIL_CONTACT}.`}

11. DROIT APPLICABLE

Les présentes conditions sont soumises au droit français. À défaut de résolution amiable, tout litige relève de la compétence des juridictions françaises, dans les conditions prévues par le Code de la consommation pour les consommateurs.`;

const DECLARATION_ACCESSIBILITE = `DÉCLARATION D'ACCESSIBILITÉ

Dernière mise à jour : ${TEXTES_LEGAUX_MAJ}

1. ENGAGEMENT

${SOCIETE_NOM} s'engage à rendre le site mypiscineprivee.com accessible au plus grand nombre, y compris aux personnes en situation de handicap, conformément à l'esprit du Référentiel Général d'Amélioration de l'Accessibilité (RGAA) et des recommandations internationales WCAG 2.1 niveau AA.

2. MESURES MISES EN ŒUVRE

• Navigation complète au clavier : tous les boutons, champs, cases à cocher et systèmes de notation sont accessibles et activables sans souris (touches Tabulation, Entrée et Espace)
• Indicateur visuel de focus clairement visible sur chaque élément interactif
• Lien d'évitement permettant d'accéder directement au contenu principal
• Libellés explicites associés à chaque champ de formulaire
• Descriptions alternatives sur les images porteuses d'information
• Boutons à icône dotés d'un intitulé lisible par les lecteurs d'écran
• Contrastes de couleurs conformes au ratio minimal de 4,5:1 pour le texte
• Information jamais transmise par la couleur seule (un texte ou un symbole accompagne systématiquement les codes couleur)
• Structure de titres hiérarchisée et zones de page identifiées (en-tête, navigation, contenu principal, pied de page)
• Zones de clic suffisamment grandes sur mobile
• Compatibilité avec l'agrandissement du texte jusqu'à 200 %
• Respect du réglage système de réduction des animations

3. ÉTAT DE CONFORMITÉ

Ce site n'a pas fait l'objet d'un audit d'accessibilité externe certifié. Il est déclaré partiellement conforme aux recommandations WCAG 2.1 niveau AA, cette déclaration reposant sur une auto-évaluation.

Limitations connues à ce jour :
• La signature manuscrite de l'état des lieux nécessite l'usage d'un dispositif de pointage (doigt ou souris). Une alternative est disponible : contactez-nous pour réaliser l'état des lieux par un autre moyen.
• Certaines photographies téléversées par les utilisateurs ne disposent pas de description alternative détaillée.

4. RETOUR ET CONTACT

Si vous rencontrez une difficulté d'accès à un contenu ou à un service de ce site, contactez-nous à ${EMAIL_CONTACT}${TELEPHONE_CONTACT ? " ou au " + TELEPHONE_CONTACT : ""}. Nous vous répondrons dans les meilleurs délais et vous proposerons une alternative adaptée pour accéder à l'information ou finaliser votre réservation.

5. VOIE DE RECOURS

Si vous constatez un défaut d'accessibilité vous empêchant d'accéder à un contenu ou à une fonctionnalité et que vous n'obtenez pas de réponse satisfaisante de notre part, vous êtes en droit de saisir le Défenseur des droits :
• Formulaire en ligne : www.defenseurdesdroits.fr
• Par téléphone : 09 69 39 00 00
• Par courrier (gratuit, sans timbre) : Défenseur des droits, Libre réponse 71120, 75342 Paris CEDEX 07`;
// ─── Récapitulatif PDF de l'état des lieux ───────────────────────────────────
// Reprend la présentation du formulaire Swimmy : un tableau unique où chaque
// équipement est suivi sur quatre colonnes (présent/fonctionnel en début, puis
// en fin de location). Ouvre la fenêtre d'impression du navigateur, qui permet
// d'imprimer ou d'enregistrer en PDF. Aucune bibliothèque externe nécessaire.
function imprimerEtatDesLieux(r) {
  const dateFR = iso => iso ? new Date(iso).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }) : "—";
  const echapper = t => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  const repEntree = r.edlEntree?.reponses || {};
  const repSortie = r.edlSortie?.reponses || {};
  // Union des éléments présents dans l'un ou l'autre des états des lieux
  const elements = [...new Set([...Object.keys(repEntree), ...Object.keys(repSortie)])];

  // Une case vide plutôt que "—" quand l'état des lieux n'a pas encore été fait
  const cellule = (rep, cle) => {
    if (!rep) return `<td class="c vide"></td>`;
    const val = rep[cle];
    return val ? `<td class="c">oui</td>` : `<td class="c ko"><strong>non</strong></td>`;
  };

  const lignes = elements.length
    ? elements.map(item => {
        const e = repEntree[item], s = repSortie[item];
        const anomalie = (e && (!e.present || !e.fonctionnel)) || (s && (!s.present || !s.fonctionnel));
        return `<tr class="${anomalie ? "anomalie" : ""}">
          <td class="equip">${echapper(item)}</td>
          ${cellule(e, "present")}${cellule(e, "fonctionnel")}
          ${cellule(s, "present")}${cellule(s, "fonctionnel")}
        </tr>`;
      }).join("")
    : `<tr><td colspan="5" class="vide">Aucun état des lieux enregistré.</td></tr>`;

  const commentaires = [
    r.edlEntree?.commentaire ? `<strong>À l'arrivée :</strong> ${echapper(r.edlEntree.commentaire)}` : "",
    r.edlSortie?.commentaire ? `<strong>Au départ :</strong> ${echapper(r.edlSortie.commentaire)}` : "",
    r.descriptionCasse ? `<strong>Dégât signalé :</strong> ${echapper(r.descriptionCasse)}` : "",
  ].filter(Boolean).join("<br>") || "<span class='vide'>Aucun commentaire.</span>";

  const caseSignature = (titre, moment, img, mention) =>
    `<td class="sign">
      <div class="sign-moment">${moment}</div>
      ${img ? `<img src="${img}" alt="Signature ${titre} ${moment}">` : `<div class="sign-vide">${mention || "—"}</div>`}
    </td>`;

  const mentionValidation = r.edlValideProprio ? `Validé le ${dateFR(r.edlValideDate)}` : "En attente";

  const photosDegats = (r.photosCasse || []).length
    ? `<h2>Photos des dégâts signalés</h2><div class="photos">${r.photosCasse.map((p, i) => `<img src="${p.url || p.data || p}" alt="Photo du dégât ${i + 1}">`).join("")}</div>`
    : "";

  const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8">
<title>Etat des lieux ${echapper(r.ref)}</title>
<style>
  @page { margin: 12mm; }
  body { font-family: Arial, Helvetica, sans-serif; color: #222; font-size: 11px; line-height: 1.45; }
  .entete { text-align: center; margin-bottom: 14px; }
  .marque { font-size: 22px; font-weight: bold; color: #1f5f93; }
  .soc { font-size: 9px; color: #666; margin-top: 3px; }
  h1 { font-size: 17px; text-align: center; letter-spacing: 1px; margin: 12px 0; color: #333; }
  h2 { font-size: 12px; color: #1f5f93; margin: 14px 0 6px; }
  table { width: 100%; border-collapse: collapse; }
  .infos td { border: 1px solid #6b7780; padding: 6px 8px; }
  .infos .lib { background: #eef6fb; font-weight: bold; width: 34%; }
  .elems { margin-top: 12px; }
  .elems th { background: #1f5f93; color: #fff; border: 1px solid #6b7780; padding: 6px 4px; font-size: 10px; }
  .elems td { border: 1px solid #6b7780; padding: 6px 8px; }
  .elems td.equip { width: 34%; }
  .elems td.c { text-align: center; width: 16.5%; }
  .elems td.ko { color: #b02020; }
  tr.anomalie td.equip { background: #faeeec; }
  .commentaires { border: 1px solid #6b7780; border-top: none; padding: 8px; min-height: 34px; }
  .commentaires .lib { background: #1f5f93; color: #fff; font-weight: bold; padding: 5px 8px; margin: -8px -8px 8px; font-size: 10px; }
  .signatures { margin-top: 12px; }
  .signatures th { background: #1f5f93; color: #fff; border: 1px solid #6b7780; padding: 5px; font-size: 11px; }
  .sign { border: 1px solid #6b7780; width: 25%; height: 78px; vertical-align: top; padding: 4px; }
  .sign-moment { font-size: 8px; font-style: italic; color: #666; }
  .sign img { max-height: 52px; max-width: 100%; display: block; margin: 2px auto 0; }
  .sign-vide { font-size: 9px; color: #666; text-align: center; padding-top: 18px; }
  .vide { color: #5c6a75; font-style: italic; }
  .photos img { height: 100px; margin: 4px 6px 0 0; border: 1px solid #ccc; }
  footer { margin-top: 16px; border-top: 1px solid #ddd; padding-top: 6px; font-size: 8px; color: #5c6a75; text-align: center; }
</style></head><body>

<div class="entete">
  <div class="marque">My Piscine Privée</div>
  <div class="soc">${SOCIETE_NOM} — ${SOCIETE_FORME} au capital de ${SOCIETE_CAPITAL} · ${SOCIETE_ADRESSE} · ${SOCIETE_RCS}</div>
</div>

<h1>ÉTAT DES LIEUX</h1>

<table class="infos">
  <tr><td class="lib">Adresse de la réservation</td><td>${SOCIETE_ADRESSE}</td></tr>
  <tr><td class="lib">Date de la réservation</td><td>${echapper(r.date)} — de ${padH(r.heureDebut)} à ${padH(r.heureFin)}</td></tr>
  <tr><td class="lib">Référence</td><td>${echapper(r.ref)}</td></tr>
  <tr><td class="lib">Identité du propriétaire</td><td>${SOCIETE_DIRECTEUR_PUBLICATION}</td></tr>
  <tr><td class="lib">Identité du locataire</td><td>${echapper(r.nom)}, ${echapper(r.prenom)}${r.telephone ? " — " + echapper(r.telephone) : ""}</td></tr>
</table>

<table class="elems">
  <thead><tr>
    <th>Équipements</th>
    <th>Présents en début de location ?</th>
    <th>Fonctionnel en début de location ?</th>
    <th>Présents en fin de location ?</th>
    <th>Fonctionnel en fin de location ?</th>
  </tr></thead>
  <tbody>${lignes}</tbody>
</table>

<div class="commentaires">
  <div class="lib">Autres commentaires</div>
  ${commentaires}
</div>

<table class="signatures">
  <thead><tr><th colspan="2">Signature du propriétaire</th><th colspan="2">Signature du locataire</th></tr></thead>
  <tbody><tr>
    ${caseSignature("propriétaire", "En début de location", null, "Mise à disposition")}
    ${caseSignature("propriétaire", "En fin de location", null, mentionValidation)}
    ${caseSignature("locataire", "En début de location", r.edlEntree?.signature, null)}
    ${caseSignature("locataire", "En fin de location", r.edlSortie?.signature, null)}
  </tr></tbody>
</table>

${photosDegats}

<footer>
  État des lieux d'entrée signé le ${dateFR(r.edlEntree?.date)} · État des lieux de sortie signé le ${dateFR(r.edlSortie?.date)}<br>
  Document généré le ${new Date().toLocaleString("fr-FR")} depuis mypiscineprivee.com
</footer>
</body></html>`;

  const fenetre = window.open("", "_blank");
  if (!fenetre) { alert("Le navigateur a bloqué l'ouverture de la fenêtre. Autorisez les fenêtres surgissantes pour ce site, puis réessayez."); return; }
  fenetre.document.write(html);
  fenetre.document.close();
  setTimeout(() => fenetre.print(), 300); // lancé d'ici : le site interdit les scripts écrits dans une page
}

// ─── Bannière « Installer l'application » ────────────────────────────────────
// Sur Android/Chrome, le navigateur propose un vrai bouton d'installation via
// l'événement beforeinstallprompt. Sur iPhone, Apple ne fournit pas cette API :
// on affiche donc la marche à suivre manuelle (Partager → Sur l'écran d'accueil).
// La bannière disparaît définitivement si l'utilisateur la ferme ou si
// l'application est déjà installée.
function BanniereInstallation() {
  const [invite, setInvite] = useState(null);   // événement différé (Android)
  const [visible, setVisible] = useState(false);
  const [iOS, setIOS] = useState(false);

  useEffect(() => {
    // Déjà installée : rien à proposer
    const dejaInstallee = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
    if (dejaInstallee) return;
    try { if (localStorage.getItem("sp_install_masquee") === "1") return; } catch (e) { /* stockage indisponible */ }

    const estIOS = /iphone|ipad|ipod/i.test(window.navigator.userAgent);
    const estSafari = /^((?!chrome|android|crios|fxios).)*safari/i.test(window.navigator.userAgent);
    if (estIOS && estSafari) { setIOS(true); setVisible(true); return; }

    function surInvite(e) {
      e.preventDefault();          // on garde la main sur le moment de l'affichage
      setInvite(e);
      setVisible(true);
    }
    window.addEventListener("beforeinstallprompt", surInvite);
    return () => window.removeEventListener("beforeinstallprompt", surInvite);
  }, []);

  function masquer() {
    setVisible(false);
    try { localStorage.setItem("sp_install_masquee", "1"); } catch (e) { /* ignoré */ }
  }

  async function installer() {
    if (!invite) return;
    invite.prompt();
    await invite.userChoice;       // accepté ou refusé, on ne réaffiche pas
    setInvite(null);
    masquer();
  }

  if (!visible) return null;

  return (
    <div style={{ background:"#e9f1f7", border:"1px solid #d5dde3", borderRadius:3, padding:"12px 14px", marginBottom:14, display:"flex", gap:12, alignItems:"center" }}>
      
      <div style={{ flex:1, minWidth:0 }}>
        <div style={{ fontWeight:700, color:"#1f5f93", fontSize:16 }}>Installer l'application</div>
        <div style={{ fontSize:14, color:"#4c5b66", lineHeight:1.5 }}>
          {iOS
            ? <>Touchez <strong>Partager</strong>  en bas de Safari, puis <strong>« Sur l'écran d'accueil »</strong>.</>
            : "Accédez à vos réservations en un geste, depuis votre écran d'accueil."}
        </div>
        {!iOS && (
          <button onClick={installer} style={{ marginTop:8, padding:"8px 18px", borderRadius:3, background:"#2270ab", color:"#fff", border:"none", fontWeight:800, fontSize:15, cursor:"pointer" }}>
            Installer
          </button>
        )}
      </div>
      <button onClick={masquer} aria-label="Masquer cette proposition"
        style={{ background:"none", border:"none", color:"#4c5b66", fontSize:22, cursor:"pointer", padding:4, alignSelf:"flex-start" }}>×</button>
    </div>
  );
}

// ─── SVG Vagues ───────────────────────────────────────────────────────────────
// Bandeau des écrans de connexion
function BandeauConnexion({ titre, sousTitre }) {
  return (
    <header style={{ background: "#fff", borderBottom: "1px solid #e6e1d6", padding: "30px 20px", textAlign: "center" }}>
      <div style={{ fontSize: 15, color: "#4c5b66" }}>My Piscine Privée</div>
      <h1 style={{ margin: "6px 0 0", fontFamily: TITRE, fontSize: 30, fontWeight: 400, lineHeight: 1.2 }}>{titre}</h1>
      <div style={{ marginTop: 6, fontSize: 15, color: "#4c5b66" }}>{sousTitre}</div>
    </header>
  );
}

// Photos de l'annonce utilisées sur la page d'accueil (rang dans la galerie).
// Si l'ordre des photos change dans l'espace propriétaire, adapter ces rangs.
const PHOTOS_ACCUEIL = { jour: 0, repos: 1, tonnelle: 7, soir: 8, nuit: 9 };

// Retire les emojis des textes saisis dans l'annonce, pour l'affichage public
const sansEmoji = t => String(t || "").replace(/\p{Extended_Pictographic}(\uFE0F|\u200D\p{Extended_Pictographic}|[\u{1F3FB}-\u{1F3FF}])*\s?/gu, "").trim();

// ─── Page « photos et détails » ──────────────────────────────────────────────
// La description saisie par la propriétaire est du texte libre : un bloc par
// paragraphe, une première ligne finissant par « : » devient un intertitre.
function TexteAnnonce({ texte }) {
  return sansEmoji(texte).split(/\n\s*\n/).map((bloc, i) => {
    const lignes = bloc.split("\n").map(l => l.trim()).filter(Boolean);
    const titre = lignes.length > 1 && /:$/.test(lignes[0]) ? lignes.shift().replace(/\s*:$/, "") : null;
    const puces = lignes.filter(l => l.startsWith("•"));
    const phrases = lignes.filter(l => !l.startsWith("•"));
    return (
      <div key={i} style={{ marginTop: i ? 24 : 0 }}>
        {titre && <h3 style={{ margin: "0 0 8px", fontSize: 17, fontWeight: 600 }}>{titre}</h3>}
        {phrases.map(l => <p key={l} style={{ margin: "0 0 6px", fontSize: i ? 17 : 20, lineHeight: i ? 1.7 : 1.55 }}>{l}</p>)}
        {puces.length > 0 && <ul style={{ margin: 0, paddingLeft: 20, lineHeight: 1.8 }}>{puces.map(l => <li key={l}>{l.replace(/^•\s*/, "")}</li>)}</ul>}
      </div>
    );
  });
}

function PageAnnonce({ annonce, reserver, retour, ouvrirPhoto }) {
  const [toutes, setToutes] = useState(false);
  const photos = annonce.photos;
  // La photo mise en avant d'abord, puis une vue de chaque espace
  const apercu = [...new Set([annonce.photoUne || 0, PHOTOS_ACCUEIL.repos, PHOTOS_ACCUEIL.tonnelle, PHOTOS_ACCUEIL.nuit, 4, ...photos.keys()])].filter(i => photos[i]).slice(0, 5);
  const filet = "1px solid #d5dde3";
  const rubrique = (titre, contenu) => (
    <section style={{ borderTop: filet, padding: "36px 0" }}>
      <h2 style={{ margin: "0 0 18px", fontFamily: TITRE, fontWeight: 400, fontSize: 28, lineHeight: 1.2 }}>{titre}</h2>
      {contenu}
    </section>
  );
  const colonnes = { margin: 0, padding: 0, listStyle: "none", display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(min(230px,100%),1fr))", columnGap: 40 };
  const ligne = { display: "flex", justifyContent: "space-between", gap: 16, padding: "11px 0", borderBottom: "1px solid #e8edf0" };
  const vignette = (i, style) => (
    <button key={i} type="button" onClick={() => ouvrirPhoto(i)} aria-label={`Agrandir la photo ${i + 1}`}
      style={{ padding: 0, border: 0, background: "#e9f1f7", borderRadius: 2, overflow: "hidden", cursor: "pointer", minWidth: 0, minHeight: 0, ...style }}>
      <img src={photos[i]} alt={`Photo ${i + 1} de la piscine`} style={{ display: "block", width: "100%", height: "100%", objectFit: "cover" }} />
    </button>
  );
  const equipements = [
    ...Object.entries(annonce.equipements).filter(([, v]) => v).map(([k]) => (EQUIPEMENTS_LABELS[k] || ["", k])[1]),
    ...(annonce.equipementsPerso || []).filter(e => e.actif).map(e => e.label),
  ];
  const regles = [["enfants", "Enfants de 0 à 12 ans"], ["naturisme", "Naturisme"], ["burkini", "Burkini"], ["evenements", "Événements"], ["alcool", "Alcool"], ["fumeur", "Fumeurs"], ["animaux", "Animaux"], ["musique", "Musique"]];
  const securite = [["barriere", "Barrière de protection"], ["bache", "Bâche de sécurité"], ["abri", "Abri de piscine"], ["alarme", "Alarme de sécurité"]].filter(([k]) => annonce.dispositifs[k]);
  const tarifs = [["Enfant de 3 à 11 ans, par heure", formatEur(TARIF_BASE * .5)], ["Après 20 h, par adulte et par heure", "+ " + formatEur(TARIF_SOIREE)], ["5 adultes, 3 heures", formatEur(FORMULES_GROUPE.groupe5.prix)], ["10 personnes, 3 heures", formatEur(FORMULES_GROUPE.groupe10.prix)]];
  return (
    <main style={{ background: "#fff", color: "#0d1a24", fontSize: 17, lineHeight: 1.6 }}>
      <style>{`.pa{max-width:1120px;margin:0 auto;padding:28px 20px 56px}
.pa-photos{display:grid;gap:8px;grid-template-columns:repeat(4,1fr);grid-template-rows:230px 64px}.pa-photos>:first-child{grid-column:1/-1}
.pa-corps{display:flex;flex-direction:column-reverse}
@media(min-width:860px){.pa-photos{grid-template-columns:2fr 1fr 1fr;grid-template-rows:170px 170px}.pa-photos>:first-child{grid-column:auto;grid-row:1/3}
.pa-corps{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:64px;align-items:start}.pa-prix{position:sticky;top:24px;margin-top:36px}}`}</style>
      <div className="pa">
        <button type="button" onClick={retour} style={{ padding: "8px 0", border: 0, background: "none", color: "#1f5f93", fontSize: 16, fontWeight: 600, cursor: "pointer" }}>← Retour à l'accueil</button>
        <h1 style={{ margin: "14px 0 0", maxWidth: "24em", fontFamily: TITRE, fontWeight: 400, fontSize: "clamp(28px,3.4vw,42px)", lineHeight: 1.18, textWrap: "balance" }}>{sansEmoji(annonce.titre)}</h1>
        <p style={{ margin: "14px 0 26px", color: "#4c5b66" }}>
          {[annonce.ville, "11 × 5 m", "chauffée à 28 °C", `${annonce.capaciteMax} personnes maximum`, annonce.visAVis === "aucun" ? "aucun vis-à-vis" : annonce.visAVis === "leger" ? "vis-à-vis léger" : "vis-à-vis complet", `traitement au ${annonce.produitEntretien}`].join(", ")}
        </p>
        {photos.length > 0 && (
          <>
            <div className="pa-photos">{apercu.map(i => vignette(i))}</div>
            {photos.length > apercu.length && (
              <button type="button" aria-expanded={toutes} onClick={() => setToutes(t => !t)} style={{ marginTop: 14, minHeight: 46, padding: "0 22px", border: "1px solid #0d1a24", borderRadius: 2, background: "#fff", color: "#0d1a24", fontSize: 16, fontWeight: 600, cursor: "pointer" }}>
                {toutes ? "Masquer les photos" : `Voir les ${photos.length} photos`}
              </button>
            )}
            {toutes && <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(150px,1fr))", gap: 8, marginTop: 16 }}>{photos.map((_, i) => vignette(i, { aspectRatio: "4 / 3" }))}</div>}
            <p style={{ margin: "12px 0 0", color: "#4c5b66", fontSize: 14 }}>Photos d'ambiance. Le matériel fourni est celui de la description.</p>
          </>
        )}
        <div className="pa-corps" style={{ marginTop: 36 }}>
          <div>
            {rubrique("Le lieu", <TexteAnnonce texte={annonce.description} />)}
            {rubrique("Équipements", <ul style={colonnes}>{equipements.map(e => <li key={e} style={ligne}>{e}</li>)}</ul>)}
            {rubrique("Ce qui est autorisé", <ul style={colonnes}>{regles.map(([k, l]) => <li key={k} style={ligne}><span>{l}</span><span style={{ fontWeight: 600, color: annonce.reglement[k] ? "#2f7d56" : "#a8322a" }}>{annonce.reglement[k] ? "Oui" : "Non"}</span></li>)}</ul>)}
            {annonce.precisions?.length > 0 && rubrique("Les règles à connaître", <ul style={{ margin: 0, paddingLeft: 20, maxWidth: "65ch" }}>{annonce.precisions.map(p => <li key={p.id} style={{ marginBottom: 10 }}>{p.texte}</li>)}</ul>)}
            {securite.length > 0 && rubrique("Sécurité du bassin", <p style={{ margin: 0 }}>{securite.map(([, l], i) => i ? l.toLowerCase() : l).join(", ")} (loi du 3 janvier 2003).</p>)}
          </div>
          <aside className="pa-prix" style={{ background: "#fbf5ea", borderTop: "3px solid #f2c879", padding: 28 }}>
            <div style={{ fontFamily: TITRE, fontSize: 42, lineHeight: 1 }}>{TARIF_BASE} €</div>
            <div style={{ margin: "8px 0 18px", color: "#4c5b66" }}>par adulte et par heure</div>
            {tarifs.map(([a, b]) => <div key={a} style={{ display: "flex", justifyContent: "space-between", gap: 16, padding: "10px 0", borderTop: "1px solid #e9dfc9", fontSize: 15 }}><span>{a}</span><span style={{ fontWeight: 600, whiteSpace: "nowrap" }}>{b.replace(",00", "")}</span></div>)}
            {annonce.ouvert
              ? <button type="button" onClick={reserver} style={{ width: "100%", minHeight: 52, marginTop: 18, border: 0, borderRadius: 2, background: "#0d1a24", color: "#fff", fontSize: 16, fontWeight: 600, cursor: "pointer" }}>Choisir mon créneau</button>
              : <div style={{ marginTop: 18, fontWeight: 600 }}>Les réservations sont fermées pour le moment.</div>}
          </aside>
        </div>
      </div>
    </main>
  );
}

// Une photo entière dans une fenêtre de taille modérée, la page reste visible
function FenetrePhoto({ photos, index, changer }) {
  const rond = { width: 44, height: 44, borderRadius: "50%", border: "1px solid #9fb0bd", background: "#fff", color: "#0d1a24", fontSize: 22, lineHeight: 1, cursor: "pointer" };
  return (
    <div onClick={() => changer(null)} style={{ position: "fixed", inset: 0, zIndex: 1100, background: "rgba(13,26,36,.5)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div role="dialog" aria-modal="true" aria-label="Photo de la piscine" onClick={e => e.stopPropagation()} style={{ background: "#fff", borderRadius: 3, padding: 12, maxWidth: "min(760px,100%)", boxSizing: "border-box" }}>
        <img src={photos[index]} alt={`Photo ${index + 1} de la piscine`} style={{ display: "block", maxWidth: "100%", maxHeight: "60vh", margin: "0 auto" }} />
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginTop: 12, minWidth: "min(300px,76vw)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <button type="button" aria-label="Photo précédente" onClick={() => changer((index - 1 + photos.length) % photos.length)} style={rond}>‹</button>
            <span aria-live="polite" style={{ minWidth: 58, textAlign: "center" }}>{index + 1} / {photos.length}</span>
            <button type="button" aria-label="Photo suivante" onClick={() => changer((index + 1) % photos.length)} style={rond}>›</button>
          </div>
          <button type="button" autoFocus onClick={() => changer(null)} style={{ minHeight: 44, padding: "0 18px", border: "1px solid #0d1a24", borderRadius: 2, background: "#fff", color: "#0d1a24", fontSize: 16, fontWeight: 600, cursor: "pointer" }}>Fermer</button>
        </div>
      </div>
    </div>
  );
}

// ─── Page d'accueil publique ─────────────────────────────────────────────────
// Appels à /api/donnees pour la liste « Prévenez-moi de l'ouverture »
async function appelAlertes(action, extra = {}) {
  try {
    const rep = await fetch("/api/donnees", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ action, ...extra }) });
    const data = await rep.json().catch(() => ({}));
    return rep.ok ? data : { erreur: data.error || "Une erreur est survenue. Réessayez." };
  } catch { return { erreur: "Connexion impossible. Vérifiez votre réseau, puis réessayez." }; }
}

// Visiteur : laisser son email pour être prévenu de l'ouverture (un seul message)
function PrevenezMoi({ voirConfidentialite }) {
  const [email, setEmail] = useState("");
  const [etat, setEtat] = useState("");
  const [erreur, setErreur] = useState("");
  async function envoyer(e) {
    e.preventDefault();
    if (etat) return;
    setEtat("envoi"); setErreur("");
    const r = await appelAlertes("prevenir", { email });
    setEtat(r.ok ? "ok" : ""); setErreur(r.ok ? "" : r.erreur);
  }
  if (etat === "ok") return <p role="status" style={{ margin:0, fontSize:17, lineHeight:1.6, color:"#0d1a24" }}>C'est noté. Vous recevrez un email dès l'ouverture des réservations.</p>;
  return (
    <form onSubmit={envoyer} noValidate style={{ textAlign:"left", color:"#0d1a24" }}>
      <label htmlFor="email-ouverture" style={{ display:"block", fontWeight:600, fontSize:16, marginBottom:8 }}>Prévenez-moi de l'ouverture</label>
      <div style={{ display:"flex", flexWrap:"wrap", gap:10 }}>
        <input id="email-ouverture" type="email" autoComplete="email" placeholder="Votre email" value={email} onChange={e => setEmail(e.target.value)} aria-invalid={!!erreur} aria-describedby="email-ouverture-info"
          style={{ flex:"1 1 190px", minWidth:0, minHeight:50, boxSizing:"border-box", padding:"0 14px", fontSize:16, border:`1px solid ${erreur ? "#a8322a" : "#9fb0bd"}`, borderRadius:2, background:"#fff", color:"#0d1a24" }} />
        <button type="submit" disabled={etat === "envoi"} style={{ flex:"1 0 auto", minHeight:50, padding:"0 24px", border:"none", borderRadius:2, background:"#0d1a24", color:"#fff", fontSize:16, fontWeight:600, cursor:"pointer" }}>{etat === "envoi" ? "Envoi…" : "Me prévenir"}</button>
      </div>
      {erreur && <p role="alert" style={{ margin:"10px 0 0", fontSize:15, color:"#a8322a" }}>{erreur}</p>}
      <p id="email-ouverture-info" style={{ margin:"10px 0 0", fontSize:14, lineHeight:1.5, color:"#4c5b66" }}>
        Un seul message, puis votre adresse est effacée. <button type="button" onClick={voirConfidentialite} style={{ padding:0, border:"none", background:"none", font:"inherit", color:"#1f5f93", textDecoration:"underline", cursor:"pointer" }}>Vos données</button>
      </p>
    </form>
  );
}

// Gestion : les personnes à prévenir, et l'envoi du message d'ouverture
function PersonnesAPrevenir({ ouvert }) {
  const [liste, setListe] = useState(null);
  const [envoi, setEnvoi] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => { appelAlertes("alertes").then(r => { setListe(r.alertes || []); setMessage(r.erreur || ""); }); }, []);
  if (!liste) return null;
  const n = liste.length;
  async function retirer(email) {
    const r = await appelAlertes("alerte-retirer", { email });
    if (r.alertes) setListe(r.alertes);
    setMessage(r.erreur || "");
  }
  async function envoyer() {
    setEnvoi(true); setMessage("");
    let reste = n, r;
    do {
      r = await appelAlertes("alertes-envoyer");
      if (!r.alertes || r.alertes.length >= reste) { r.erreur ||= "L'envoi s'est arrêté. Réessayez."; }
      if (r.alertes) { setListe(r.alertes); reste = r.alertes.length; }
    } while (!r.erreur && reste);
    setMessage(r.erreur || "Tout le monde est prévenu. Les adresses ont été effacées.");
    setEnvoi(false);
  }
  return (
    <section style={{ background:"#fff", border:"1px solid #e6e1d6", borderRadius:3, padding:"20px 16px", marginBottom:14, color:"#0d1a24" }}>
      <h2 style={{ margin:"0 0 6px", fontFamily:TITRE, fontSize:18, fontWeight:400 }}>Personnes à prévenir de l'ouverture : {n}</h2>
      <p style={{ margin:0, fontSize:14, lineHeight:1.5, color:"#4c5b66" }}>{n ? "Elles ont laissé leur email sur le site. Elles recevront un seul message, puis leur adresse sera effacée." : "Les emails laissés par les visiteurs s'afficheront ici."}</p>
      {n > 0 && <>
        <ul style={{ margin:"14px 0", padding:0, listStyle:"none", maxHeight:220, overflowY:"auto", borderTop:"1px solid #d5dde3" }}>
          {liste.map(l => <li key={l.email} style={{ display:"flex", alignItems:"center", justifyContent:"space-between", gap:12, borderBottom:"1px solid #d5dde3", fontSize:14 }}>
            <span style={{ overflowWrap:"anywhere" }}>{l.email}</span>
            <button type="button" aria-label={`Retirer ${l.email}`} disabled={envoi} onClick={() => retirer(l.email)} style={{ minHeight:40, border:"none", background:"none", color:"#1f5f93", fontSize:13, textDecoration:"underline", cursor:"pointer" }}>Retirer</button>
          </li>)}
        </ul>
        <button type="button" disabled={!ouvert || envoi} onClick={envoyer} style={{ width:"100%", minHeight:48, border:"none", borderRadius:3, background: ouvert && !envoi ? "#2270ab" : "#dfe4e8", color: ouvert && !envoi ? "#fff" : "#4c5b66", fontSize:15, fontWeight:600, cursor: ouvert && !envoi ? "pointer" : "default" }}>{envoi ? "Envoi en cours…" : "Envoyer le message d'ouverture"}</button>
        {!ouvert && <p style={{ margin:"8px 0 0", fontSize:13, color:"#4c5b66" }}>Le bouton s'activera quand le site et l'annonce seront ouverts.</p>}
      </>}
      {message && <p role="status" style={{ margin:"12px 0 0", fontSize:14, color:"#0d1a24" }}>{message}</p>}
    </section>
  );
}

// Questions fréquentes de l'accueil. Les réponses reprennent le règlement, les
// tarifs et les CGV : les corriger ici si l'un d'eux change.
const QUESTIONS = [
  ["Serons-nous seuls dans la piscine ?", "Oui, le bassin est réservé à votre groupe pendant tout votre créneau. Pour que le jardin et la terrasse le soient aussi, choisissez l'option Zéro vis-à-vis."],
  ["Peut-on venir s'il pleut ou s'il fait froid ?", "Oui. La piscine est couverte et l'eau est chauffée à 28 °C."],
  ["Combien de temps peut-on réserver ?", "Une heure au minimum, puis par demi-heure supplémentaire."],
  ["Que faut-il apporter ?", "Un maillot de bain et une serviette. Les personnes qui ne savent pas nager doivent porter des brassards ou une bouée. Serviettes, brassards et bouées peuvent aussi s'ajouter en option à la réservation."],
  ["Les enfants sont-ils les bienvenus ?", "Oui, accompagnés d'un adulte qui les surveille en permanence. L'entrée est gratuite avant 3 ans et à moitié prix de 3 à 11 ans."],
  ["Où se garer ?", "Une place de parking privée vous attend sur place."],
  ["Peut-on venir avec un animal ?", "Oui, à l'extérieur uniquement. Les animaux n'entrent pas dans l'espace piscine."],
  ["Puis-je annuler ma réservation ?", "Oui, depuis votre compte. Plus de 48 heures avant le créneau, le remboursement est intégral. Entre 24 et 48 heures, 20 % du prix est retenu, et 50 % à moins de 24 heures."],
];

function AccueilVisiteur({ annonce, reserver, voirAnnonce, voirConfidentialite, bandeaux }) {
  const [adultes, setAdultes] = useState(2);
  const [enfants, setEnfants] = useState(2);
  const [heures, setHeures] = useState(2);
  const photo = nom => annonce.photos[PHOTOS_ACCUEIL[nom]] || annonce.photos[annonce.photoUne || 0] || annonce.photos[0];
  const max = annonce.capaciteMax || 10;
  const complet = adultes + enfants >= max;
  const montants = calculerMontants({
    adultes, enfants12: enfants, creneaux: Array.from({ length: heures * 2 }, (_, i) => 10 + i * PAS), extras: [], extrasChoisis: {},
  });
  const h2 = { margin: 0, fontFamily: TITRE, fontWeight: 400, fontSize: "clamp(30px,3.6vw,52px)", lineHeight: 1.14, textWrap: "balance" };
  const section = { padding: `clamp(56px,8vw,112px) ${COTE}` };
  const duo = { ...section, display: "flex", flexWrap: "wrap", gap: "clamp(28px,4vw,64px)", alignItems: "center" };
  const image = { flex: "1 1 320px", minWidth: 0, width: "100%", height: "clamp(230px,27vw,380px)", objectFit: "cover" };
  const bouton = { display: "inline-flex", alignItems: "center", justifyContent: "center", minHeight: 52, padding: "0 30px", border: "none", borderRadius: 2, fontSize: 16, fontWeight: 600, cursor: "pointer" };
  const filet = "1px solid #d5dde3";
  const rond = { width: 48, height: 48, borderRadius: "50%", border: "1px solid #9fb0bd", background: "#fff", color: "#0d1a24", fontSize: 22, lineHeight: 1, cursor: "pointer" };
  const compteur = (titre, detail, valeur, moins, plus) => (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, padding: "18px 0", borderBottom: filet }}>
      <div><div style={{ fontSize: 18, fontWeight: 500 }}>{titre}</div><div style={{ color: "#4c5b66", fontSize: 15 }}>{detail}</div></div>
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexShrink: 0 }}>
        <button type="button" aria-label={`Moins : ${titre}`} onClick={moins} style={rond}>−</button>
        <div aria-live="polite" style={{ width: 44, textAlign: "center", fontFamily: TITRE, fontSize: 24 }}>{valeur}</div>
        <button type="button" aria-label={`Plus : ${titre}`} onClick={plus} style={rond}>+</button>
      </div>
    </div>
  );
  return (
    <main style={{ background: "#fff", color: "#0d1a24", fontSize: 17, lineHeight: 1.6, overflow: "hidden" }}>
      {bandeaux}
      <section style={{ position: "relative", minHeight: "min(500px, 66vh)", display: "flex", flexDirection: "column", justifyContent: "flex-end", background: "#0d1a24", color: "#fff" }}>
        {photo("nuit") && <img src={photo("nuit")} alt="La piscine couverte éclairée le soir" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", objectPosition: "55% 0%" }} />}
        {/* Léger voile en bas, pour la lisibilité du titre : la photo n'est pas modifiée */}
        <div aria-hidden="true" style={{ position: "absolute", inset: 0, background: "linear-gradient(180deg, rgba(13,26,36,0) 34%, rgba(13,26,36,.34) 58%, rgba(13,26,36,.76) 100%)" }} />
        <div style={{ position: "relative", padding: `96px ${COTE} clamp(32px,4vw,48px)`, display: "flex", flexWrap: "wrap", alignItems: "flex-end", justifyContent: "space-between", gap: "32px 64px" }}>
          <div style={{ flex: "1 1 300px", maxWidth: 820 }}>
            <h1 style={{ margin: 0, fontFamily: TITRE, fontWeight: 400, fontSize: "clamp(40px,5vw,68px)", lineHeight: 1.04, textWrap: "balance" }}>La piscine, rien que pour vous.</h1>
            <p style={{ margin: "20px 0 0", fontSize: "clamp(18px,1.5vw,21px)", maxWidth: "34em" }}>Un bassin de 11 mètres, couvert et chauffé à 28 °C, à réserver à l'heure. À&nbsp;Écouflant, à côté d'Angers.</p>
          </div>
          {annonce.ouvert
            ? <button type="button" onClick={reserver} style={{ ...bouton, background: "#f2c879", color: "#0d1a24" }}>Choisir mon créneau</button>
            : <div style={{ flex:"0 1 420px", background:"#fff", borderTop:"3px solid #f2c879", padding:"22px 24px", boxSizing:"border-box" }}>
                <p style={{ margin:"0 0 14px", color:"#0d1a24" }}>Les réservations sont fermées pour le moment.</p>
                <PrevenezMoi voirConfidentialite={voirConfidentialite} />
              </div>}
        </div>
      </section>

      <section aria-label="Le bassin en chiffres" style={{ padding: `clamp(48px,6vw,88px) ${COTE} 0`, display: "flex", flexWrap: "wrap", gap: "0 32px" }}>
        {[["11 × 5 m", "Le bassin"], ["28 °C", "Température de l'eau"], ["1,10 à 1,80 m", "Profondeur"], [`${max} pers.`, "Au maximum, votre groupe seul"]].map(([a, b]) => (
          <div key={b} style={{ flex: "1 1 150px", padding: "26px 0", borderTop: "1px solid #f2c879" }}>
            <div style={{ fontFamily: TITRE, fontSize: "clamp(27px,3.4vw,48px)", lineHeight: 1.1, whiteSpace: "nowrap" }}>{a}</div>
            <div style={{ marginTop: 8, color: "#4c5b66" }}>{b}</div>
          </div>
        ))}
      </section>

      <section id="lieu" style={section}>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", justifyContent: "space-between", gap: "24px 48px", marginBottom: 36 }}>
          <h2 style={{ ...h2, flex: "1 1 300px" }}>Deux ambiances, de 7 h à minuit</h2>
          <button type="button" onClick={voirAnnonce} style={{ ...bouton, background: "transparent", color: "#0d1a24", border: "1px solid #0d1a24" }}>Toutes les photos et les détails</button>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "36px 24px" }}>
          {[["jour", "En journée", "Le bassin en journée", "La lumière entre par les baies et les pavés de verre. L'eau reste à 28 °C, même quand il pleut dehors."],
            ["soir", "Le soir", "Le bassin le soir, éclairé de l'intérieur", "À la nuit tombée, le bassin s'éclaire de l'intérieur."]].map(([cle, titre, alt, texte]) => (
            <div key={cle} style={{ flex: "1 1 300px", minWidth: 0 }}>
              {photo(cle) && <img src={photo(cle)} alt={alt} style={{ ...image, display: "block", objectPosition: "50% 40%" }} />}
              <h3 style={{ margin: "18px 0 6px", fontFamily: TITRE, fontWeight: 400, fontSize: 24 }}>{titre}</h3>
              <p style={{ margin: 0, maxWidth: "52ch" }}>{texte}</p>
            </div>
          ))}
        </div>
      </section>

      <section style={{ ...duo, background: "#fbf5ea" }}>
        {photo("tonnelle") && <img src={photo("tonnelle")} alt="La tonnelle et sa grande table en bois" style={image} />}
        <div style={{ flex: "1 1 300px" }}>
          <h2 style={h2}>La tonnelle, pour prolonger la baignade</h2>
          <p style={{ margin: "20px 0 0" }}>Une grande table à l'ombre des voilages, pour un goûter, un anniversaire ou un dîner après la baignade.</p>
          <p style={{ margin: "14px 0 0" }}>Le barbecue et les autres options s'ajoutent à la réservation.</p>
        </div>
      </section>

      <section style={{ ...duo, flexWrap: "wrap-reverse" }}>
        <div style={{ flex: "1 1 300px" }}>
          <h2 style={h2}>Tout est prêt à votre arrivée</h2>
          <ul style={{ margin: "24px 0 0", padding: 0, listStyle: "none", borderBottom: filet }}>
            {["3 bains de soleil, table et fauteuils", "Douche et toilettes", "Jardin et jeux d'extérieur", "Parking privé"].map(t => <li key={t} style={{ padding: "13px 0", borderTop: filet }}>{t}</li>)}
          </ul>
        </div>
        {photo("repos") && <img src={photo("repos")} alt="Bains de soleil rouges et bleus au bord du bassin" style={image} />}
      </section>

      <section style={{ background: "#2270ab", color: "#fff", padding: `clamp(56px,7vw,104px) ${COTE}`, display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "32px 64px" }}>
        <div style={{ flex: "1 1 300px", maxWidth: 760 }}>
          <h2 style={h2}>Zéro vis-à-vis, si vous le souhaitez</h2>
          <p style={{ margin: "20px 0 0", fontSize: 19, maxWidth: "54ch" }}>Rideaux fermés, jardin et terrasse réservés : aucun regard extérieur, du début à la fin de votre créneau.</p>
        </div>
        <div style={{ flex: "0 1 300px" }}>
          <div style={{ fontFamily: TITRE, fontSize: "clamp(44px,5vw,68px)", lineHeight: 1, color: "#ffe0a3" }}>Offert</div>
          <p style={{ margin: "12px 0 0" }}>dès 30&nbsp;€ de réservation, sinon 15&nbsp;€</p>
        </div>
      </section>

      <section id="tarifs" style={{ ...section, display: "flex", flexWrap: "wrap", gap: "clamp(40px,6vw,96px)" }}>
        <div style={{ flex: "1 1 300px" }}>
          <h2 style={h2}>Des tarifs simples, à l'heure</h2>
          <div style={{ marginTop: 28, borderTop: filet }}>
            {[["Adulte", "Par heure", formatEur(TARIF_BASE)], ["Enfant de 3 à 11 ans", "Par heure, gratuit avant 3 ans", formatEur(TARIF_BASE * .5)], ["Après 20 h", "Par adulte et par heure", "+ " + formatEur(TARIF_SOIREE)], ["Groupe de 5 adultes", "Forfait de 3 heures", formatEur(FORMULES_GROUPE.groupe5.prix)], ["Groupe de 10 personnes", "Forfait de 3 heures", formatEur(FORMULES_GROUPE.groupe10.prix)]].map(([a, b, c]) => (
              <div key={a} style={{ display: "flex", justifyContent: "space-between", gap: 20, padding: "18px 0", borderBottom: filet }}>
                <div><div style={{ fontSize: 18, fontWeight: 500 }}>{a}</div><div style={{ color: "#4c5b66", fontSize: 15 }}>{b}</div></div>
                <div style={{ fontFamily: TITRE, fontSize: 24, whiteSpace: "nowrap" }}>{c.replace(",00", "")}</div>
              </div>
            ))}
          </div>
        </div>
        <div style={{ flex: "1 1 300px", background: "#e9f1f7", padding: "clamp(24px,3vw,44px)", boxSizing: "border-box", alignSelf: "flex-start" }}>
          <h3 style={{ margin: "0 0 10px", fontFamily: TITRE, fontWeight: 400, fontSize: 30, lineHeight: 1.2 }}>Estimer ma réservation</h3>
          {compteur("Adultes", "12 ans et plus", adultes, () => setAdultes(n => Math.max(1, n - 1)), () => complet || setAdultes(n => n + 1))}
          {compteur("Enfants", "De 3 à 11 ans", enfants, () => setEnfants(n => Math.max(0, n - 1)), () => complet || setEnfants(n => n + 1))}
          {compteur("Durée", "En journée, avant 20 h", `${heures} h`, () => setHeures(n => Math.max(1, n - 1)), () => setHeures(n => Math.min(8, n + 1)))}
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", justifyContent: "space-between", gap: 20, paddingTop: 28 }}>
            <div aria-live="polite">
              <div style={{ fontFamily: TITRE, fontSize: 48, lineHeight: 1, whiteSpace: "nowrap" }}>{formatEur(montants.prix)}</div>
              <div style={{ marginTop: 8, color: "#41525e", minHeight: "1.6em" }}>{montants.formuleGroupe ? "Forfait groupe de 3 heures appliqué" : montants.remiseFidelite ? `Remise de ${montants.remiseFidelite} % déjà déduite` : montants.prix >= 30 ? "Zéro vis-à-vis offert" : "Hors options"}</div>
            </div>
            {annonce.ouvert && <button type="button" onClick={reserver} style={{ ...bouton, background: "#0d1a24", color: "#fff" }}>Voir les créneaux</button>}
          </div>
        </div>
      </section>

      <section id="infos" style={{ background: "#fbf5ea", padding: `clamp(56px,7vw,104px) ${COTE}` }}>
        <h2 style={h2}>Bon à savoir avant de venir</h2>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "36px 40px", marginTop: 40 }}>
          {[["Avec des enfants", "Ils restent sous la responsabilité de leurs accompagnateurs. Brassards ou bouée obligatoires pour qui ne sait pas nager."], ["Avant la baignade", "Douche obligatoire, cheveux longs attachés, sans bijoux ni crème solaire."], ["Anniversaires et événements", "Écrivez-nous à l'avance : nous préparons votre venue avec vous."]].map(([a, b]) => (
            <div key={a} style={{ flex: "1 1 260px", borderTop: "1px solid #f2c879", paddingTop: 20 }}>
              <h3 style={{ margin: "0 0 8px", fontFamily: TITRE, fontWeight: 400, fontSize: 22 }}>{a}</h3>
              <p style={{ margin: 0, color: "#41505b" }}>{b}</p>
            </div>
          ))}
        </div>
      </section>
      <section id="questions" style={{ ...section, display:"flex", flexWrap:"wrap", gap:"32px clamp(40px,6vw,96px)" }}>
        <h2 style={{ ...h2, flex:"1 1 260px" }}>Vos questions</h2>
        <div style={{ flex:"2 1 320px", minWidth:0, borderTop:filet }}>
          {QUESTIONS.map(([q, r]) => (
            <details key={q} style={{ borderBottom:filet }}>
              <summary style={{ padding:"18px 0", fontSize:18, fontWeight:500, cursor:"pointer" }}>{q}</summary>
              <p style={{ margin:0, padding:"0 0 22px", maxWidth:"62ch", color:"#41505b" }}>{r}</p>
            </details>
          ))}
        </div>
      </section>
    </main>
  );
}

// Notation par étoiles — de vrais boutons radio accessibles : navigables au
// clavier (Tabulation + Entrée/Espace) et annoncés par les lecteurs d'écran.
function Stars({ value, onChange }) {
  return (
    <div role="radiogroup" aria-label="Note de 1 à 5 étoiles" style={{ display: "flex", gap: 8, justifyContent: "center", margin: "8px 0" }}>
      {[1, 2, 3, 4, 5].map(s => (
        <button
          key={s}
          type="button"
          role="radio"
          aria-checked={s === value}
          aria-label={`${s} étoile${s > 1 ? "s" : ""} sur 5`}
          onClick={() => onChange(s)}
          style={{ fontSize: 34, cursor: "pointer", background: "none", border: "none", padding: 2, lineHeight: 1, filter: s <= value ? "none" : "grayscale(1) opacity(.35)", transition: "filter .2s" }}>
          <span aria-hidden="true">⭐</span>
        </button>
      ))}
    </div>
  );
}

function PhotoUploader({ label, photos, onChange, reference = null }) {
  const [renommageIdx, setRenommageIdx] = useState(null);
  const [nomTemp, setNomTemp] = useState("");

  function handleFiles(e) {
    const files = Array.from(e.target.files);
    if (!files.length) return;
    // Compression indispensable : les photos d'état des lieux sont nombreuses
    // et étaient enregistrées en pleine résolution, ce qui faisait échouer la sauvegarde.
    Promise.all(files.map(f => compresserImage(f).then(url => ({ name: f.name, url }))))
      .then(nw => onChange([...photos, ...nw]))
      .catch(err => {
        console.error("Compression photo échouée:", err);
        alert("Une des images n'a pas pu être traitée. Réessaie avec une autre photo.");
      });
    e.target.value = "";
  }

  function validerRenommage(i) {
    onChange(photos.map((p, j) => j === i ? { ...p, name: nomTemp || p.name } : p));
    setRenommageIdx(null);
    setNomTemp("");
  }

  return (
    <div style={{ marginBottom: 10 }}>
      <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 5, color: "#0d1a24" }}>{label}</div>
      {reference && reference.length > 0 && (
        <div style={{ marginBottom: 7 }}>
          <div style={{ fontSize: 11, color: "#4c5b66", marginBottom: 3, fontWeight: 600 }}>📸 Référence :</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
            {reference.map((p, i) => (
              <div key={i} style={{ position: "relative" }}>
                <img src={p.url} alt="" style={{ width: 55, height: 55, objectFit: "cover", borderRadius: 3, border: "1px solid #e2b55c" }} />
                <div style={{ position: "absolute", bottom: 0, left: 0, right: 0, background: "rgba(0,0,0,.5)", color: "#fff", fontSize: 8, textAlign: "center", borderRadius: "0 0 5px 5px" }}>REF</div>
              </div>
            ))}
          </div>
        </div>
      )}
      {/* Deux boutons distincts : prendre une photo OU choisir dans la galerie */}
      <div style={{ display: "flex", gap: 6 }}>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "7px 12px", background: "#2f7fb8", color: "#fff", borderRadius: 3, cursor: "pointer", fontSize: 12, fontWeight: 600 }}>
          📷 Prendre une photo
          <input type="file" accept="image/*" capture="environment" multiple style={{ display: "none" }} onChange={handleFiles} />
        </label>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "7px 12px", background: "#2270ab", color: "#fff", borderRadius: 3, cursor: "pointer", fontSize: 12, fontWeight: 600 }}>
          🖼️ Choisir un fichier
          <input type="file" accept="image/*" multiple style={{ display: "none" }} onChange={handleFiles} />
        </label>
      </div>
      {photos.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
          {photos.map((p, i) => (
            <div key={i} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}>
              <div style={{ position: "relative" }}>
                <img src={p.url} alt="" style={{ width: 60, height: 60, objectFit: "cover", borderRadius: 3, border: "1px solid #2f7fb8" }} />
                <button onClick={() => onChange(photos.filter((_, j) => j !== i))} title="Supprimer" style={{ position: "absolute", top: -5, right: -5, background: "#b5382c", color: "#fff", border: "none", borderRadius: "50%", width: 17, height: 17, cursor: "pointer", fontSize: 10, fontWeight: 700 }}>×</button>
                {/* Remplacer la photo en place, sans devoir la supprimer puis recommencer */}
                <label title="Remplacer cette photo" style={{ position: "absolute", bottom: -5, right: -5, background: "#2270ab", color: "#fff", borderRadius: "50%", width: 17, height: 17, cursor: "pointer", fontSize: 9, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center" }}>
                  🔄
                  <input type="file" accept="image/*" style={{ display: "none" }} onChange={e => {
                    const f = e.target.files[0];
                    if (!f) return;
                    compresserImage(f)
                      .then(url => onChange(photos.map((x, j) => j === i ? { ...x, url, name: f.name } : x)))
                      .catch(() => alert("Cette image n'a pas pu être traitée."));
                    e.target.value = "";
                  }} />
                </label>
              </div>
              {renommageIdx === i ? (
                <div style={{ display: "flex", gap: 3 }}>
                  <input autoFocus value={nomTemp} onChange={e => setNomTemp(e.target.value)}
                    onKeyDown={e => e.key === "Enter" && validerRenommage(i)}
                    style={{ width: 64, fontSize: 10, padding: "2px 4px", borderRadius: 4, border: "1px solid #d5dde3" }} />
                  <button onClick={() => validerRenommage(i)} style={{ fontSize: 10, padding: "2px 5px", borderRadius: 4, background: "#2270ab", color: "#fff", border: "none", cursor: "pointer" }}>✓</button>
                </div>
              ) : (
                <div onClick={() => { setRenommageIdx(i); setNomTemp(p.name || ""); }}
                  style={{ fontSize: 10, color: "#4c5b66", cursor: "pointer", maxWidth: 64, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textDecoration: "underline dotted" }}
                  title="Cliquer pour renommer">
                  ✏️ {p.name || "photo"}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}


// ─── Calendrier visuel ────────────────────────────────────────────────────────
function CalendrierDisponibilites({ disponibilites, reservations, onSelectDate, selectedDate }) {
  const [nav, setNav] = useState(() => { const d = new Date(); return { year: d.getFullYear(), month: d.getMonth() }; });
  const { year, month } = nav;
  const todayStr = today();

  const premier = new Date(year, month, 1);
  const dernierJour = new Date(year, month + 1, 0).getDate();
  // Lundi=0
  let debutGrille = (premier.getDay() + 6) % 7;
  const cases = [];
  for (let i = 0; i < debutGrille; i++) cases.push(null);
  for (let d = 1; d <= dernierJour; d++) cases.push(d);

  function statutJour(d) {
    const iso = isoDate(year, month, d);
    if (iso < todayStr) return "passe";
    if (!disponibilites[iso] || disponibilites[iso].length === 0) return "ferme";
    const statuts = statutHeures(disponibilites, reservations, iso);
    // Dispo seulement s'il reste au moins 1h consécutive (2 créneaux de 30 min adjacents)
    const libres = ALL_SLOTS.filter(h => statuts[h] === "libre");
    const auMoinsUneHeure = libres.some(h => libres.includes(h + PAS));
    if (!auMoinsUneHeure) return "complet";
    return "dispo";
  }

  const couleurs = { passe: "#dfe4e8", ferme: "#efe9e4", complet: "#f6e6c4", dispo: "#dcebf5", selected: "#1f5f93" };
  const textCouleurs = { passe: "#6b7780", ferme: "#8a7f77", complet: "#77500f", dispo: "#1f5f93", selected: "#fff" };

  return (
    <div>
      {/* Nav mois */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
        <button onClick={() => setNav(n => { let m = n.month - 1, y = n.year; if (m < 0) { m = 11; y--; } return { year: y, month: m }; })}
          style={{ background: "none", border: "none", fontSize: 20, cursor: "pointer", color: "#1f5f93", padding: "8px 16px" }}>‹</button>
        <span style={{ fontWeight: 700, fontSize: 18, color: "#0d1a24" }}>{MOIS[month]} {year}</span>
        <button onClick={() => setNav(n => { let m = n.month + 1, y = n.year; if (m > 11) { m = 0; y++; } return { year: y, month: m }; })}
          style={{ background: "none", border: "none", fontSize: 20, cursor: "pointer", color: "#1f5f93", padding: "8px 16px" }}>›</button>
      </div>
      {/* Jours semaine */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(7,1fr)", gap: 3, marginBottom: 3 }}>
        {JOURS.map(j => <div key={j} style={{ textAlign: "center", fontSize: 14, fontWeight: 700, color: "#4c5b66", padding: "2px 0" }}>{j}</div>)}
      </div>
      {/* Cases */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(7,1fr)", gap: 3 }}>
        {cases.map((d, i) => {
          if (!d) return <div key={i} />;
          const iso = isoDate(year, month, d);
          const st = statutJour(d);
          const sel = iso === selectedDate;
          const cliquable = st === "dispo";
          return (
            <div key={i} onClick={() => cliquable && onSelectDate(iso)}
              style={{
                borderRadius: 3, padding: "10px 2px", textAlign: "center",
                background: sel ? couleurs.selected : couleurs[st],
                color: sel ? textCouleurs.selected : textCouleurs[st],
                fontWeight: sel ? 700 : 600, fontSize: 16,
                cursor: cliquable ? "pointer" : "default",
                border: sel ? "1px solid #1f5f93" : "1px solid transparent",
                transition: "all .15s",
              }}>
              {d}
            </div>
          );
        })}
      </div>
      {/* Légende */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
        {[["#dcebf5", "#1f5f93", "Disponible"], ["#f6e6c4", "#77500f", "Complet"], ["#efe9e4", "#8a7f77", "Fermé"], ["#dfe4e8", "#6b7780", "Passé"]].map(([bg, col, label]) => (
          <div key={label} style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 14 }}>
            <div style={{ width: 12, height: 12, borderRadius: 3, background: bg, border: `1px solid ${col}` }} />
            <span style={{ color: "#4c5b66" }}>{label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Sélecteur horaire par cases cliquables ──────────────────────────────────
function SelecteurHoraire({ disponibilites, reservations, date, creneaux, onToggle }) {
  const statuts = useMemo(() => statutHeures(disponibilites, reservations, date), [disponibilites, reservations, date]);

  function toggleHeure(h) {
    const st = statuts[h];
    if (st !== "libre") return;
    let next;
    if (creneaux.includes(h)) {
      // Désélectionner : on peut uniquement enlever une extrémité
      const min = Math.min(...creneaux), max = Math.max(...creneaux);
      if (h !== min && h !== max) return; // impossible de désélectionner au milieu
      next = creneaux.filter(c => c !== h);
    } else {
      // Sélectionner : doit être adjacent au bloc existant ou bloc vide
      if (creneaux.length === 0) {
        next = [h];
      } else {
        const min = Math.min(...creneaux), max = Math.max(...creneaux);
        if (h === min - PAS || h === max + PAS) next = [...creneaux, h].sort((a,b)=>a-b);
        else return; // non adjacent
      }
    }
    // Vérifier les tampons vis-à-vis des autres réservations
    if (next.length > 0) {
      const allStatuts = statutHeures(disponibilites, reservations, date);
      const newMin = Math.min(...next), newMax = Math.max(...next);
      if (allStatuts[newMin - PAS] === "reserve" || allStatuts[newMax + PAS] === "reserve") return;
    }
    onToggle(next);
  }

  const coulBg = { libre: "#e9f1f7", reserve: "#f3dcd8", tampon: "#f6e6c4", ferme: "#f0f0f0", passe: "#f0f0f0" };
  const coulText = { libre: "#1f5f93", reserve: "#a8322a", tampon: "#77500f", ferme: "#7f8b94", passe: "#7f8b94" };

  return (
    <div>
      <div style={{ fontSize: 14, color: "#4c5b66", marginBottom: 10, lineHeight: 1.5 }}>
        Chaque bouton représente un bloc de <strong style={{color:"#1f5f93"}}>30 minutes</strong> (ex. « 07:00→07:30 »). Sélectionnez-en plusieurs à la suite pour allonger votre session — minimum <strong style={{color:"#1f5f93"}}>1 heure</strong> (2 blocs).<br/>
        <span style={{ fontSize: 14 }}>Pour le jour même, réservez au moins <strong>{Math.round(DELAI_MIN_RESERVATION * 60)} min à l'avance</strong> (temps de préparation de la piscine).</span>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(104px,1fr))", gap: 6 }}>
        {ALL_SLOTS.map(h => {
          const st = statuts[h];
          const sel = creneaux.includes(h);
          const isMin = sel && h === Math.min(...creneaux);
          const isMax = sel && h === Math.max(...creneaux);
          const cliquable = st === "libre";
          // Adjacent au bloc = peut être sélectionné
          const adjacent = creneaux.length > 0 && (h === Math.min(...creneaux) - PAS || h === Math.max(...creneaux) + PAS);

          let bg, color, border;
          if (sel) { bg = "#1f5f93"; color = "#fff"; border = "1px solid #1f5f93"; }
          else if (cliquable && (creneaux.length === 0 || adjacent)) { bg = "#e9f1f7"; color = "#1f5f93"; border = "1px solid #2f7fb8"; }
          else { bg = coulBg[st] || "#f0f0f0"; color = coulText[st] || "#7f8b94"; border = "1px solid transparent"; }

          return (
            <div key={h} onClick={() => toggleHeure(h)}
              style={{
                borderRadius: 3, padding: "9px 2px", fontSize: 14, fontWeight: 700,
                background: bg, color, border,
                cursor: cliquable ? "pointer" : "not-allowed",
                textAlign: "center",
                transition: "all .15s",
                position: "relative",
              }}>
              {padH(h)}<span style={{ fontWeight: 400, opacity: 1 }}>→{padH(h + PAS)}</span>
              <br />
              <span style={{ fontSize: 14, fontWeight: 400 }}>
                {sel ? (isMin && isMax ? "✓ 30 min" : isMin ? "← début" : isMax ? "fin →" : "✓") : 
                 st === "reserve" ? "Réservé" : st === "tampon" ? "Indisponible" : st === "passe" ? "Passé" : st === "ferme" ? "Fermé" : "Libre"}
              </span>
              {h >= 20 && st === "libre" && !sel && <div style={{ fontSize: 14, color: "#8a5d10", marginTop: 1 }}>+1€/h </div>}
            </div>
          );
        })}
      </div>
      {creneaux.length > 0 && (
        <div style={{ marginTop: 12, background: "#2270ab", borderRadius: 3, padding: "10px 14px", color: "#fff", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ fontSize: 14, fontWeight: 600 }}>
            {padH(Math.min(...creneaux))} → {padH(Math.max(...creneaux) + PAS)}
          </div>
          <div style={{ fontWeight: 700, fontSize: 15 }}>{formatDuree(creneaux.length)} sélectionnée{creneaux.length > 2 ? "s" : ""}</div>
          <button onClick={() => onToggle([])} style={{ background: "rgba(255,255,255,.25)", border: "none", color: "#fff", borderRadius: 3, padding: "4px 10px", fontSize: 14, cursor: "pointer", fontWeight: 600 }}>Effacer</button>
        </div>
      )}
      {creneaux.length === 1 && (
        <div style={{ marginTop: 8, background: "#fbf5ea", border: "1px solid #e2b55c", borderRadius: 3, padding: "8px 12px", fontSize: 14, color: "#77500f", fontWeight: 600 }}>
          Réservation minimum : 1 heure. Ajoutez au moins un créneau de 30 minutes.
        </div>
      )}
      {/* Légende */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
        {[["#1f5f93","#fff","Sélectionné"],["#e9f1f7","#1f5f93","Libre"],["#f3dcd8","#a8322a","Réservé"],["#f6e6c4","#77500f","Indisponible"],["#f0f0f0","#7f8b94","Fermé"],["#f0f0f0","#7f8b94","Passé"]].map(([bg,col,label])=>(
          <div key={label} style={{display:"flex",alignItems:"center",gap:3,fontSize:14}}>
            <div style={{width:12,height:12,borderRadius:3,background:bg,border:`1px solid ${col}`}}/>
            <span style={{color:"#4c5b66"}}>{label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────
const card = { background: "#fff", border: "1px solid #e6e1d6", borderRadius: 3, padding: "clamp(20px,4vw,32px)", marginBottom: 18 };
const btnP = { background: "#0d1a24", color: "#fff", border: "none", borderRadius: 3, padding: "15px 24px", fontSize: 16, fontWeight: 600, cursor: "pointer", width: "100%", marginTop: 8 };
const btnS = { background: "transparent", color: "#0d1a24", border: "1px solid #0d1a24", borderRadius: 3, padding: "14px 24px", fontSize: 16, fontWeight: 600, cursor: "pointer", width: "100%", marginTop: 10 };
const lbl = { fontSize: 15, fontWeight: 600, color: "#0d1a24", marginBottom: 5, display: "block" };
const inp = { width: "100%", padding: "12px 13px", borderRadius: 3, fontSize: 16, border: "1px solid #9fb0bd", background: "#fff", boxSizing: "border-box", fontFamily: "Figtree,sans-serif" };
const TITRE = "'Tenor Sans','Gill Sans',sans-serif";
const COTE = "clamp(20px,6vw,96px)";

// ─── Composant Gestion Annonce ───────────────────────────────────────────────
function GestionAnnonce({ annonce, setAnnonce, onVoir }) {
  const [ongletAnnonce, setOngletAnnonce] = useState("infos");
  const tabStyle = t => ({ flex:1, padding:"8px 0", borderRadius:3, fontSize:11, fontWeight:600, border:"none", cursor:"pointer", background:ongletAnnonce===t?"#2270ab":"#eef3f7", color:ongletAnnonce===t?"#fff":"#1f5f93" });

  // Brouillon local : les modifications ne sont appliquées qu'au clic sur "Enregistrer"
  const [brouillon, setBrouillon] = useState(annonce);
  // États du petit formulaire d'ajout d'équipement personnalisé
  const [eqNouveauLabel, setEqNouveauLabel] = useState("");
  const [eqNouvelEmoji, setEqNouvelEmoji] = useState("🅿️");
  const [eqEmojiOuvert, setEqEmojiOuvert] = useState(false);
  const [sauvegarde, setSauvegarde] = useState(false);
  const [enregistrementEnCours, setEnregistrementEnCours] = useState(false);
  const [erreurSauvegarde, setErreurSauvegarde] = useState(false);
  const [nouvellePrecision, setNouvellePrecision] = useState({ emoji:"📌", texte:"" });

  // Si les données arrivent après le montage (chargement Supabase asynchrone), on resynchronise
  // mais seulement si l'utilisateur n'a pas déjà commencé à modifier le brouillon
  const [premiereSyncFaite, setPremiereSyncFaite] = useState(false);
  useEffect(() => {
    if (!premiereSyncFaite && annonce) {
      setBrouillon(annonce);
      setPremiereSyncFaite(true);
    }
  }, [annonce, premiereSyncFaite]);

  const modifie = JSON.stringify(brouillon) !== JSON.stringify(annonce);

  async function enregistrer() {
    setEnregistrementEnCours(true);
    setErreurSauvegarde(false);
    // L'hébergeur refuse les envois de plus de 4,5 Mo : on le dit clairement
    if (new Blob([JSON.stringify(brouillon)]).size > 4.3e6) {
      setEnregistrementEnCours(false);
      setErreurSauvegarde("photos");
      return;
    }
    const ok = await sauvegarderAnnonce(brouillon);
    setEnregistrementEnCours(false);
    if (ok) {
      setAnnonce(brouillon);
      setSauvegarde(true);
      setTimeout(() => setSauvegarde(false), 2500);
    } else {
      setErreurSauvegarde(true);
    }
  }

  function annulerModifs() {
    setBrouillon(annonce);
  }

  const BoutonSauvegarde = () => (
    <div style={{ display:"flex", gap:8, alignItems:"center", marginBottom:14 }}>
      <button onClick={enregistrer} disabled={!modifie || enregistrementEnCours}
        style={{ flex:1, padding:"12px", borderRadius:3, background: (modifie && !enregistrementEnCours) ? "#2270ab" : "#dfe4e8", color: (modifie && !enregistrementEnCours) ? "#fff" : "#6b7780", border:"none", fontWeight:700, fontSize:14, cursor: (modifie && !enregistrementEnCours) ? "pointer" : "not-allowed", transition:"all .2s" }}>
        {enregistrementEnCours ? "⏳ Enregistrement..." : "💾 Enregistrer les modifications"}
      </button>
      {modifie && !enregistrementEnCours && (
        <button onClick={annulerModifs} style={{ padding:"12px 16px", borderRadius:3, background:"#fff", color:"#b5382c", border:"1px solid #b5382c", fontWeight:600, fontSize:13, cursor:"pointer" }}>
          Annuler
        </button>
      )}
    </div>
  );

  const BandeauStatut = () => (
    <>
      {sauvegarde && (
        <div style={{ background:"#e9f1f7", border:"1px solid #2f7fb8", borderRadius:3, padding:"10px 14px", marginBottom:12, color:"#1f5f93", fontWeight:600, fontSize:13, display:"flex", alignItems:"center", gap:8 }}>
          ✅ Modifications enregistrées avec succès
        </div>
      )}
      {erreurSauvegarde && (
        <div style={{ background:"#faeeec", border:"1px solid #b5382c", borderRadius:3, padding:"10px 14px", marginBottom:12, color:"#a8322a", fontWeight:600, fontSize:13 }}>
          {erreurSauvegarde === "photos"
            ? "❌ Rien n'a été enregistré : les photos prennent trop de place. Retirez-en une ou deux, puis enregistrez à nouveau."
            : "❌ Erreur lors de l'enregistrement — vérifiez votre connexion et réessayez"}
        </div>
      )}
      {modifie && !sauvegarde && !enregistrementEnCours && (
        <div style={{ background:"#fbf5ea", border:"1px solid #e2b55c", borderRadius:3, padding:"10px 14px", marginBottom:12, color:"#77500f", fontWeight:600, fontSize:13, display:"flex", alignItems:"center", gap:8 }}>
          ⚠️ Modifications non enregistrées — pensez à cliquer sur "Enregistrer"
        </div>
      )}
    </>
  );

  return (
    <div>
      <BandeauStatut/>
      {/* Sous-onglets */}
      <div style={{ display:"flex", gap:5, marginBottom:14 }}>
        <button style={tabStyle("infos")} onClick={()=>setOngletAnnonce("infos")}>📝 Infos</button>
        <button style={tabStyle("photos")} onClick={()=>setOngletAnnonce("photos")}>📷 Photos</button>
        <button style={tabStyle("reglement")} onClick={()=>setOngletAnnonce("reglement")}>📋 Règles</button>
        <button style={tabStyle("securite")} onClick={()=>setOngletAnnonce("securite")}>🛡️ Sécu</button>
      </div>

      {/* Boutons aperçu / statut */}
      <div style={{ display:"flex", gap:8, marginBottom:14 }}>
        <button onClick={onVoir} style={{ flex:1, padding:"9px", borderRadius:3, background:"#2f7fb8", color:"#fff", border:"none", fontWeight:700, fontSize:13, cursor:"pointer" }}>
          👁 Voir l'annonce
        </button>
        <button onClick={()=>setBrouillon(a=>({...a,ouvert:!a.ouvert}))}
          style={{ flex:1, padding:"9px", borderRadius:3, background:brouillon.ouvert?"#b5382c":"#2f7fb8", color:"#fff", border:"none", fontWeight:700, fontSize:13, cursor:"pointer" }}>
          {brouillon.ouvert?"✗ Fermer l'annonce":"✓ Ouvrir l'annonce"}
        </button>
      </div>

      {/* ── INFOS ── */}
      {ongletAnnonce==="infos" && (
        <div style={{ background:"#fff", border:"1px solid #e6e1d6", borderRadius:3, padding:"20px 16px", marginBottom:14 }}>
          <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:17, color:"#0d1a24", fontWeight:400, marginBottom:12 }}>📝 Informations générales</div>
          <div style={{ marginBottom:10 }}>
            <label style={{ fontSize:13, fontWeight:600, color:"#1f5f93", marginBottom:4, display:"block" }}>Titre</label>
            <input style={{ width:"100%", padding:"10px 12px", borderRadius:3, fontSize:14, border:"1px solid #d5dde3", outline:"none", background:"#fff", boxSizing:"border-box" }} value={brouillon.titre} onChange={e=>setBrouillon(a=>({...a,titre:e.target.value}))}/>
          </div>
          <div style={{ marginBottom:10 }}>
            <label style={{ fontSize:13, fontWeight:600, color:"#1f5f93", marginBottom:4, display:"block" }}>Description</label>
            <textarea style={{ width:"100%", padding:"10px 12px", borderRadius:3, fontSize:12, border:"1px solid #d5dde3", outline:"none", background:"#fff", boxSizing:"border-box", height:180, resize:"vertical", lineHeight:1.6 }} value={brouillon.description} onChange={e=>setBrouillon(a=>({...a,description:e.target.value}))}/>
          </div>
          <div style={{ display:"grid", gridTemplateColumns:"2fr 1fr 1fr", gap:8, marginBottom:10 }}>
            <div><label style={{ fontSize:13, fontWeight:600, color:"#1f5f93", marginBottom:4, display:"block" }}>Adresse</label><input style={{ width:"100%", padding:"10px 12px", borderRadius:3, fontSize:13, border:"1px solid #d5dde3", outline:"none", background:"#fff", boxSizing:"border-box" }} value={brouillon.adresse} onChange={e=>setBrouillon(a=>({...a,adresse:e.target.value}))}/></div>
            <div><label style={{ fontSize:13, fontWeight:600, color:"#1f5f93", marginBottom:4, display:"block" }}>CP</label><input style={{ width:"100%", padding:"10px 12px", borderRadius:3, fontSize:13, border:"1px solid #d5dde3", outline:"none", background:"#fff", boxSizing:"border-box" }} value={brouillon.codePostal} onChange={e=>setBrouillon(a=>({...a,codePostal:e.target.value}))}/></div>
            <div><label style={{ fontSize:13, fontWeight:600, color:"#1f5f93", marginBottom:4, display:"block" }}>Ville</label><input style={{ width:"100%", padding:"10px 12px", borderRadius:3, fontSize:13, border:"1px solid #d5dde3", outline:"none", background:"#fff", boxSizing:"border-box" }} value={brouillon.ville} onChange={e=>setBrouillon(a=>({...a,ville:e.target.value}))}/></div>
          </div>
          <div style={{ marginBottom:12 }}>
            <label style={{ fontSize:13, fontWeight:600, color:"#1f5f93", marginBottom:6, display:"block" }}>Capacité maximale</label>
            <div style={{ display:"flex", alignItems:"center", gap:12 }}>
              <button onClick={()=>setBrouillon(a=>({...a,capaciteMax:Math.max(1,a.capaciteMax-1)}))} style={{ width:32,height:32,borderRadius:"50%",border:"1px solid #1f5f93",background:"#fff",color:"#1f5f93",fontSize:18,fontWeight:700,cursor:"pointer" }}>−</button>
              <span style={{ fontWeight:700, fontSize:18 }}>{brouillon.capaciteMax} pers.</span>
              <button onClick={()=>setBrouillon(a=>({...a,capaciteMax:a.capaciteMax+1}))} style={{ width:32,height:32,borderRadius:"50%",border:"none",background:"#2270ab",color:"#fff",fontSize:18,fontWeight:700,cursor:"pointer" }}>+</button>
            </div>
          </div>
          <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr 1fr", gap:8, marginBottom:12 }}>
            <div>
              <label style={{ fontSize:13, fontWeight:600, color:"#1f5f93", marginBottom:4, display:"block" }}>Vis-à-vis</label>
              <select style={{ width:"100%", padding:"10px 12px", borderRadius:3, fontSize:13, border:"1px solid #d5dde3", outline:"none", background:"#fff", boxSizing:"border-box" }} value={brouillon.visAVis} onChange={e=>setBrouillon(a=>({...a,visAVis:e.target.value}))}>
                <option value="aucun">Aucun</option><option value="leger">Léger</option><option value="complet">Complet</option>
              </select>
            </div>
            <div>
              <label style={{ fontSize:13, fontWeight:600, color:"#1f5f93", marginBottom:4, display:"block" }}>Présence</label>
              <select style={{ width:"100%", padding:"10px 12px", borderRadius:3, fontSize:13, border:"1px solid #d5dde3", outline:"none", background:"#fff", boxSizing:"border-box" }} value={brouillon.presenceProprietaire} onChange={e=>setBrouillon(a=>({...a,presenceProprietaire:e.target.value}))}>
                <option value="oui">Oui</option><option value="non">Non</option><option value="occasionnellement">Occasionnellement</option>
              </select>
            </div>
            <div>
              <label style={{ fontSize:13, fontWeight:600, color:"#1f5f93", marginBottom:4, display:"block" }}>Entretien</label>
              <select style={{ width:"100%", padding:"10px 12px", borderRadius:3, fontSize:13, border:"1px solid #d5dde3", outline:"none", background:"#fff", boxSizing:"border-box" }} value={brouillon.produitEntretien} onChange={e=>setBrouillon(a=>({...a,produitEntretien:e.target.value}))}>
                <option value="chlore">Chlore</option><option value="sel">Sel</option><option value="brome">Brome</option><option value="autres">Autres</option>
              </select>
            </div>
          </div>
          <div style={{ marginBottom:12 }}>
            <label style={{ fontSize:13, fontWeight:600, color:"#1f5f93", marginBottom:8, display:"block" }}>Équipements</label>
            <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:6 }}>
              {Object.entries(EQUIPEMENTS_LABELS).map(([k,[emoji,label]])=>(
                <label key={k} style={{ display:"flex", alignItems:"center", gap:7, cursor:"pointer", padding:"7px 9px", borderRadius:3, background:brouillon.equipements[k]?"#e9f1f7":"#f5f5f5", border:`1px solid ${brouillon.equipements[k]?"#2f7fb8":"#dfe4e8"}` }}>
                  <input type="checkbox" checked={!!brouillon.equipements[k]} onChange={e=>setBrouillon(a=>({...a,equipements:{...a.equipements,[k]:e.target.checked}}))} style={{ accentColor:"#2270ab" }}/>
                  <span style={{ fontSize:12, fontWeight:600, color:brouillon.equipements[k]?"#1f5f93":"#5c6a75" }}>{emoji} {label}</span>
                </label>
              ))}
              {/* Équipements personnalisés ajoutés par la propriétaire (ex : parking) */}
              {(brouillon.equipementsPerso||[]).map((eq,i)=>(
                <label key={eq.id} style={{ display:"flex", alignItems:"center", gap:7, cursor:"pointer", padding:"7px 9px", borderRadius:3, background:eq.actif?"#e9f1f7":"#f5f5f5", border:`1px solid ${eq.actif?"#2f7fb8":"#dfe4e8"}` }}>
                  <input type="checkbox" checked={!!eq.actif} onChange={e=>setBrouillon(a=>({...a,equipementsPerso:(a.equipementsPerso||[]).map((x,j)=>j===i?{...x,actif:e.target.checked}:x)}))} style={{ accentColor:"#2270ab" }}/>
                  <span style={{ fontSize:12, fontWeight:600, color:eq.actif?"#1f5f93":"#5c6a75", flex:1 }}>{eq.emoji} {eq.label}</span>
                  <button type="button" onClick={ev=>{ ev.preventDefault(); if(window.confirm(`Supprimer l'équipement "${eq.label}" ?`)) setBrouillon(a=>({...a,equipementsPerso:(a.equipementsPerso||[]).filter((_,j)=>j!==i)})); }}
                    style={{ background:"none", border:"none", color:"#b5382c", cursor:"pointer", fontSize:13, fontWeight:700, padding:0 }}>×</button>
                </label>
              ))}
            </div>
            {/* Formulaire d'ajout d'un équipement personnalisé */}
            <div style={{ background:"#faf7f1", borderRadius:3, padding:"10px 12px", marginTop:8 }}>
              <div style={{ fontSize:12, fontWeight:700, color:"#1f5f93", marginBottom:6 }}>➕ Ajouter un équipement (ex : Parking extérieur)</div>
              <div style={{ display:"flex", gap:7, alignItems:"center" }}>
                <button type="button" onClick={()=>setEqEmojiOuvert(v=>!v)} style={{ width:38, height:38, borderRadius:3, border:"1px solid #d5dde3", background:"#fff", fontSize:18, cursor:"pointer" }}>{eqNouvelEmoji}</button>
                <input value={eqNouveauLabel} onChange={e=>setEqNouveauLabel(e.target.value)} placeholder="Nom de l'équipement" style={{ flex:1, padding:"9px 12px", borderRadius:3, border:"1px solid #d5dde3", fontSize:13 }}/>
                <button type="button" onClick={()=>{
                  const label = eqNouveauLabel.trim();
                  if (!label) return;
                  setBrouillon(a=>({...a, equipementsPerso:[...(a.equipementsPerso||[]), { id:"eqp_"+Date.now(), emoji:eqNouvelEmoji, label, actif:true }]}));
                  setEqNouveauLabel(""); setEqEmojiOuvert(false);
                }} style={{ padding:"9px 16px", borderRadius:3, background:"#2270ab", color:"#fff", border:"none", fontWeight:700, fontSize:13, cursor:"pointer" }}>Ajouter</button>
              </div>
              {eqEmojiOuvert && <SelecteurEmoji onChoisir={em=>{ setEqNouvelEmoji(em); setEqEmojiOuvert(false); }}/>}
            </div>
          </div>
          <div>
            <label style={{ fontSize:13, fontWeight:600, color:"#1f5f93", marginBottom:4, display:"block" }}>Délai minimum avant réservation (heures)</label>
            <input type="number" min={0} max={72} style={{ width:"100%", padding:"10px 12px", borderRadius:3, fontSize:14, border:"1px solid #d5dde3", outline:"none", background:"#fff", boxSizing:"border-box" }} value={brouillon.delaiReservation} onChange={e=>setBrouillon(a=>({...a,delaiReservation:+e.target.value}))}/>
          </div>
        </div>
      )}
      {ongletAnnonce==="infos" && <BoutonSauvegarde/>}

      {/* ── PHOTOS ── */}
      {ongletAnnonce==="photos" && (
        <div style={{ background:"#fff", border:"1px solid #e6e1d6", borderRadius:3, padding:"20px 16px", marginBottom:14 }}>
          <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:17, color:"#0d1a24", fontWeight:400, marginBottom:6 }}>📷 Photos</div>
          <div style={{ fontSize:13, color:"#4c5b66", marginBottom:12 }}>⭐ = photo principale · ▲▼ = réordonner · 🗑 = supprimer</div>
          <label style={{ display:"inline-block", padding:"10px 18px", background:"#2270ab", color:"#fff", borderRadius:3, cursor:"pointer", fontSize:14, fontWeight:700, marginBottom:14 }}>
            📷 Ajouter des photos
            <input type="file" multiple accept="image/*" style={{ display:"none" }} onChange={e=>{
              const files=Array.from(e.target.files);
              if (!files.length) return;
              // Compression avant enregistrement : sans elle, les photos brutes
              // dépassent la taille acceptée par la base et rien n'est conservé.
              Promise.all(files.map(f=>compresserImage(f))).then(urls=>{
                setBrouillon(a=>({...a,photos:[...a.photos,...urls],photoUne:a.photoUne??0}));
              }).catch(err=>{
                console.error("Compression photo échouée:", err);
                alert("Une des images n'a pas pu être traitée. Vérifie qu'il s'agit bien d'une photo (JPEG, PNG ou HEIC converti).");
              });
              e.target.value = ""; // permet de re-sélectionner le même fichier
            }}/>
          </label>
          {brouillon.photos.length===0 ? (
            <div style={{ color:"#4c5b66", fontSize:13, textAlign:"center", padding:"20px", border:"1px dashed #d5dde3", borderRadius:3 }}>
              Aucune photo ajoutée
            </div>
          ) : brouillon.photos.map((url,i)=>(
            <div key={i} style={{ display:"flex", alignItems:"center", gap:8, padding:"8px", borderRadius:3, background:"#f4f8fb", marginBottom:8, border:`1px solid ${brouillon.photoUne===i?"#e2b55c":"#dfe4e8"}` }}>
              <img src={url} alt="" style={{ width:70,height:60,objectFit:"cover",borderRadius:3,flexShrink:0 }}/>
              <div style={{ flex:1, fontSize:12, color:"#4c5b66" }}>
                Photo {i+1}{brouillon.photoUne===i?" ⭐":""}
              </div>
              <div style={{ display:"flex", gap:4 }}>
                <button title="Photo principale" onClick={()=>setBrouillon(a=>({...a,photoUne:i}))} style={{ width:30,height:30,borderRadius:3,border:"none",background:brouillon.photoUne===i?"#e2b55c":"#eef3f7",cursor:"pointer",fontSize:14 }}>⭐</button>
                <button title="Monter" onClick={()=>setBrouillon(a=>{if(i===0)return a;const p=[...a.photos];[p[i-1],p[i]]=[p[i],p[i-1]];return{...a,photos:p,photoUne:a.photoUne===i?i-1:a.photoUne===i-1?i:a.photoUne};})} disabled={i===0} style={{ width:30,height:30,borderRadius:3,border:"none",background:"#eef3f7",cursor:i===0?"not-allowed":"pointer",fontSize:12,opacity:i===0?.4:1 }}>▲</button>
                <button title="Descendre" onClick={()=>setBrouillon(a=>{if(i===a.photos.length-1)return a;const p=[...a.photos];[p[i],p[i+1]]=[p[i+1],p[i]];return{...a,photos:p,photoUne:a.photoUne===i?i+1:a.photoUne===i+1?i:a.photoUne};})} disabled={i===brouillon.photos.length-1} style={{ width:30,height:30,borderRadius:3,border:"none",background:"#eef3f7",cursor:i===brouillon.photos.length-1?"not-allowed":"pointer",fontSize:12,opacity:i===brouillon.photos.length-1?.4:1 }}>▼</button>
                <button title="Supprimer" onClick={()=>setBrouillon(a=>{const p=a.photos.filter((_,j)=>j!==i);return{...a,photos:p,photoUne:p.length===0?null:a.photoUne===i?0:a.photoUne>i?a.photoUne-1:a.photoUne};})} style={{ width:30,height:30,borderRadius:3,border:"none",background:"#faeeec",color:"#b5382c",cursor:"pointer",fontSize:14 }}aria-label={`Supprimer la photo ${i+1}`}>🗑</button>
              </div>
            </div>
          ))}
        </div>
      )}
      {ongletAnnonce==="photos" && <BoutonSauvegarde/>}

      {/* ── RÈGLEMENT ── */}
      {ongletAnnonce==="reglement" && (
        <div style={{ background:"#fff", border:"1px solid #e6e1d6", borderRadius:3, padding:"20px 16px", marginBottom:14 }}>
          <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:17, color:"#0d1a24", fontWeight:400, marginBottom:12 }}>📋 Règlement & autorisations</div>
          <div style={{ display:"grid", gridTemplateColumns:"1fr", gap:8, marginBottom:14 }}>
            {[["enfants","👶","Convient aux enfants (0-12 ans)"],["naturisme","🧘","Naturisme autorisé"],
              ["burkini","👙","Burkini autorisé"],["evenements","🎉","Événements autorisés"],
              ["alcool","🍷","Alcool autorisé"],["fumeur","🚬","Espace fumeur"],
              ["animaux","🐾","Animaux acceptés"],["musique","🎵","Musique autorisée"]].map(([k,emoji,label])=>(
              <label key={k} style={{ display:"flex", alignItems:"center", gap:10, cursor:"pointer", padding:"10px 12px", borderRadius:3, background:brouillon.reglement[k]?"#e9f1f7":"#f5f5f5", border:`1px solid ${brouillon.reglement[k]?"#2f7fb8":"#dfe4e8"}` }}>
                <input type="checkbox" checked={!!brouillon.reglement[k]} onChange={e=>setBrouillon(a=>({...a,reglement:{...a.reglement,[k]:e.target.checked}}))} style={{ width:18,height:18,accentColor:"#2270ab" }}/>
                <span style={{ fontSize:16 }}>{emoji}</span>
                <span style={{ fontSize:13, fontWeight:600, color:brouillon.reglement[k]?"#1f5f93":"#5c6a75" }}>{label}</span>
                <span style={{ marginLeft:"auto", fontSize:16 }}>{brouillon.reglement[k]?"✅":"❌"}</span>
              </label>
            ))}
          </div>
          <div style={{ marginBottom:10 }}>
            <label style={{ fontSize:13, fontWeight:600, color:"#1f5f93", marginBottom:4, display:"block" }}>Délai minimum avant réservation (heures)</label>
            <input type="number" min={0} max={72} style={{ width:"100%", padding:"10px 12px", borderRadius:3, fontSize:14, border:"1px solid #d5dde3", outline:"none", background:"#fff", boxSizing:"border-box" }} value={brouillon.delaiReservation} onChange={e=>setBrouillon(a=>({...a,delaiReservation:+e.target.value}))}/>
          </div>
          <div>
            <label style={{ fontSize:13, fontWeight:600, color:"#1f5f93", marginBottom:8, display:"block" }}>Précisions supplémentaires (règles de vie sur place)</label>
            {brouillon.precisions.map((p, i) => (
              <div key={p.id} style={{ display:"flex", alignItems:"flex-start", gap:8, marginBottom:8, background:"#f5f5f5", borderRadius:3, padding:"9px 10px" }}>
                <span style={{ fontSize:18, flexShrink:0 }}>{p.emoji}</span>
                <textarea value={p.texte} onChange={e=>setBrouillon(a=>({...a, precisions:a.precisions.map((x,j)=>j===i?{...x,texte:e.target.value}:x)}))}
                  style={{ flex:1, padding:"6px 8px", borderRadius:3, fontSize:12, border:"1px solid #d8d8d8", outline:"none", background:"#fff", boxSizing:"border-box", resize:"vertical", minHeight:36, lineHeight:1.5 }}/>
                <button onClick={()=>setBrouillon(a=>({...a, precisions:a.precisions.filter((_,j)=>j!==i)}))}
                  style={{ width:28, height:28, borderRadius:3, border:"none", background:"#faeeec", color:"#b5382c", cursor:"pointer", fontSize:13, flexShrink:0 }}aria-label={`Supprimer la précision ${i+1}`}>🗑</button>
              </div>
            ))}
            {/* Ajout nouvelle règle */}
            <div style={{ display:"flex", gap:8, marginTop:10, background:"#f4f8fb", borderRadius:3, padding:"10px", border:"1px dashed #2f7fb8" }}>
              <input value={nouvellePrecision.emoji} onChange={e=>setNouvellePrecision(p=>({...p,emoji:e.target.value}))} maxLength={2}
                style={{ width:42, padding:"6px", borderRadius:3, fontSize:16, textAlign:"center", border:"1px solid #d5dde3", boxSizing:"border-box" }}/>
              <input value={nouvellePrecision.texte} onChange={e=>setNouvellePrecision(p=>({...p,texte:e.target.value}))}
                placeholder="Nouvelle règle..." style={{ flex:1, padding:"6px 8px", borderRadius:3, fontSize:12, border:"1px solid #d5dde3", boxSizing:"border-box" }}/>
              <button onClick={()=>{
                if(!nouvellePrecision.texte.trim()) return;
                setBrouillon(a=>({...a, precisions:[...a.precisions, {id:"p"+Date.now(), ...nouvellePrecision}]}));
                setNouvellePrecision({emoji:"📌", texte:""});
              }} style={{ padding:"6px 14px", borderRadius:3, background:"#2270ab", color:"#fff", border:"none", fontWeight:700, fontSize:13, cursor:"pointer", flexShrink:0 }}>+ Ajouter</button>
            </div>
          </div>
          <BoutonSauvegarde/>
        </div>
      )}

      {/* ── SÉCURITÉ ── */}
      {ongletAnnonce==="securite" && (
        <div style={{ background:"#fff", border:"1px solid #e6e1d6", borderRadius:3, padding:"20px 16px", marginBottom:14 }}>
          <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:17, color:"#0d1a24", fontWeight:400, marginBottom:6 }}>🛡️ Dispositifs de sécurité</div>
          <div style={{ fontSize:12, color:"#4c5b66", marginBottom:14, lineHeight:1.6 }}>
            Conformité <strong>loi du 03/01/2003</strong> — cochez les dispositifs installés :
          </div>
          <div style={{ display:"grid", gridTemplateColumns:"1fr", gap:8 }}>
            {[["barriere","🚧","Barrière de protection"],["bache","🟦","Bâche de sécurité"],
              ["abri","🏠","Abri de piscine"],["alarme","🔔","Alarme de sécurité"]].map(([k,emoji,label])=>(
              <label key={k} style={{ display:"flex", alignItems:"center", gap:10, cursor:"pointer", padding:"12px 14px", borderRadius:3, background:brouillon.dispositifs[k]?"#e9f1f7":"#f5f5f5", border:`1px solid ${brouillon.dispositifs[k]?"#2f7fb8":"#dfe4e8"}` }}>
                <input type="checkbox" checked={!!brouillon.dispositifs[k]} onChange={e=>setBrouillon(a=>({...a,dispositifs:{...a.dispositifs,[k]:e.target.checked}}))} style={{ width:18,height:18,accentColor:"#2270ab" }}/>
                <span style={{ fontSize:20 }}>{emoji}</span>
                <span style={{ fontSize:13, fontWeight:600, color:brouillon.dispositifs[k]?"#1f5f93":"#5c6a75" }}>{label}</span>
                <span style={{ marginLeft:"auto", fontSize:16 }}>{brouillon.dispositifs[k]?"✅":"❌"}</span>
              </label>
            ))}
          </div>
        </div>
      )}
      {ongletAnnonce==="securite" && <BoutonSauvegarde/>}
    </div>
  );
}

// ─── Composant Stats Avancées ────────────────────────────────────────────────
function StatsAvancees({ reservations, comptes, extras }) {

  // ── Géo (refonte : orientée ciblage communication) ──
  // On travaille au niveau des RÉSERVATIONS (pas des comptes) pour rattacher un
  // CA à chaque provenance. La provenance vient du compte du locataire (adresse
  // renseignée à l'inscription), rattachée via l'email.
  const resAvecGeo = reservations
    .map(r => ({ r, c: comptes[r.email] }))
    .filter(x => x.c && x.c.codePostal && x.c.ville);
  const totalGeo = new Set(resAvecGeo.map(x => x.r.email)).size; // clients géolocalisés distincts

  // Agrégat par ville : nb de réservations, CA généré, distance estimée
  const villesMap = {};
  resAvecGeo.forEach(({ r, c }) => {
    const key = `${c.codePostal} ${c.ville}`;
    if (!villesMap[key]) villesMap[key] = { nb: 0, ca: 0, dist: distanceDepuisPiscine(c.codePostal), clients: new Set() };
    villesMap[key].nb += 1;
    villesMap[key].ca += (r.totalGeneral || r.prix || 0);
    villesMap[key].clients.add(r.email);
  });
  const villesSorted = Object.entries(villesMap)
    .map(([ville, d]) => ({ ville, ...d, nbClients: d.clients.size }))
    .sort((a, b) => b.ca - a.ca);

  // Agrégat par département
  const deptMap = {};
  resAvecGeo.forEach(({ r, c }) => {
    const dept = c.codePostal.slice(0, 2);
    if (!deptMap[dept]) deptMap[dept] = { nb: 0, ca: 0, dist: distanceDepuisPiscine(c.codePostal) };
    deptMap[dept].nb += 1;
    deptMap[dept].ca += (r.totalGeneral || r.prix || 0);
  });
  const deptSorted = Object.entries(deptMap)
    .map(([dept, d]) => ({ dept, ...d }))
    .sort((a, b) => b.ca - a.ca);
  const caGeoTotal = resAvecGeo.reduce((s, x) => s + (x.r.totalGeneral || x.r.prix || 0), 0);

  // Distances : moyenne pondérée par réservation + répartition par tranches
  const distancesRes = resAvecGeo.map(x => distanceDepuisPiscine(x.c.codePostal)).filter(d => d != null);
  const distanceMoyenne = distancesRes.length ? Math.round(distancesRes.reduce((s, d) => s + d, 0) / distancesRes.length) : null;
  const TRANCHES = [
    { label: "Moins de 15 km", min: 0, max: 15 },
    { label: "15 à 30 km", min: 15, max: 30 },
    { label: "30 à 60 km", min: 30, max: 60 },
    { label: "Plus de 60 km", min: 60, max: Infinity },
  ];
  const repartitionDistance = TRANCHES.map(t => ({
    ...t,
    nb: distancesRes.filter(d => d >= t.min && d < t.max).length,
  }));
  const maxTranche = Math.max(1, ...repartitionDistance.map(t => t.nb));

  // Top clients fidèles : nb de réservations et CA par client (nom via compte)
  const clientsMap = {};
  reservations.forEach(r => {
    if (!r.email) return;
    if (!clientsMap[r.email]) {
      const c = comptes[r.email] || {};
      clientsMap[r.email] = { nom: `${r.prenom || c.prenom || ""} ${r.nom || c.nom || ""}`.trim() || r.email, ville: c.ville || "", nb: 0, ca: 0 };
    }
    clientsMap[r.email].nb += 1;
    clientsMap[r.email].ca += (r.totalGeneral || r.prix || 0);
  });
  const clientsFideles = Object.values(clientsMap)
    .filter(c => c.nb >= 2)
    .sort((a, b) => b.nb - a.nb || b.ca - a.ca)
    .slice(0, 8);
  const nbClientsUniques = Object.keys(clientsMap).length;
  const tauxFidelite = nbClientsUniques ? Math.round(Object.values(clientsMap).filter(c => c.nb >= 2).length / nbClientsUniques * 100) : 0;

  // ── Démographie ──
  const totalAdultes = reservations.reduce((s,r)=>s+(r.adultes||0),0);
  const totalEnfants12 = reservations.reduce((s,r)=>s+(r.enfants12||0),0);
  const totalMoins3 = reservations.reduce((s,r)=>s+(r.moins3||0),0);
  const totalPersonnes = totalAdultes + totalEnfants12 + totalMoins3;
  const pctA = totalPersonnes ? Math.round(totalAdultes/totalPersonnes*100) : 0;
  const pctE = totalPersonnes ? Math.round(totalEnfants12/totalPersonnes*100) : 0;
  const pctB = totalPersonnes ? Math.round(totalMoins3/totalPersonnes*100) : 0;

  // ── CA / KPIs globaux ──
  const caTotal = reservations.reduce((s,r)=>s+(r.totalGeneral||r.prix||0),0);
  const nbRes = reservations.length;
  const panierMoyen = nbRes ? +(caTotal/nbRes).toFixed(2) : 0;
  const noteMoyenneLocataire = (() => { const notes=reservations.filter(r=>r.note).map(r=>r.note); return notes.length ? (notes.reduce((s,n)=>s+n,0)/notes.length).toFixed(1) : null; })();

  // ── Taux d'acceptation / refus / annulation ──
  const nbEnAttente = reservations.filter(r=>r.statut==="en_attente").length;
  const nbAcceptees = reservations.filter(r=>r.statut==="acceptee").length;
  const nbRefusees = reservations.filter(r=>r.statut==="refusee").length;
  const nbAnnulees = reservations.filter(r=>r.statut==="annulee").length;
  const nbTraitees = nbAcceptees + nbRefusees + nbAnnulees; // hors en_attente, pour calculer un taux sur les décisions prises
  const pctAcceptees = nbTraitees ? Math.round(nbAcceptees/nbTraitees*100) : 0;
  const pctRefusees = nbTraitees ? Math.round(nbRefusees/nbTraitees*100) : 0;
  const pctAnnulees = nbTraitees ? Math.round(nbAnnulees/nbTraitees*100) : 0;
  const nbAnnuleesParLocataire = reservations.filter(r=>r.statut==="annulee" && r.annulationParLocataire).length;

  // ── Satisfaction prestation (avis du locataire) ──
  const avisPrestation = reservations.filter(r=>r.note).map(r=>r.note);
  const repartitionAvis = [5,4,3,2,1].map(n => ({ note:n, nb: avisPrestation.filter(a=>a===n).length }));
  const maxAvis = Math.max(1, ...repartitionAvis.map(r=>r.nb));

  // ── Évolution CA par mois ──
  const caParMois = {};
  reservations.forEach(r => {
    if (!r.date) return;
    const mois = r.date.slice(0,7); // "YYYY-MM"
    caParMois[mois] = (caParMois[mois]||0) + (r.totalGeneral||r.prix||0);
  });
  const moisSorted = Object.keys(caParMois).sort();
  const maxCaMois = Math.max(1, ...Object.values(caParMois));
  const NOMS_MOIS_COURT = ["Jan","Fév","Mar","Avr","Mai","Jun","Jul","Aoû","Sep","Oct","Nov","Déc"];
  function labelMois(m) { const [y,mo] = m.split("-"); return `${NOMS_MOIS_COURT[+mo-1]} ${y.slice(2)}`; }

  // ── Utilisation des extras ──
  const extrasUtilisation = extras.map(e => {
    const resasAvecExtra = reservations.filter(r => r.extrasChoisis?.[e.id] > 0);
    const revenuExtra = resasAvecExtra.reduce((sum, r) => {
      const qte = r.extrasChoisis[e.id];
      const nb = e.type === "personne" ? qte : 1;
      return sum + e.tarif * nb;
    }, 0);
    return { ...e, nbUtilisations: resasAvecExtra.length, revenu: revenuExtra };
  }).sort((a,b)=>b.nbUtilisations-a.nbUtilisations);
  const totalUtilisationsExtras = extrasUtilisation.reduce((s,e)=>s+e.nbUtilisations,0);

  // ── Répartition mode de paiement ──
  const nbCB = reservations.filter(r=>r.modePaiement==="cb").length;
  const nbEspeces = reservations.filter(r=>r.modePaiement==="especes").length;
  const totalPaiements = nbCB + nbEspeces;
  const pctCB = totalPaiements ? Math.round(nbCB/totalPaiements*100) : 0;
  const pctEspeces = totalPaiements ? Math.round(nbEspeces/totalPaiements*100) : 0;
  const caEspecesEnAttente = reservations.filter(r=>r.modePaiement==="especes").reduce((s,r)=>s+(r.resteARegler||0),0);

  return (
    <div>
      {/* KPIs globaux */}
      <div style={card}>
        <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:18, color:"#0d1a24", marginBottom:14, fontWeight:400 }}>📊 Tableau de bord</div>
        <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:10, marginBottom:4 }}>
          {[["📅","Réservations",nbRes],["💶","CA total",formatEur(caTotal)],["🛒","Panier moyen",formatEur(panierMoyen)],["⭐","Satisfaction",noteMoyenneLocataire?`${noteMoyenneLocataire}/5`:"—"]].map(([emoji,label,val])=>(
            <div key={label} style={{ background:"#f4f8fb", borderRadius:3, padding:"12px 10px", border:"1px solid #d5dde3", textAlign:"center" }}>
              <div style={{ fontSize:22 }}>{emoji}</div>
              <div style={{ fontWeight:700, fontSize:16, color:"#1f5f93", marginTop:2 }}>{val}</div>
              <div style={{ fontSize:10, color:"#4c5b66", marginTop:1 }}>{label}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Taux d'acceptation / refus / annulation */}
      <div style={card}>
        <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:17, color:"#0d1a24", marginBottom:12, fontWeight:400 }}>📋 Demandes de réservation</div>
        {nbEnAttente > 0 && (
          <div style={{ background:"#fbf5ea", borderRadius:3, padding:"8px 12px", fontSize:12, color:"#77500f", fontWeight:600, marginBottom:12 }}>
            ⏳ {nbEnAttente} demande{nbEnAttente>1?"s":""} actuellement en attente
          </div>
        )}
        {nbTraitees === 0 ? (
          <div style={{ color:"#4c5b66", fontSize:13, textAlign:"center", padding:"12px 0" }}>Aucune demande traitée pour l'instant.</div>
        ) : (
          <>
            <div style={{ display:"flex", height:28, borderRadius:3, overflow:"hidden", marginBottom:12 }}>
              {pctAcceptees>0 && <div style={{ width:`${pctAcceptees}%`, background:"#2f7fb8", display:"flex", alignItems:"center", justifyContent:"center", color:"#fff", fontSize:11, fontWeight:700 }}>{pctAcceptees}%</div>}
              {pctRefusees>0 && <div style={{ width:`${pctRefusees}%`, background:"#e2b55c", display:"flex", alignItems:"center", justifyContent:"center", color:"#fff", fontSize:11, fontWeight:700 }}>{pctRefusees}%</div>}
              {pctAnnulees>0 && <div style={{ width:`${pctAnnulees}%`, background:"#b5382c", display:"flex", alignItems:"center", justifyContent:"center", color:"#fff", fontSize:11, fontWeight:700 }}>{pctAnnulees}%</div>}
            </div>
            <div style={{ display:"flex", gap:12, flexWrap:"wrap", marginBottom:8 }}>
              {[["#2f7fb8","Acceptées",nbAcceptees],["#e2b55c","Refusées",nbRefusees],["#b5382c","Annulées",nbAnnulees]].map(([bg,label,nb])=>(
                <div key={label} style={{ display:"flex", alignItems:"center", gap:6 }}>
                  <div style={{ width:12, height:12, borderRadius:3, background:bg }}/>
                  <span style={{ fontSize:12, color:"#0d1a24" }}>{label} : <strong>{nb}</strong></span>
                </div>
              ))}
            </div>
            {nbAnnulees > 0 && (
              <div style={{ fontSize:11, color:"#4c5b66", marginBottom:10 }}>
                Dont {nbAnnuleesParLocataire} annulation{nbAnnuleesParLocataire>1?"s":""} demandée{nbAnnuleesParLocataire>1?"s":""} par le locataire
              </div>
            )}

            {/* Motifs détaillés des refus */}
            {reservations.filter(r=>r.statut==="refusee" && r.motifRefus).length > 0 && (
              <div style={{ marginTop:12 }}>
                <div style={{ fontSize:12, fontWeight:700, color:"#77500f", marginBottom:8 }}>Motifs de refus</div>
                {reservations.filter(r=>r.statut==="refusee" && r.motifRefus).map(r => (
                  <div key={r.ref} style={{ background:"#fbf5ea", borderRadius:3, padding:"8px 12px", marginBottom:6, fontSize:12 }}>
                    <div style={{ fontWeight:600, color:"#77500f" }}>{r.ref} · {r.date}</div>
                    <div style={{ color:"#0d1a24", marginTop:2 }}>"{r.motifRefus}"</div>
                  </div>
                ))}
              </div>
            )}

            {/* Motifs détaillés des annulations */}
            {reservations.filter(r=>r.statut==="annulee" && r.motifAnnulation).length > 0 && (
              <div style={{ marginTop:12 }}>
                <div style={{ fontSize:12, fontWeight:700, color:"#a8322a", marginBottom:8 }}>Motifs d'annulation</div>
                {reservations.filter(r=>r.statut==="annulee" && r.motifAnnulation).map(r => (
                  <div key={r.ref} style={{ background:"#faeeec", borderRadius:3, padding:"8px 12px", marginBottom:6, fontSize:12 }}>
                    <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center" }}>
                      <span style={{ fontWeight:600, color:"#a8322a" }}>{r.ref} · {r.date}</span>
                      {r.annulationParLocataire && (
                        <span style={{ fontSize:10, background:"#b5382c", color:"#fff", borderRadius:3, padding:"2px 7px", fontWeight:600 }}>demandé par le locataire</span>
                      )}
                    </div>
                    <div style={{ color:"#0d1a24", marginTop:2 }}>"{r.motifAnnulation}"</div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {/* Satisfaction locataire détaillée */}
      <div style={card}>
        <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:17, color:"#0d1a24", marginBottom:12, fontWeight:400 }}>⭐ Satisfaction des locataires</div>
        {avisPrestation.length === 0 ? (
          <div style={{ color:"#4c5b66", fontSize:13, textAlign:"center", padding:"12px 0" }}>Aucun avis laissé pour l'instant.</div>
        ) : (
          <>
            <div style={{ textAlign:"center", marginBottom:14 }}>
              <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:32, fontWeight:400, color:"#0d1a24" }}>{noteMoyenneLocataire}<span style={{fontSize:16,color:"#6b7780"}}>/5</span></div>
              <div style={{ fontSize:12, color:"#4c5b66" }}>{avisPrestation.length} avis sur la prestation</div>
            </div>
            {repartitionAvis.map(({note,nb}) => (
              <div key={note} style={{ display:"flex", alignItems:"center", gap:8, marginBottom:6 }}>
                <span style={{ fontSize:12, color:"#4c5b66", width:30 }}>{note} ⭐</span>
                <div style={{ flex:1, height:10, background:"#f0f0f0", borderRadius:3, overflow:"hidden" }}>
                  <div style={{ height:"100%", width:`${(nb/maxAvis)*100}%`, background:"linear-gradient(90deg,#e2b55c,#ffe0a3)", borderRadius:3 }}/>
                </div>
                <span style={{ fontSize:12, color:"#0d1a24", fontWeight:600, width:20, textAlign:"right" }}>{nb}</span>
              </div>
            ))}
          </>
        )}
      </div>

      {/* Évolution CA par mois */}
      <div style={card}>
        <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:17, color:"#0d1a24", marginBottom:12, fontWeight:400 }}>📈 Évolution du chiffre d'affaires</div>
        {moisSorted.length === 0 ? (
          <div style={{ color:"#4c5b66", fontSize:13, textAlign:"center", padding:"12px 0" }}>Aucune donnée disponible.</div>
        ) : (
          <div style={{ display:"flex", alignItems:"flex-end", gap:8, height:140, overflowX:"auto", paddingBottom:4 }}>
            {moisSorted.map(m => (
              <div key={m} style={{ display:"flex", flexDirection:"column", alignItems:"center", flexShrink:0, minWidth:44 }}>
                <div style={{ fontSize:10, color:"#1f5f93", fontWeight:700, marginBottom:3 }}>{formatEur(caParMois[m])}</div>
                <div style={{ width:32, height:Math.max(4,(caParMois[m]/maxCaMois)*90), background:"#2270ab", borderRadius:"6px 6px 0 0" }}/>
                <div style={{ fontSize:11, color:"#4c5b66", marginTop:5 }}>{labelMois(m)}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Utilisation des extras */}
      <div style={card}>
        <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:17, color:"#0d1a24", marginBottom:12, fontWeight:400 }}>🎁 Utilisation des extras</div>
        {totalUtilisationsExtras === 0 ? (
          <div style={{ color:"#4c5b66", fontSize:13, textAlign:"center", padding:"12px 0" }}>Aucun extra utilisé pour l'instant.</div>
        ) : (
          extrasUtilisation.filter(e=>e.nbUtilisations>0).map(e => (
            <div key={e.id} style={{ marginBottom:10 }}>
              <div style={{ display:"flex", justifyContent:"space-between", fontSize:12, marginBottom:3 }}>
                <span style={{ fontWeight:600, color:"#0d1a24" }}>{e.emoji} {e.nom}</span>
                <span style={{ color:"#1f5f93", fontWeight:700 }}>{e.nbUtilisations}× · {formatEur(e.revenu)}</span>
              </div>
              <div style={{ height:7, background:"#eef3f7", borderRadius:4, overflow:"hidden" }}>
                <div style={{ height:"100%", width:`${(e.nbUtilisations/totalUtilisationsExtras)*100}%`, background:"#2270ab", borderRadius:4 }}/>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Répartition mode de paiement */}
      <div style={card}>
        <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:17, color:"#0d1a24", marginBottom:12, fontWeight:400 }}>💳 Modes de paiement</div>
        {totalPaiements === 0 ? (
          <div style={{ color:"#4c5b66", fontSize:13, textAlign:"center", padding:"12px 0" }}>Aucune donnée disponible.</div>
        ) : (
          <>
            <div style={{ display:"flex", height:28, borderRadius:3, overflow:"hidden", marginBottom:12 }}>
              {pctCB>0 && <div style={{ width:`${pctCB}%`, background:"#2270ab", display:"flex", alignItems:"center", justifyContent:"center", color:"#fff", fontSize:11, fontWeight:700 }}>{pctCB}%</div>}
              {pctEspeces>0 && <div style={{ width:`${pctEspeces}%`, background:"#2f7fb8", display:"flex", alignItems:"center", justifyContent:"center", color:"#fff", fontSize:11, fontWeight:700 }}>{pctEspeces}%</div>}
            </div>
            <div style={{ display:"flex", gap:16, marginBottom:10 }}>
              <div style={{ display:"flex", alignItems:"center", gap:6 }}>
                <div style={{ width:12, height:12, borderRadius:3, background:"#2270ab" }}/>
                <span style={{ fontSize:12, color:"#0d1a24" }}>💳 Carte : <strong>{nbCB}</strong></span>
              </div>
              <div style={{ display:"flex", alignItems:"center", gap:6 }}>
                <div style={{ width:12, height:12, borderRadius:3, background:"#2f7fb8" }}/>
                <span style={{ fontSize:12, color:"#0d1a24" }}>💵 Espèces : <strong>{nbEspeces}</strong></span>
              </div>
            </div>
            {caEspecesEnAttente > 0 && (
              <div style={{ background:"#fbf5ea", borderRadius:3, padding:"8px 12px", fontSize:12, color:"#77500f", fontWeight:600 }}>
                💰 {formatEur(caEspecesEnAttente)} restant à encaisser en espèces
              </div>
            )}
          </>
        )}
      </div>

      {/* Géographie — orientée ciblage communication */}
      <div style={card}>
        <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:17, color:"#0d1a24", marginBottom:4, fontWeight:400 }}>📍 D'où viennent mes clients</div>
        <div style={{ fontSize:12, color:"#4c5b66", marginBottom:14 }}>Pour savoir où concentrer votre communication (flyers, pubs locales, groupes Facebook…).</div>
        {totalGeo === 0 ? (
          <div style={{ color:"#4c5b66", fontSize:13, textAlign:"center", padding:"12px 0" }}>
            Aucune donnée pour l'instant. Dès que des locataires réserveront avec une adresse renseignée, vous verrez ici leur provenance, la distance parcourue et le chiffre d'affaires par zone.
          </div>
        ) : (
          <>
            {/* KPIs synthétiques réellement distincts */}
            <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:10, marginBottom:16 }}>
              {[
                ["📏", distanceMoyenne != null ? `${distanceMoyenne} km` : "—", "Distance moyenne"],
                ["🎯", villesSorted[0]?.ville.split(" ").slice(1).join(" ") || "—", "Ville n°1 (CA)"],
                ["🏙️", villesSorted.length, "Villes distinctes"],
                ["👥", totalGeo, "Clients localisés"],
              ].map(([emoji,val,label])=>(
                <div key={label} style={{ background:"#f4f8fb", borderRadius:3, padding:"10px", border:"1px solid #d5dde3", textAlign:"center" }}>
                  <div style={{ fontSize:18 }}>{emoji}</div>
                  <div style={{ fontWeight:700, fontSize:14, color:"#1f5f93" }}>{val}</div>
                  <div style={{ fontSize:10, color:"#4c5b66" }}>{label}</div>
                </div>
              ))}
            </div>

            {/* Répartition par distance : la zone de chalandise en un coup d'œil */}
            {distancesRes.length > 0 && (
              <div style={{ marginBottom:16 }}>
                <div style={{ fontSize:13, fontWeight:700, color:"#1f5f93", marginBottom:8 }}>Zone de chalandise (distance à vol d'oiseau)</div>
                {repartitionDistance.map(t=>{
                  const pct = Math.round(t.nb / distancesRes.length * 100);
                  return (
                    <div key={t.label} style={{ marginBottom:8 }}>
                      <div style={{ display:"flex", justifyContent:"space-between", fontSize:12, marginBottom:3 }}>
                        <span style={{ fontWeight:600, color:"#0d1a24" }}>{t.label}</span>
                        <span style={{ color:"#1f5f93", fontWeight:700 }}>{t.nb} résa · {pct}%</span>
                      </div>
                      <div style={{ height:7, background:"#eef3f7", borderRadius:4, overflow:"hidden" }}>
                        <div style={{ height:"100%", width:`${(t.nb/maxTranche)*100}%`, background:"#2f7fb8", borderRadius:4 }}/>
                      </div>
                    </div>
                  );
                })}
                <div style={{ fontSize:11, color:"#a0aeb8", marginTop:4, fontStyle:"italic" }}>Distance estimée à partir du code postal (au niveau du département).</div>
              </div>
            )}

            {/* Classement des villes AVEC chiffre d'affaires */}
            <div style={{ marginBottom:16 }}>
              <div style={{ fontSize:13, fontWeight:700, color:"#1f5f93", marginBottom:8 }}>Villes par chiffre d'affaires</div>
              {villesSorted.map(v=>{
                const pctCa = caGeoTotal ? Math.round(v.ca / caGeoTotal * 100) : 0;
                return (
                  <div key={v.ville} style={{ marginBottom:10, background:"#fafdff", borderRadius:3, padding:"8px 10px", border:"1px solid #eef3f7" }}>
                    <div style={{ display:"flex", justifyContent:"space-between", fontSize:12, marginBottom:4 }}>
                      <span style={{ fontWeight:700, color:"#0d1a24" }}>{v.ville}</span>
                      <span style={{ color:"#1f5f93", fontWeight:700 }}>{formatEur(v.ca)}</span>
                    </div>
                    <div style={{ height:7, background:"#eef3f7", borderRadius:4, overflow:"hidden", marginBottom:4 }}>
                      <div style={{ height:"100%", width:`${pctCa}%`, background:"#2270ab", borderRadius:4 }}/>
                    </div>
                    <div style={{ display:"flex", gap:10, fontSize:11, color:"#4c5b66" }}>
                      <span>{v.nbClients} client{v.nbClients>1?"s":""}</span>
                      <span>·</span>
                      <span>{v.nb} réservation{v.nb>1?"s":""}</span>
                      {v.dist != null && <><span>·</span><span>≈ {v.dist} km</span></>}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Départements avec CA */}
            {deptSorted.length>0 && (
              <div>
                <div style={{ fontSize:13, fontWeight:700, color:"#1f5f93", marginBottom:8 }}>Départements</div>
                <div style={{ display:"flex", flexWrap:"wrap", gap:6 }}>
                  {deptSorted.map(d=>(
                    <div key={d.dept} style={{ background:"#2270ab", color:"#fff", borderRadius:3, padding:"7px 12px", fontSize:13, fontWeight:700, textAlign:"center", lineHeight:1.35 }}>
                      {d.dept}<br/><span style={{fontSize:10,fontWeight:400}}>{formatEur(d.ca)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Clients fidèles */}
      <div style={card}>
        <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:17, color:"#0d1a24", marginBottom:4, fontWeight:400 }}>🔁 Clients fidèles</div>
        <div style={{ fontSize:12, color:"#4c5b66", marginBottom:14 }}>Ceux qui reviennent : vos meilleurs relais de bouche-à-oreille.</div>
        {clientsFideles.length === 0 ? (
          <div style={{ color:"#4c5b66", fontSize:13, textAlign:"center", padding:"12px 0" }}>
            Aucun client n'a encore réservé plus d'une fois. Cette section listera vos habitués dès qu'un client reviendra.
          </div>
        ) : (
          <>
            <div style={{ background:"#f4f8fb", borderRadius:3, padding:"10px", border:"1px solid #d5dde3", textAlign:"center", marginBottom:14 }}>
              <div style={{ fontWeight:700, fontSize:18, color:"#1f5f93" }}>{tauxFidelite}%</div>
              <div style={{ fontSize:11, color:"#4c5b66" }}>de vos clients ont réservé au moins 2 fois</div>
            </div>
            {clientsFideles.map((c,i)=>(
              <div key={i} style={{ display:"flex", alignItems:"center", gap:10, marginBottom:8, background:"#fafdff", borderRadius:3, padding:"8px 10px", border:"1px solid #eef3f7" }}>
                <div style={{ width:26, height:26, borderRadius:"50%", background:"#2270ab", color:"#fff", display:"flex", alignItems:"center", justifyContent:"center", fontWeight:700, fontSize:12, flexShrink:0 }}>{i+1}</div>
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ fontWeight:700, fontSize:13, color:"#0d1a24", whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis" }}>{c.nom}</div>
                  {c.ville && <div style={{ fontSize:11, color:"#4c5b66" }}>{c.ville}</div>}
                </div>
                <div style={{ textAlign:"right", flexShrink:0 }}>
                  <div style={{ fontWeight:700, fontSize:13, color:"#1f5f93" }}>{c.nb} résas</div>
                  <div style={{ fontSize:11, color:"#4c5b66" }}>{formatEur(c.ca)}</div>
                </div>
              </div>
            ))}
          </>
        )}
      </div>

      {/* Démographie */}
      <div style={card}>
        <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:17, color:"#0d1a24", marginBottom:12, fontWeight:400 }}>👥 Répartition des participants</div>
        {totalPersonnes === 0 ? (
          <div style={{ color:"#4c5b66", fontSize:13, textAlign:"center", padding:"12px 0" }}>Aucune donnée disponible.</div>
        ) : (
          <>
            <div style={{ display:"flex", height:28, borderRadius:3, overflow:"hidden", marginBottom:12 }}>
              {pctA>0 && <div style={{ width:`${pctA}%`, background:"#2270ab", display:"flex", alignItems:"center", justifyContent:"center", color:"#fff", fontSize:11, fontWeight:700 }}>{pctA}%</div>}
              {pctE>0 && <div style={{ width:`${pctE}%`, background:"#2f7fb8", display:"flex", alignItems:"center", justifyContent:"center", color:"#fff", fontSize:11, fontWeight:700 }}>{pctE}%</div>}
              {pctB>0 && <div style={{ width:`${pctB}%`, background:"#ffe0a3", display:"flex", alignItems:"center", justifyContent:"center", color:"#77500f", fontSize:11, fontWeight:700 }}>{pctB}%</div>}
            </div>
            <div style={{ display:"flex", gap:12, flexWrap:"wrap", marginBottom:12 }}>
              {[["#1f5f93","Adultes (12+)",totalAdultes,pctA],["#2f7fb8","Enfants (3-11)",totalEnfants12,pctE],["#ffe0a3","Moins de 3 ans",totalMoins3,pctB]].map(([bg,label,nb,pct])=>(
                <div key={label} style={{ display:"flex", alignItems:"center", gap:6 }}>
                  <div style={{ width:12, height:12, borderRadius:3, background:bg }}/>
                  <div>
                    <div style={{ fontSize:12, fontWeight:700, color:"#0d1a24" }}>{label}</div>
                    <div style={{ fontSize:11, color:"#4c5b66" }}>{nb} pers. · {pct}%</div>
                  </div>
                </div>
              ))}
            </div>
            <div style={{ background:"#f4f8fb", borderRadius:3, padding:"9px 12px", fontSize:13, color:"#1f5f93", fontWeight:600, textAlign:"center" }}>
              Total : {totalPersonnes} participant{totalPersonnes>1?"s":""} sur {nbRes} réservation{nbRes>1?"s":""}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ─── Bouton flottant WhatsApp ───────────────────────────────────────────────
// Contact direct pour les clients, en alternative à l'email. Le numéro et le
// message pré-rempli sont ceux de la propriétaire (AB Kaizen / My Piscine Privée).
const WHATSAPP_NUMERO = "33679419114"; // 06 79 41 91 14, format international sans le 0 initial
const WHATSAPP_MESSAGE = "Bonjour, j'ai une question concernant My Piscine Privée 🏊";

function BoutonWhatsApp() {
  const [visible, setVisible] = useState(true);
  const [pos, setPos] = useState(null); // { x, y } en pixels depuis le coin haut-gauche ; null = position par défaut (bas-droite)
  const glisse = useRef({ actif: false, decalX: 0, decalY: 0, depart: { x: 0, y: 0 }, bouge: false });

  function demarrerGlisse(e) {
    const point = e.touches ? e.touches[0] : e;
    const rect = e.currentTarget.getBoundingClientRect();
    glisse.current = {
      actif: true, decalX: point.clientX - rect.left, decalY: point.clientY - rect.top,
      depart: { x: point.clientX, y: point.clientY }, bouge: false,
    };
    window.addEventListener("mousemove", surGlisse);
    window.addEventListener("mouseup", finGlisse);
    window.addEventListener("touchmove", surGlisse, { passive: false });
    window.addEventListener("touchend", finGlisse);
  }
  function surGlisse(e) {
    if (!glisse.current.actif) return;
    if (e.cancelable) e.preventDefault();
    const point = e.touches ? e.touches[0] : e;
    // Glissement réel seulement au-delà d'un petit seuil (évite les faux positifs sur un simple clic)
    const distance = Math.hypot(point.clientX - glisse.current.depart.x, point.clientY - glisse.current.depart.y);
    if (distance > 5) glisse.current.bouge = true;
    const largeur = 56;
    const x = Math.min(Math.max(point.clientX - glisse.current.decalX, 4), window.innerWidth - largeur - 4);
    const y = Math.min(Math.max(point.clientY - glisse.current.decalY, 4), window.innerHeight - largeur - 4);
    setPos({ x, y });
  }
  function finGlisse(e) {
    // Filet de sécurité : recalcule aussi la distance au relâchement, au cas où
    // aucun mousemove n'aurait eu le temps de se déclencher pendant un geste rapide
    const point = e.changedTouches ? e.changedTouches[0] : e;
    if (typeof point?.clientX === "number") {
      const distance = Math.hypot(point.clientX - glisse.current.depart.x, point.clientY - glisse.current.depart.y);
      if (distance > 5) glisse.current.bouge = true;
    }
    glisse.current.actif = false;
    window.removeEventListener("mousemove", surGlisse);
    window.removeEventListener("mouseup", finGlisse);
    window.removeEventListener("touchmove", surGlisse);
    window.removeEventListener("touchend", finGlisse);
  }

  if (!visible) return null;
  const lien = `https://wa.me/${WHATSAPP_NUMERO}?text=${encodeURIComponent(WHATSAPP_MESSAGE)}`;
  const styleParPosition = pos
    ? { left: pos.x, top: pos.y }
    : { bottom: 20, right: 20 };

  return (
    <div style={{ position: "fixed", zIndex: 999, ...styleParPosition }}>
      <a href={lien} target="_blank" rel="noopener noreferrer" aria-label="Contacter sur WhatsApp"
        onMouseDown={demarrerGlisse} onTouchStart={demarrerGlisse}
        onClick={e => { if (glisse.current.bouge) e.preventDefault(); }}
        style={{
          width: 56, height: 56, borderRadius: "50%", cursor: "grab",
          background: "#25D366", display: "flex", alignItems: "center", justifyContent: "center",
          boxShadow: "0 4px 14px rgba(0,0,0,.25)", textDecoration: "none",
          transition: "transform .15s", userSelect: "none", touchAction: "none",
        }}>
        <svg viewBox="0 0 32 32" width="30" height="30" fill="#fff" aria-hidden="true">
          <path d="M16.004 3C9.06 3 3.4 8.65 3.4 15.6c0 2.42.66 4.68 1.8 6.63L3 29l7-1.83a12.5 12.5 0 0 0 6 1.53h.005c6.943 0 12.6-5.65 12.6-12.6C28.605 8.65 22.947 3 16.004 3zm0 22.9h-.004a10.4 10.4 0 0 1-5.3-1.45l-.38-.226-3.93 1.03 1.05-3.83-.25-.394a10.28 10.28 0 0 1-1.58-5.43c0-5.72 4.66-10.38 10.4-10.38 2.78 0 5.39 1.08 7.35 3.05a10.32 10.32 0 0 1 3.04 7.35c0 5.72-4.66 10.38-10.4 10.38zm5.7-7.78c-.31-.156-1.84-.91-2.13-1.014-.286-.104-.494-.156-.702.156-.208.31-.806 1.013-.988 1.222-.182.208-.364.234-.676.078-.31-.156-1.312-.484-2.5-1.55-.924-.826-1.548-1.846-1.73-2.156-.182-.31-.02-.478.137-.632.14-.14.31-.364.468-.546.156-.182.208-.312.312-.52.104-.208.052-.39-.026-.546-.078-.156-.702-1.694-.964-2.318-.254-.61-.512-.526-.702-.536l-.598-.01c-.208 0-.546.078-.832.39-.286.31-1.09 1.066-1.09 2.6s1.116 3.016 1.272 3.226c.156.208 2.196 3.354 5.322 4.702.744.322 1.324.514 1.776.658.746.238 1.424.204 1.96.124.598-.09 1.84-.752 2.1-1.478.26-.728.26-1.352.182-1.478-.078-.128-.286-.208-.598-.364z"/>
        </svg>
      </a>
      <button onClick={() => setVisible(false)} aria-label="Masquer le bouton WhatsApp"
        style={{
          position: "absolute", top: -6, right: -6, width: 22, height: 22, borderRadius: "50%",
          background: "#fff", border: "1px solid #ddd", color: "#5c6a75", fontSize: 13, fontWeight: 700,
          cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center",
          padding: 0, boxShadow: "0 1px 4px rgba(0,0,0,.2)", lineHeight: 1,
        }}>
        ✕
      </button>
    </div>
  );
}

// ─── APP ──────────────────────────────────────────────────────────────────────
export default function App() {
  const [mode, setMode] = useState("accueil"); // accueil | locataire | proprio | auth | compte
  // Persiste la page affichée pour la retrouver après un F5 (uniquement les
  // pages "sûres" à restaurer sans données transitoires — pas le tunnel de
  // réservation ni l'état des lieux, qui repartent proprement de l'accueil).
  // On ignore le tout premier rendu (mode="accueil" par défaut, avant même
  // que la vérification de session ait pu lire et restaurer la valeur
  // sauvegardée) pour ne pas l'effacer prématurément.
  const premierRenduMode = useRef(true);
  useEffect(() => {
    if (premierRenduMode.current) { premierRenduMode.current = false; return; }
    if (mode === "compte" || mode === "proprio") sessionStorage.setItem('sp_mode', mode);
    else sessionStorage.removeItem('sp_mode');
  }, [mode]);
  const [modeOrigineAvantLegal, setModeOrigineAvantLegal] = useState("accueil"); // pour revenir après consultation des pages légales
  const [confirmationSuppression, setConfirmationSuppression] = useState(false);
  const [factureOuverte, setFactureOuverte] = useState(null);
  // Annulation par le locataire
  const [annulLocRef, setAnnulLocRef] = useState(null);
  const [annulLocMotif, setAnnulLocMotif] = useState("");
  const [annulLocErreur, setAnnulLocErreur] = useState("");
  const [annulLocEnCours, setAnnulLocEnCours] = useState(false);
  const [annulLocConfirm, setAnnulLocConfirm] = useState(false);
  // Remboursement commercial proprio (après location)
  const [rembRef, setRembRef] = useState(null);
  const [rembMontant, setRembMontant] = useState("");
  // Affichage mot de passe (œil)
  const [showMdp, setShowMdp] = useState({ mdp: false, mdp2: false, login: false, loginInline: false, reset1: false, reset2: false, admin: false, proprio: false });
  const [chargementInitial, setChargementInitial] = useState(true);
  const [erreurChargement, setErreurChargement] = useState(false);
  const [photoPleinEcran, setPhotoPleinEcran] = useState(null); // index de la photo affichée en grand, null = fermé
  const [step, setStep] = useState(1);

  // Remonter en haut de la page à chaque changement de mode ou d'étape
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [mode, step]);


  // ── Admin (technique) & Propriétaire (métier) ──
  const [adminConnecte, setAdminConnecte] = useState(false);
  const [proprioConnecte, setProprioConnecte] = useState(false);

  // ── Accès secret propriétaire / admin par l'URL ──
  // Ouvre l'écran de connexion gestion quand l'URL contient le hash secret
  // (au chargement de la page OU si le hash est tapé en cours de navigation).
  // Si la session est déjà connectée, on va directement au tableau de bord.
  // Fonctionne aussi pendant le mode maintenance (les modes loginProprio et
  // loginAdmin ne sont pas bloqués par l'écran de maintenance).
  useEffect(() => {
    const gererHashSecret = () => {
      const h = window.location.hash;
      if (h !== HASH_ACCES_PROPRIO && h !== HASH_ACCES_ADMIN) return;
      if (adminConnecte || (proprioConnecte && h === HASH_ACCES_PROPRIO)) {
        setMode("proprio");
        // Une fois entré, on retire le hash : sinon « Accueil », la déconnexion
        // et l'actualisation ramèneraient toujours à l'espace de gestion.
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
      } else setMode(h === HASH_ACCES_ADMIN ? "loginAdmin" : "loginProprio");
    };
    gererHashSecret();
    window.addEventListener("hashchange", gererHashSecret);
    return () => window.removeEventListener("hashchange", gererHashSecret);
  }, [proprioConnecte, adminConnecte]);

  const [modeMainenance, setModeMaintenance] = useState(false);
  const [messageMainenance, setMessageMaintenance] = useState("🔧 L'application est momentanément en maintenance. Nous revenons très bientôt !");
  const [authAdmin, setAuthAdmin] = useState({ email:"", password:"" });
  const [erreurAdmin, setErreurAdmin] = useState("");
  const [authProprio, setAuthProprio] = useState({ email:"", password:"" });
  const [erreurProprio, setErreurProprio] = useState("");

  // ── Blocage après tentatives échouées ──
  const [tentativesAdmin, setTentativesAdmin] = useState(0);
  const [tentativesProprio, setTentativesProprio] = useState(0);
  const [tentativesLocataire, setTentativesLocataire] = useState(0);
  const [bloqueJusquA, setBloqueJusquA] = useState({ admin: null, proprio: null, locataire: null });

  // ── Réinitialisation mot de passe ──
  const [resetMode, setResetMode] = useState(null); // null | "admin" | "proprio" | "locataire"
  const [resetEmail, setResetEmail] = useState("");
  const [resetOtpSaisi, setResetOtpSaisi] = useState("");
  const [resetDemande, setResetDemande] = useState(""); // demande signée par le serveur (locataire)
  const [resetNouveauMdp, setResetNouveauMdp] = useState("");
  const [resetNouveauMdp2, setResetNouveauMdp2] = useState("");
  const [voirResetMdp, setVoirResetMdp] = useState(false); // afficher/masquer le mot de passe en clair
  const [resetErreur, setResetErreur] = useState("");
  const [resetEtape, setResetEtape] = useState(1); // 1=email, 2=code, 3=nouveau mdp, 4=succès
  // Mots de passe modifiables en runtime (initialisés depuis les constantes)
  // mdpAdmin/mdpProprio supprimés : les mots de passe vivent désormais uniquement
  // côté serveur (variables d'environnement Vercel), jamais en state React.

  // ── Annonce ──
  const [annonce, setAnnonce] = useState(ANNONCE_DEFAUT);

  // ── Base de données simulée ──
  // Disponibilités initialisées : 7h→00h00 par défaut pour les 90 prochains jours
  const dispoDerniereSauvegarde = useRef(null); // dernier état confirmé enregistré en base
  const [dispoStatut, setDispoStatut] = useState(null); // null / "encours" / "ok" / "erreur"
  const [disponibilites, setDisponibilites] = useState(() => {
    const defs = {};
    const d = new Date();
    for (let i = 0; i < 90; i++) {
      const iso = new Date(d.getTime() + i*86400000).toISOString().split("T")[0];
      defs[iso] = [{ debut:7, fin:24 }];
    }
    return defs;
  });
  const [reservations, setReservations] = useState([]);
  const [inventaire, setInventaire] = useState({});
  const [elementsEdl, setElementsEdl] = useState(MOBILIER);
  const [nouvelElementEdl, setNouvelElementEdl] = useState("");
  const [comptes, setComptes] = useState({}); // { email: { prenom, nom, telephone, motdepasse, reservations:[] } }
  const [notesLocataires, setNotesLocataires] = useState({});
  // Réinitialisation des données de test (admin)
  const [confirmSuppression, setConfirmSuppression] = useState("");
  const [suppressionEnCours, setSuppressionEnCours] = useState(false);
  const [suppressionResultat, setSuppressionResultat] = useState(null); // "ok" | "erreur" | null
  // Bannière de retour après paiement Stripe (lien envoyé à l'acceptation)
  const [retourPaiement, setRetourPaiement] = useState(null); // { type: "paiement", ref }
  const [verifEmailResultat, setVerifEmailResultat] = useState(null); // "ok" | "expire" | "erreur" | null
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("paiement") === "succes") {
      setRetourPaiement({ type: "paiement", ref: params.get("ref") || "" });
      // Reconnexion automatique : le paiement vient souvent d'un lien reçu par
      // email, dans un navigateur où la session peut être absente ou expirée.
      // Sans ce jeton, le locataire se retrouve déconnecté juste après avoir
      // payé et doit ressaisir son mot de passe pour voir sa réservation.
      const jetonRetour = params.get("jeton");
      if (jetonRetour) {
        fetch('/api/auth', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
          body: JSON.stringify({ action: 'connexion-retour-paiement', jeton: jetonRetour }),
        }).then(async rep => {
          if (rep.ok) {
            const d = await rep.json();
            setComptes(prev => ({ ...prev, [d.email]: d.compte }));
            setCompteConnecte(d.email);
            setForm(f => ({ ...f, prenom: d.compte.prenom || "", nom: d.compte.nom || "", email: d.email, telephone: d.compte.telephone || "" }));
            sessionStorage.setItem('sp_mode', 'compte');
          }
        }).catch(e => console.error('Reconnexion automatique après paiement échouée:', e));
      }
      window.history.replaceState({}, "", window.location.pathname);
    }
    // Retour depuis le lien de vérification d'email cliqué dans la boîte du client
    const jetonVerif = params.get("verifier");
    if (jetonVerif) {
      window.history.replaceState({}, "", window.location.pathname);
      fetch('/api/auth', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
        body: JSON.stringify({ action: 'verifier-email', token: jetonVerif }),
      }).then(async rep => {
        if (rep.ok) {
          const d = await rep.json().catch(() => ({}));
          setVerifEmailResultat("ok");
          // Si le compte vérifié est celui connecté, on rafraîchit son statut localement
          if (d.email) setComptes(prev => prev[d.email] ? { ...prev, [d.email]: { ...prev[d.email], emailVerifie: true } } : prev);
        } else if (rep.status === 410) {
          setVerifEmailResultat("expire");
        } else {
          setVerifEmailResultat("erreur");
        }
      }).catch(() => setVerifEmailResultat("erreur"));
    }
  }, []);
  // Extras configurables
  const [extras, setExtras] = useState(() => extrasProposes(null));
  const [banqueImages, setBanqueImages] = useState([]);
  const [nouvelleImageBanque, setNouvelleImageBanque] = useState(null); // { url, nom } en attente de confirmation
  const [choixImageExtraId, setChoixImageExtraId] = useState(null); // id de l'extra en cours de sélection d'image (mode ajout ou édition)
  const [choixEmojiExtraId, setChoixEmojiExtraId] = useState(null); // id de l'extra en cours de sélection d'emoji

  // ── Chargement initial depuis Supabase ──
  useEffect(() => {
    let annule = false;
    async function chargerTout() {
      try {
        const [
          annonceData, dispoData, donnees,
          inventaireData, elementsData, extrasData, configData, banqueImagesData
        ] = await Promise.all([
          chargerAnnonce(), chargerDisponibilites(), chargerDonnees(),
          chargerInventaire(), chargerElementsEdl(), chargerExtras(),
          chargerConfig(), chargerBanqueImages(),
        ]);
        if (annule) return;

        // Une lecture ratée ne doit JAMAIS être remplacée par les valeurs d'origine :
        // elles écraseraient l'annonce et rouvriraient un site fermé.
        if (!annonceData || !dispoData || !inventaireData || !elementsData || !extrasData || !configData) throw new Error("lecture incomplète");

        setBanqueImages(banqueImagesData || []);
        setAnnonce(annonceData);
        setDisponibilites(dispoData);

        appliquerDonnees(donnees);
        setInventaire(inventaireData);

        setElementsEdl(elementsData);

        // Affichage complété par les extras d'origine manquants (aucune écriture en
        // base ici : ce chargement tourne pour n'importe quel visiteur).
        setExtras(extrasProposes(extrasData));

        setModeMaintenance(configData.mode_maintenance || false);
        setMessageMaintenance(configData.message_maintenance || messageMainenance);
      } catch (e) {
        console.error("Erreur de chargement Supabase:", e);
        if (!annule) setErreurChargement(true);
      } finally {
        if (!annule) setChargementInitial(false);
      }
      // Restaure la connexion admin/proprio/locataire si une session valide existe déjà
      // (cookie httpOnly posé lors d'une connexion précédente, encore valable)
      try {
        const repSession = await fetch('/api/auth', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
          body: JSON.stringify({ action: 'verifier-session' }),
        });
        if (repSession.ok && !annule) {
          const s = await repSession.json();
          // L'espace de gestion se rouvre après une actualisation (F5), mais pas
          // quand on tape l'adresse du site : on arrive alors sur le site général.
          const adresseTapee = performance.getEntriesByType('navigation')[0]?.type === 'navigate';
          const modeSauve = sessionStorage.getItem('sp_mode');
          const ongletSauve = sessionStorage.getItem('sp_onglet_proprio');
          if (s.role === 'admin') {
            setAdminConnecte(true);
            if (modeSauve === 'proprio' && !adresseTapee) { setMode('proprio'); if (ongletSauve) setOngletPropri(ongletSauve); }
          } else if (s.role === 'proprio') {
            setProprioConnecte(true);
            if (modeSauve === 'proprio' && !adresseTapee) { setMode('proprio'); if (ongletSauve) setOngletPropri(ongletSauve); }
          } else if (s.role === 'locataire' && s.email) {
            setComptes(prev => ({ ...prev, [s.email]: s.compte }));
            setCompteConnecte(s.email);
            setForm(f => ({ ...f, prenom: s.compte.prenom || "", nom: s.compte.nom || "", email: s.email, telephone: s.compte.telephone || "" }));
            if (modeSauve === 'compte') setMode('compte');
          }
        }
      } catch (e) { console.error('Erreur vérification session:', e); }
    }
    chargerTout();
    return () => { annule = true; };
  }, []);

  // ── Temps réel : se mettre à jour automatiquement quand un autre appareil modifie les données ──
  useEffect(() => {
    const stopAnnonce = ecouterAnnonce(() => {
      chargerAnnonce().then(d => { if (d) setAnnonce(d); });
    });
    return () => stopAnnonce();
  }, []);

  // Navigation au clavier dans la visionneuse : flèches pour changer de photo,
  // Échap pour fermer. Indispensable pour l'accessibilité et confortable sur ordinateur.
  useEffect(() => {
    if (photoPleinEcran === null) return;
    function auClavier(e) {
      if (e.key === "Escape") {
        setPhotoPleinEcran(null);
        return;
      }
      const total = annonce.photos.length;
      if (!total) return;
      if (e.key === "ArrowRight") setPhotoPleinEcran(i => (i + 1) % total);
      if (e.key === "ArrowLeft") setPhotoPleinEcran(i => (i - 1 + total) % total);
    }
    window.addEventListener("keydown", auClavier);
    return () => window.removeEventListener("keydown", auClavier);
  }, [photoPleinEcran, annonce.photos.length]);

  // ── Sauvegarde automatique vers Supabase à chaque changement (après le chargement initial) ──
  // On compare avec le dernier état confirmé enregistré pour n'écrire que les
  // dates réellement modifiées : c'est immédiat, et si l'écriture échoue on le
  // signale au lieu de laisser croire que c'est enregistré.
  useEffect(() => {
    if (chargementInitial) return;
    if (dispoDerniereSauvegarde.current === null) { dispoDerniereSauvegarde.current = disponibilites; return; }
    const precedent = dispoDerniereSauvegarde.current;
    if (precedent === disponibilites) return;
    if (!proprioConnecte && !adminConnecte) { dispoDerniereSauvegarde.current = disponibilites; return; }

    const memePlages = (a, b) => JSON.stringify(a || []) === JSON.stringify(b || []);
    const datesModifiees = Object.keys(disponibilites).filter(d => !memePlages(disponibilites[d], precedent[d]));
    const datesSupprimees = Object.keys(precedent).filter(d => !(d in disponibilites));
    if (!datesModifiees.length && !datesSupprimees.length) { dispoDerniereSauvegarde.current = disponibilites; return; }

    setDispoStatut("encours");
    sauvegarderDisponibilitesPartiel(datesModifiees.map(d => [d, disponibilites[d]]), datesSupprimees)
      .then(({ ok, error }) => {
        if (ok) {
          // Référence mise à jour uniquement en cas de succès : un échec sera réessayé
          dispoDerniereSauvegarde.current = disponibilites;
          setDispoStatut("ok");
        } else {
          setDispoStatut("erreur");
          alert(`⚠️ Tes créneaux n'ont PAS été enregistrés : ${error || "cause inconnue"}.\n\nReconnecte-toi (Se déconnecter puis reconnexion) et refais la modification.`);
        }
      });
  }, [disponibilites, chargementInitial, proprioConnecte, adminConnecte]);

  // Rien n'est écrit au chargement de la page ni par un visiteur : seulement ce
  // que la propriétaire ou l'administrateur vient de modifier.
  const dejaEnregistre = useRef(null);
  useEffect(() => {
    if (chargementInitial || erreurChargement) return;
    const avant = dejaEnregistre.current;
    dejaEnregistre.current = { inventaire, elementsEdl, extras, modeMainenance, messageMainenance };
    if (!avant || (!proprioConnecte && !adminConnecte)) return;
    Object.entries(inventaire).forEach(([item, photos]) => {
      if (avant.inventaire[item] !== photos) sauvegarderInventaireItem(item, photos);
    });
    if (avant.elementsEdl !== elementsEdl) sauvegarderElementsEdl(elementsEdl);
    if (avant.extras !== extras) sauvegarderExtras(extras).then(({ ok, error }) => {
      if (!ok) alert(`⚠️ Erreur lors de l'enregistrement des extras : ${error || "cause inconnue"}. Reconnecte-toi si besoin (Se déconnecter, puis reconnexion).`);
    });
    if (avant.modeMainenance !== modeMainenance || avant.messageMainenance !== messageMainenance) sauvegarderConfig(modeMainenance, messageMainenance);
  }, [inventaire, elementsEdl, extras, modeMainenance, messageMainenance, chargementInitial, erreurChargement, proprioConnecte, adminConnecte]);

  // ── Session locataire ──
  const [compteConnecte, setCompteConnecte] = useState(null); // email

  // ── Données personnelles : chacun ne reçoit que ce qui le concerne ──
  const donneesPour = useRef(null); // à qui correspondent les données affichées
  function appliquerDonnees(d) {
    if (!d) return; // lecture périmée, la suivante sera la bonne
    donneesPour.current = d.pour;
    setReservations(d.reservations);
    setComptes(d.comptes);
    setNotesLocataires(d.notes);
  }
  const quiRegarde = adminConnecte || proprioConnecte ? "gestion" : compteConnecte || "public";
  useEffect(() => {
    if (chargementInitial) return;
    let annule = false;
    const recharger = () => {
      if (document.visibilityState === "hidden") return;
      chargerDonnees().then(d => { if (!annule) appliquerDonnees(d); }).catch(e => console.error("Actualisation impossible:", e));
    };
    // Connexion ou déconnexion : on recharge aussitôt. Ensuite, une fois par
    // minute et au retour sur la page, pour voir ce qui a changé ailleurs.
    if (donneesPour.current !== quiRegarde) recharger();
    const minuteur = quiRegarde === "public" ? null : setInterval(recharger, 60000);
    document.addEventListener("visibilitychange", recharger);
    return () => { annule = true; clearInterval(minuteur); document.removeEventListener("visibilitychange", recharger); };
  }, [quiRegarde, chargementInitial]);

  // ── Alertes état des lieux ──
  const [alerteEdl, setAlerteEdl] = useState(null); // null | "entree" | "sortie"
  const [edlResaRef, setEdlResaRef] = useState(null);

  // ── Formulaire réservation ──
  const [form, setForm] = useState({ prenom: "", nom: "", email: "", telephone: "", adresse: "", codePostal: "", ville: "", date: "", creneaux: [], adultes: 1, enfants12: 0, moins3: 0, formuleGroupe: null, reglementAccepte: false });
  // Création de compte inline pendant la réservation
  const [formMdp, setFormMdp] = useState({ motdepasse: "", motdepasse2: "" });
  const [emailExistant, setEmailExistant] = useState(false); // true si l'email est déjà un compte
  const [loginInlineMode, setLoginInlineMode] = useState(false); // true = on propose de se connecter
  const [loginInlineMdp, setLoginInlineMdp] = useState("");
  const [loginInlineErreur, setLoginInlineErreur] = useState("");
  const [extrasChoisis, setExtrasChoisis] = useState({}); // { id: true/false }
  const [envoiErreur, setEnvoiErreur] = useState("");
  const envoiEnCours = useRef(false);
  const [modePaiement, setModePaiement] = useState(null); // "cb" | "especes" 
  const [photosAvant, setPhotosAvant] = useState([]);
  const [photosApres, setPhotosApres] = useState([]);
  // ── Checklist état des lieux (coches Présent/Fonctionnel + commentaire + signature) ──
  const [edlReponses, setEdlReponses] = useState({});             // entrée : { item: { present, fonctionnel } }
  const [edlCommentaire, setEdlCommentaire] = useState("");
  const [edlSignature, setEdlSignature] = useState(null);         // dataURL de la signature
  const [edlReponsesSortie, setEdlReponsesSortie] = useState({});
  const [edlCommentaireSortie, setEdlCommentaireSortie] = useState("");
  const [edlSignatureSortie, setEdlSignatureSortie] = useState(null);
  const [photosCasse, setPhotosCasse] = useState([]);
  const [signalementCasse, setSignalementCasse] = useState(false);
  const [descriptionCasse, setDescriptionCasse] = useState("");
  const [reservation, setReservation] = useState(null);
  const [erreurs, setErreurs] = useState({});

  // ── Vérification téléphone OTP ──
  const [otpEnvoye, setOtpEnvoye] = useState(false);
  // Canal réellement utilisé pour le code : "sms" (vérifie aussi le numéro)
  // ou "email" (recours quand le SMS n'arrive pas)
  const [otpCanal, setOtpCanal] = useState("sms");
  // Demandes signées par le serveur : le code lui-même n'arrive jamais ici
  const [otpDemandes, setOtpDemandes] = useState([]);
  const [otpSaisi, setOtpSaisi] = useState("");
  const [otpErreur, setOtpErreur] = useState("");
  const [otpVerifie, setOtpVerifie] = useState(false);
  const [otpEnCours, setOtpEnCours] = useState(false);

  // ── Avis ──
  const [note, setNote] = useState(0);
  const [commentaire, setCommentaire] = useState("");
  const [avisEnvoye, setAvisEnvoye] = useState(false);
  const [codePromo, setCodePromo] = useState(null);
  const [codePromoSaisi, setCodePromoSaisi] = useState("");
  const [codePromoStatut, setCodePromoStatut] = useState(null);
  const [remise, setRemise] = useState(0);

  // ── Auth ──
  const [authMode, setAuthMode] = useState("login"); // login | register
  const [authForm, setAuthForm] = useState({ prenom: "", nom: "", email: "", telephone: "", adresse: "", codePostal: "", ville: "", motdepasse: "", motdepasse2: "" });
  const [authErreur, setAuthErreur] = useState("");
  const [inscriptionConnue, setInscriptionConnue] = useState(null); // email saisi qui a déjà un compte
  const emailVerifie = useRef(""); // dernier email vérifié dans le formulaire de réservation

  // ── Proprio ──
  const [propriDate, setPropriDate] = useState(today());
  const [propriDebut, setPropriDebut] = useState(9);
  const [propriFin, setProprieFin] = useState(20);
  const [ongletPropri, setOngletPropri] = useState("dispo");
  // Filtre de l'onglet Réservations : attente / avenir / passees / autres
  const [filtreResas, setFiltreResas] = useState("attente");
  // Même filtre côté locataire, dans son espace « Mes réservations »
  const [filtreMesResas, setFiltreMesResas] = useState("avenir");
  // Persiste l'onglet propriétaire actif pour le retrouver après un F5 (même
  // logique que pour "mode" : on ignore le tout premier rendu pour laisser le
  // temps à la restauration de session de lire la valeur sauvegardée)
  const premierRenduOnglet = useRef(true);
  useEffect(() => {
    if (premierRenduOnglet.current) { premierRenduOnglet.current = false; return; }
    sessionStorage.setItem('sp_onglet_proprio', ongletPropri);
  }, [ongletPropri]);
  const [noteEnCoursRef, setNoteEnCoursRef] = useState(null);
  const [refusEnCoursRef, setRefusEnCoursRef] = useState(null);
  const [annulEnCoursRef, setAnnulEnCoursRef] = useState(null);
  const [motifAnnulVal, setMotifAnnulVal] = useState("");
  const [annulationParLocataireVal, setAnnulationParLocataireVal] = useState(false);
  const [motifRefusVal, setMotifRefusVal] = useState("");
  const [nouvelExtra, setNouvelExtra] = useState({ nom:"", description:"", tarif:0, type:"forfait", emoji:"✨", image:null, actif:true });
  const [ajoutExtraMode, setAjoutExtraMode] = useState(false);
  const [extraEnEdition, setExtraEnEdition] = useState(null);
  const [periodeDebut, setPeriodeDebut] = useState("");
  const [periodeFin, setPeriodeFin] = useState("");
  const [noteProprioVal, setNoteProprioVal] = useState(0);
  const [commentaireProprioVal, setCommentaireProprioVal] = useState("");

  // ── Helpers blocage ──
  function estBloque(type) {
    const b = bloqueJusquA[type];
    if (!b) return false;
    if (Date.now() < b) return true;
    setBloqueJusquA(prev => ({ ...prev, [type]: null }));
    if (type === "admin") setTentativesAdmin(0);
    if (type === "proprio") setTentativesProprio(0);
    if (type === "locataire") setTentativesLocataire(0);
    return false;
  }
  function tempsRestant(type) {
    const b = bloqueJusquA[type];
    if (!b) return 0;
    return Math.max(0, Math.ceil((b - Date.now()) / 60000));
  }

  // ── Fonctions admin ──
  async function connecterAdmin() {
    if (estBloque("admin")) return;
    try {
      const rep = await fetch('/api/auth', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
        body: JSON.stringify({ action: 'connexion-admin', email: authAdmin.email, motdepasse: authAdmin.password }),
      });
      if (rep.ok) {
        setAdminConnecte(true);
        setErreurAdmin("");
        setTentativesAdmin(0);
        setMode("proprio");
        return;
      }
      // Le serveur fait foi (anti-bruteforce persisté) : on affiche son message tel quel
      const d = await rep.json().catch(() => ({}));
      setErreurAdmin(d.error || "Email ou mot de passe incorrect.");
      if (rep.status === 429) setBloqueJusquA(prev => ({ ...prev, admin: Date.now() + 30 * 60 * 1000 }));
      return;
    } catch (e) {
      console.error('Erreur connexion admin:', e);
      setErreurAdmin("Erreur réseau. Réessayez.");
    }
  }

  async function deconnecterAdmin() {
    try {
      await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ action: 'deconnexion', roles: ['admin'] }) });
    } catch (e) { console.error('Erreur déconnexion admin:', e); }
    setAdminConnecte(false);
    setOngletPropri("dispo"); // évite qu'un onglet admin-only reste affiché après la déconnexion
    setMode("accueil");
  }

  async function connecterProprio() {
    if (estBloque("proprio")) return;
    try {
      const rep = await fetch('/api/auth', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
        body: JSON.stringify({ action: 'connexion-proprio', email: authProprio.email, motdepasse: authProprio.password }),
      });
      if (rep.ok) {
        setProprioConnecte(true);
        setErreurProprio("");
        setTentativesProprio(0);
        setMode("proprio");
        return;
      }
      const d = await rep.json().catch(() => ({}));
      setErreurProprio(d.error || "Email ou mot de passe incorrect.");
      if (rep.status === 429) setBloqueJusquA(prev => ({ ...prev, proprio: Date.now() + 30 * 60 * 1000 }));
      return;
    } catch (e) {
      console.error('Erreur connexion proprio:', e);
      setErreurProprio("Erreur réseau. Réessayez.");
    }
  }

  async function deconnecterProprio() {
    try {
      await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ action: 'deconnexion', roles: ['proprio'] }) });
    } catch (e) { console.error('Erreur déconnexion proprio:', e); }
    setProprioConnecte(false);
    setMode("accueil");
  }

  // ── Réinitialisation mot de passe ──
  function ouvrirReset(type) {
    setResetMode(type);
    setResetEmail(type === "admin" ? ADMIN_EMAIL : type === "proprio" ? PROPRIO_EMAIL : "");
    setResetOtpSaisi("");
    setResetDemande("");
    setResetNouveauMdp("");
    setResetNouveauMdp2("");
    setResetErreur("");
    // Admin / propriétaire : le mot de passe se change dans Vercel, aucun code à envoyer
    setResetEtape(type === "locataire" ? 1 : 3);
    setMode("resetMdp");
  }

  async function envoyerResetOTP() {
    const email = resetEmail.trim();
    if (!email) { setResetErreur("Veuillez saisir votre email."); return; }
    // Le code est créé, envoyé et vérifié par le serveur : il n'arrive jamais ici.
    try {
      const rep = await fetch('/api/auth', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
        body: JSON.stringify({ action: 'demander-code-mdp-locataire', email }),
      });
      const d = await rep.json().catch(() => ({}));
      if (!rep.ok) { setResetErreur(d.error || "Erreur lors de l'envoi. Réessayez."); return; }
      setResetDemande(d.demande);
      setResetOtpSaisi("");
      setResetErreur("");
      setResetEtape(2);
    } catch (e) {
      setResetErreur("Erreur lors de l'envoi. Vérifiez votre connexion.");
    }
  }

  function validerResetOTP() {
    // Vérifié par le serveur à l'enregistrement du nouveau mot de passe
    if (resetOtpSaisi.length !== 6) { setResetErreur("Le code contient 6 chiffres."); return; }
    setResetErreur(""); setResetEtape(3);
  }

  async function validerNouveauMdp() {
    if (resetNouveauMdp.length < 8) { setResetErreur("Le mot de passe doit contenir au moins 8 caractères."); return; }
    if (resetNouveauMdp !== resetNouveauMdp2) { setResetErreur("Les deux mots de passe ne correspondent pas."); return; }
    try {
      const rep = await fetch('/api/auth', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
        body: JSON.stringify({ action: 'reinitialiser-mdp-locataire', email: resetEmail, nouveauMotdepasse: resetNouveauMdp, code: resetOtpSaisi, demande: resetDemande }),
      });
      if (!rep.ok) {
        const d = await rep.json().catch(() => ({}));
        setResetErreur(d.error || "Erreur lors de la réinitialisation. Réessayez.");
        if (d.codeInvalide) setResetEtape(2);
        return;
      }
    } catch (e) {
      console.error('Erreur réinitialisation mdp:', e);
      setResetErreur("Erreur réseau. Réessayez.");
      return;
    }
    // Débloquer le compte si bloqué
    setBloqueJusquA(prev => ({ ...prev, locataire: null }));
    setTentativesLocataire(0);
    setResetEtape(4);
    setResetErreur("");
  }

  // Surveillance horaire pour déclencher les états des lieux
  useEffect(() => {
    const verifier = () => {
      const maintenant = new Date();
      const heure = maintenant.getHours();
      const minutes = maintenant.getMinutes();
      const dateAujourdhui = maintenant.toISOString().split("T")[0];

      reservations.forEach(r => {
        if (r.date !== dateAujourdhui) return;
        if (r.statut !== "acceptee") return;
        if (compteConnecte && r.email?.toLowerCase() !== compteConnecte.toLowerCase()) return;
        if (!compteConnecte && !adminConnecte && !proprioConnecte) return;

        // Conversion en Number pour éviter "9" === 9 → false (parseFloat pour gérer les demi-heures, ex. 14.5)
        const debut = parseFloat(r.heureDebut);
        const fin = parseFloat(r.heureFin);
        // Heure courante en décimal (ex. 14h30 → 14.5)
        const nowDec = heure + minutes / 60;

        // Alerte entrée : pendant toute la 1re heure du créneau
        const enSessionEntree = nowDec >= debut && nowDec < debut + 1;
        if (enSessionEntree && !r.edlEntreeFait) {
          setAlerteEdl("entree");
          setEdlResaRef(r.ref);
          setReservation(r);
        }

        // Alerte sortie : pendant l'heure qui suit la fin de session
        const enSessionSortie = nowDec >= fin && nowDec < fin + 1;
        if (enSessionSortie && r.edlEntreeFait && !r.edlSortieFait) {
          setAlerteEdl("sortie");
          setEdlResaRef(r.ref);
          setReservation(r);
        }

        // Rappel : si EDL entrée pas fait ET on est déjà dans la session (passé le début)
        if (nowDec > debut && nowDec < fin && !r.edlEntreeFait) {
          setAlerteEdl("entree");
          setEdlResaRef(r.ref);
          setReservation(r);
        }
      });
    };
    verifier();
    const interval = setInterval(verifier, 60000);
    return () => clearInterval(interval);
  }, [reservations, compteConnecte, adminConnecte, proprioConnecte]);

  function setF(k, v) { setForm(f => ({ ...f, [k]: v })); }
  const nbSlots = form.creneaux.length; // nombre de créneaux de 30 min
  const duree = nbSlots * PAS; // durée en heures
  const heureDebut = nbSlots > 0 ? Math.min(...form.creneaux) : null;
  const heureFin = nbSlots > 0 ? Math.max(...form.creneaux) + PAS : null;
  // Montants affichés. Le serveur refait le même calcul à l'enregistrement.
  const montants = calculerMontants({ ...form, extras, extrasChoisis, remise, modePaiement });
  const { prixBrut: prix, remiseFidelite: remiseTranches, prix: prixFinal, totalExtras, totalGeneral, acompte, resteARegler } = montants;
  const remiseTotalePct = remise + remiseTranches;
  const zeroVisAVisOffert = prix >= 30;
  const montantZeroVisAVisOffert = (zeroVisAVisOffert && extrasChoisis["e1"] > 0)
    ? (extras.find(e => e.id === "e1")?.tarif || 0)
    : 0;

  // ── Auth functions ──
  async function inscrire() {
    const { prenom, nom, email, telephone, motdepasse, motdepasse2, cguAcceptees } = authForm;
    const emailNorm = email.trim().toLowerCase();
    if (!prenom || !nom || !emailNorm.includes("@") || !telephone || !motdepasse) { setAuthErreur("Tous les champs sont requis."); return; }
    if (motdepasse !== motdepasse2) { setAuthErreur("Les mots de passe ne correspondent pas."); return; }
    if (!cguAcceptees) { setAuthErreur("Vous devez accepter les CGU et la politique de confidentialité."); return; }
    const { adresse, codePostal, ville } = authForm;
    if (!adresse || !codePostal || !ville) { setAuthErreur("Veuillez renseigner votre adresse complète."); return; }
    try {
      const rep = await fetch('/api/auth', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
        body: JSON.stringify({ action: 'creer-compte', prenom, nom, email: emailNorm, telephone, adresse, codePostal, ville, motdepasse }),
      });
      const d = await rep.json().catch(() => ({}));
      if (!rep.ok) { setAuthErreur(d.error || "Erreur lors de la création du compte."); return; }
      setComptes(prev => ({ ...prev, [emailNorm]: d.compte }));
      setCompteConnecte(emailNorm);
      setForm(f => ({ ...f, prenom, nom, email: emailNorm, telephone }));
      setAuthErreur("");
      setMode("accueil"); // → écran d'accueil personnalisé
    } catch (e) {
      console.error('Erreur inscription:', e);
      setAuthErreur("Erreur réseau. Réessayez.");
    }
  }

  async function connecter() {
    if (estBloque("locataire")) return;
    const { email, motdepasse } = authForm;
    const emailNorm = email.trim().toLowerCase();
    try {
      const rep = await fetch('/api/auth', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
        body: JSON.stringify({ action: 'connexion-locataire', email: emailNorm, motdepasse }),
      });
      if (rep.ok) {
        const d = await rep.json();
        setComptes(prev => ({ ...prev, [emailNorm]: d.compte }));
        setCompteConnecte(emailNorm);
        setTentativesLocataire(0);
        setForm(f => ({ ...f, prenom: d.compte.prenom, nom: d.compte.nom, email: emailNorm, telephone: d.compte.telephone }));
        setAuthErreur("");
        setMode("accueil");
        return;
      }
      const d = await rep.json().catch(() => ({}));
      setAuthErreur(d.error || "Email ou mot de passe incorrect.");
      if (rep.status === 429) setBloqueJusquA(prev => ({ ...prev, locataire: Date.now() + 30 * 60 * 1000 }));
      return;
    } catch (e) {
      console.error('Erreur connexion locataire:', e);
      setAuthErreur("Erreur réseau. Réessayez.");
    }
  }

  async function deconnecter() {
    try {
      await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ action: 'deconnexion', roles: ['locataire'] }) });
    } catch (e) { console.error('Erreur déconnexion:', e); }
    setCompteConnecte(null); setMode("accueil");
  }

  // Le serveur applique le barème, rembourse et enregistre : le navigateur ne
  // fait que demander l'annulation de SA réservation.
  async function annulerParLocataire(ref) {
    if (annulLocEnCours) return;
    setAnnulLocEnCours(true); setAnnulLocErreur("");
    try {
      const rep = await fetch('/api/paiement', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
        body: JSON.stringify({ action: 'annuler', ref, motif: annulLocMotif }),
      });
      const d = await rep.json().catch(() => ({}));
      if (!rep.ok) { setAnnulLocErreur(d.error || "L'annulation n'a pas pu être enregistrée. Réessayez."); return; }
      setReservations(prev => prev.map(x => x.ref === ref ? d.reservation : x));
      notifier("annulation", ref);
      setAnnulLocRef(null); setAnnulLocMotif(""); setAnnulLocConfirm(false);
    } catch (e) {
      setAnnulLocErreur("Erreur réseau. Réessayez.");
    } finally {
      setAnnulLocEnCours(false);
    }
  }

  // ── Remboursement commercial (geste proprio après location) ──
  async function appliquerRemboursement(ref) {
    const montant = parseFloat(rembMontant);
    if (!montant || montant <= 0) return;
    const fraisGestion = montant * 0.25;
    const netRembourse = montant - fraisGestion;
    const r = reservations.find(x => x.ref === ref);
    if (!r) return;
    let updated = { ...r, remboursementCommercial: { montantDemande: montant, fraisGestion, netRembourse, date: new Date().toISOString() } };
    setReservations(prev => prev.map(x => x.ref === ref ? updated : x));
    await sauvegarderReservation(updated); // avant le remboursement, qui relit la réservation
    if (r.paiement?.statut === "paye") {
      try {
        const rep = await fetch('/api/paiement', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
          body: JSON.stringify({ action: 'rembourser', ref, montant: netRembourse }),
        });
        if (rep.ok) {
          const d = await rep.json();
          updated = { ...updated, paiement: { ...updated.paiement, rembourse: true, montantRembourseStripe: d.montantRembourse } };
          setReservations(prev => prev.map(x => x.ref === ref ? updated : x));
          // Prévenir le client par email et confirmer visuellement à la propriétaire
          envoyerEmailRemboursementCommercial(updated, montant, fraisGestion, netRembourse);
          alert(`✅ Remboursement Stripe effectué : ${netRembourse.toFixed(2).replace(".", ",")} € recrédités au client. Un email de confirmation lui a été envoyé.`);
        } else {
          const err = await rep.json().catch(() => ({}));
          console.error('Remboursement commercial échoué:', err);
          alert(`Le remboursement automatique a échoué (${err.error || "erreur inconnue"}). À faire manuellement depuis Stripe.`);
        }
      } catch (e) {
        console.error('Erreur réseau remboursement:', e);
        alert("Erreur réseau lors du remboursement. À faire manuellement depuis Stripe si besoin.");
      }
    } else {
      // Pas de paiement Stripe associé (ex : paiement espèces) — informer quand même le client
      envoyerEmailRemboursementCommercial(updated, montant, fraisGestion, netRembourse);
      alert(`✅ Remboursement enregistré (${netRembourse.toFixed(2).replace(".", ",")} €). Aucun paiement Stripe associé : à régler directement avec le client (espèces/virement). Un email l'en a informé.`);
    }
    setRembRef(null); setRembMontant("");
  }

  // Droit à l'effacement RGPD : suppression du compte locataire et de ses données
  async function supprimerMonCompte() {
    if (!compteConnecte) return;
    try {
      await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ action: 'supprimer-mon-compte' }) });
    } catch (e) { console.error('Erreur suppression compte:', e); }
    setComptes(prev => { const n = { ...prev }; delete n[compteConnecte]; return n; });
    setCompteConnecte(null);
    setConfirmationSuppression(false);
    setMode("accueil");
  }

  // ── Réservation functions ──
  async function validerEtape1() {
    const e = {};
    if (!form.prenom.trim()) e.prenom = "Requis";
    if (!form.nom.trim()) e.nom = "Requis";
    if (!form.email.includes("@")) e.email = "Email invalide";
    if (!form.telephone.trim()) e.telephone = "Requis";
    if (!form.date) e.date = "Sélectionnez une date";
    if (form.creneaux.length === 0) e.creneaux = "Sélectionnez au moins un créneau";
    else if (form.creneaux.length < MIN_SLOTS) e.creneaux = "La réservation doit durer au moins 1 heure";
    else if (form.date === today()) {
      // Garde-fou : un créneau valide au chargement de la page peut être devenu
      // trop proche entre-temps. On impose le même délai minimum qu'à l'affichage.
      const heureActuelle = new Date().getHours() + new Date().getMinutes() / 60;
      if (Math.min(...form.creneaux) < heureActuelle + DELAI_MIN_RESERVATION) {
        e.creneaux = `Ce créneau est trop proche. Merci de réserver au moins ${Math.round(DELAI_MIN_RESERVATION * 60)} min à l'avance.`;
      }
    }
    if (form.adultes < 1) e.adultes = "Minimum 1 adulte";
    if (form.formuleGroupe && FORMULES_GROUPE[form.formuleGroupe]) {
      const f = FORMULES_GROUPE[form.formuleGroupe];
      if (form.creneaux.length > 0 && form.creneaux.length !== f.dureeSlots) {
        e.formuleGroupe = "Cette formule nécessite une session de 3h pile.";
      } else if (form.formuleGroupe === "groupe10" && (form.adultes + form.enfants12) > f.maxPersonnes) {
        e.formuleGroupe = "10 personnes maximum (adultes + enfants) pour cette formule.";
      } else if (form.formuleGroupe === "groupe5" && (form.adultes > f.maxAdultes || form.enfants12 > 0)) {
        e.formuleGroupe = "5 adultes maximum et sans enfant pour cette formule.";
      }
    }

    // Si pas encore connecté, vérifier la partie compte
    if (!compteConnecte) {
      const emailTrim = form.email.trim().toLowerCase();
      if (!loginInlineMode && await compteExiste(emailTrim)) {
        // Email connu mais pas en mode login : proposer la connexion
        setEmailExistant(true);
        setLoginInlineMode(true);
        setErreurs(e);
        return false;
      }
      if (loginInlineMode) {
        // Mode connexion avec compte existant : vérification côté serveur
        if (!loginInlineMdp) { e.mdp = "Mot de passe requis"; setErreurs(e); return false; }
        try {
          const rep = await fetch('/api/auth', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
            body: JSON.stringify({ action: 'connexion-locataire', email: emailTrim, motdepasse: loginInlineMdp }),
          });
          if (!rep.ok) { e.mdp = "Mot de passe incorrect"; setErreurs(e); return false; }
          const d = await rep.json();
          setComptes(prev => ({ ...prev, [emailTrim]: d.compte }));
          setCompteConnecte(emailTrim);
          setForm(f => ({ ...f, prenom: d.compte.prenom, nom: d.compte.nom, telephone: d.compte.telephone, adresse: d.compte.adresse || "", codePostal: d.compte.codePostal || "", ville: d.compte.ville || "" }));
          setLoginInlineMode(false); setEmailExistant(false); setLoginInlineMdp(""); setLoginInlineErreur("");
          return true;
        } catch (err) {
          console.error('Erreur login inline:', err);
          e.mdp = "Erreur réseau, réessayez";
          setErreurs(e);
          return false;
        }
      }
      // Nouveau compte : vérifier mdp
      if (!form.adresse?.trim()) e.adresse = "Requis";
      if (!form.codePostal?.trim()) e.codePostal = "Requis";
      if (!form.ville?.trim()) e.ville = "Requis";
      if (!formMdp.motdepasse || formMdp.motdepasse.length < 8) e.mdp = "8 caractères minimum";
      if (formMdp.motdepasse !== formMdp.motdepasse2) e.mdp2 = "Les mots de passe ne correspondent pas";
    }

    setErreurs(e);
    return Object.keys(e).length === 0;
  }

  async function verifierCode() {
    try {
      const { statut, taux } = await verifierCodePromo(codePromoSaisi);
      // Taux propre à ce code (5% pour une note 4★, 10% pour 5★)
      setCodePromoStatut(statut);
      if (statut === "ok") setRemise(taux);
    } catch (e) {
      setCodePromoStatut("erreur");
    }
  }

  function annulerCode() { setCodePromoSaisi(""); setCodePromoStatut(null); setRemise(0); }

  function marquerEdlEntree(ref) {
    setReservations(prev => {
      const next = prev.map(r => r.ref === ref ? { ...r, edlEntreeFait: true } : r);
      const updated = next.find(r => r.ref === ref);
      if (updated) sauvegarderReservation(updated);
      return next;
    });
    setAlerteEdl(null);
  }

  // Validation de l'état des lieux d'entrée le jour J (depuis la page edlEntree)
  function validerEdlEntree() {
    // Compléter les réponses par défaut (tout présent/fonctionnel) pour les
    // éléments que le locataire n'a pas touchés — cocher est l'exception.
    // La liste inclut le mobilier fixe + les extras loués pour CETTE réservation.
    const reponsesCompletes = {};
    elementsEdlAvecExtras(elementsEdl, extras, reservation).forEach(item => { reponsesCompletes[item] = edlReponses[item] || { present: true, fonctionnel: true }; });
    const edlEntree = { reponses: reponsesCompletes, commentaire: edlCommentaire, signature: edlSignature, date: new Date().toISOString() };
    setReservations(prev => {
      const next = prev.map(r => r.ref === reservation?.ref ? { ...r, edlEntree, edlEntreeFait: true } : r);
      const updated = next.find(r => r.ref === reservation?.ref);
      if (updated) sauvegarderReservation(updated);
      return next;
    });
    setAlerteEdl(null);
    setMode(compteConnecte ? "compte" : "accueil");
  }

  function marquerEdlSortie(ref) {
    setReservations(prev => {
      const next = prev.map(r => r.ref === ref ? { ...r, edlSortieFait: true } : r);
      const updated = next.find(r => r.ref === ref);
      if (updated) sauvegarderReservation(updated);
      return next;
    });
    setAlerteEdl(null);
  }

  // ── Vérification téléphone par OTP ──
  // Envoi du code de vérification. Deux canaux possibles : SMS (par défaut, il
  // vérifie en prime que le numéro fourni est joignable) et email en recours,
  // pour ne jamais bloquer un client qui ne reçoit pas le SMS (pas de réseau,
  // numéro mal saisi, opérateur capricieux…).
  async function envoyerOTP(canal = "sms") {
    setOtpErreur("");
    setOtpEnCours(true);
    setOtpCanal(canal);

    try {
      const rep = await fetch('/api/auth', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
        body: JSON.stringify({ action: 'demander-code-contact', canal, contact: canal === "email" ? form.email : form.telephone }),
      });

      if (rep.ok) {
        const d = await rep.json();
        setOtpDemandes(prev => [...prev, d.demande].slice(-4));
        setOtpEnvoye(true);
      } else {
        const d = await rep.json().catch(() => ({}));
        if (canal === "sms" && !SMS_OBLIGATOIRE) {
          // Échec du SMS : on bascule sur l'email plutôt que de laisser le client
          // devant un message d'erreur sans solution. (Désactivé quand
          // SMS_OBLIGATOIRE = true : on veut alors vraiment vérifier le numéro.)
          setOtpEnCours(false);
          return envoyerOTP("email");
        }
        setOtpErreur(d.error || (canal === "sms"
          ? "Envoi du SMS impossible. Vérifiez votre numéro de téléphone et réessayez."
          : "Erreur lors de l'envoi du code. Vérifiez vos coordonnées."));
      }
    } catch (e) {
      if (canal === "sms" && !SMS_OBLIGATOIRE) { setOtpEnCours(false); return envoyerOTP("email"); }
      setOtpErreur("Erreur lors de l'envoi. Vérifiez votre connexion.");
    }
    setOtpEnCours(false);
  }

  async function validerOTP() {
    if (otpSaisi.length !== 6) { setOtpErreur("Le code contient 6 chiffres."); return; }
    try {
      const rep = await fetch('/api/auth', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
        body: JSON.stringify({ action: 'verifier-code-contact', code: otpSaisi, demandes: otpDemandes }),
      });
      if (rep.ok) { setOtpVerifie(true); setOtpErreur(""); return; }
      const d = await rep.json().catch(() => ({}));
      setOtpErreur(d.error || "Vérification impossible. Réessayez.");
      if (d.expire) { setOtpDemandes([]); setOtpEnvoye(false); }
    } catch (e) {
      setOtpErreur("Erreur réseau. Réessayez.");
    }
  }

  async function confirmerReservation() {
    const ref = "RES-" + Date.now().toString(36).toUpperCase();
    const emailRes = form.email.trim().toLowerCase();
    // Créer le compte si c'est un nouveau locataire (non connecté) — hachage et
    // session gérés côté serveur, jamais de mot de passe en clair stocké ici
    let compteActif = compteConnecte;
    if (!compteActif && formMdp.motdepasse) {
      try {
        const rep = await fetch('/api/auth', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
          body: JSON.stringify({
            action: 'creer-compte',
            prenom: form.prenom, nom: form.nom, email: emailRes, telephone: form.telephone,
            // Trace du canal de vérification : si le code est passé par email, le
            // numéro n'a PAS été confirmé joignable — utile à savoir côté propriétaire.
            verificationCanal: otpCanal,
            adresse: form.adresse || "", codePostal: form.codePostal || "", ville: form.ville || "",
            motdepasse: formMdp.motdepasse,
          }),
        });
        if (rep.ok) {
          const d = await rep.json();
          setComptes(prev => ({ ...prev, [emailRes]: d.compte }));
          setCompteConnecte(emailRes);
          compteActif = emailRes;
        } else {
          const d = await rep.json().catch(() => ({}));
          console.error('Création compte échouée:', d);
          setAuthErreur(d.error || "Impossible de créer le compte. Réessayez.");
          return;
        }
      } catch (e) {
        console.error('Erreur réseau création compte:', e);
        setAuthErreur("Erreur réseau. Réessayez.");
        return;
      }
    }
    const compteInfo = compteActif ? (comptes[compteActif] || {}) : {};
    const demandeISO = new Date().toISOString();
    // Aucune interaction Stripe à ce stade : le lien de paiement n'est envoyé
    // qu'après validation par le propriétaire (voir accepterReservation).
    // Le créneau n'est bloqué pour les autres visiteurs qu'une fois payé
    // (voir statutHeures/heuresBloquees) — plusieurs demandes concurrentes sur
    // le même créneau sont possibles, le premier à payer l'obtient.
    let r = { ...form, email: emailRes, heureDebut, heureFin, ...montants, codePromoApplique: codePromoStatut === "ok" ? codePromoSaisi.trim().toUpperCase() : null, extrasChoisis, modePaiement, ref, photosAvant: [], photosApres: [], adresse: form.adresse || compteInfo.adresse || "", codePostal: form.codePostal || compteInfo.codePostal || "", ville: form.ville || compteInfo.ville || "", statut: "en_attente", demandeISO, paiement: { statut: "non_paye" } };
    // Le serveur recalcule le prix et applique le code promo : c'est la
    // réservation qu'il renvoie qui fait foi.
    const enregistree = await sauvegarderReservation(r);
    if (!enregistree.ok) { setEnvoiErreur(enregistree.error || "Votre demande n'a pas pu être envoyée. Réessayez."); return; }
    r = enregistree.reservation || r;
    setReservations(prev => [...prev.filter(x => x.ref !== r.ref), r]);
    setReservation(r);
    // L'état des lieux d'entrée et de sortie se font le jour J, depuis "Mon compte" ou via la bannière d'alerte
    notifier("nouvelle-demande", r.ref);
    // Associer au compte locataire
    if (compteActif) {
      setComptes(prev => {
        const next = { ...prev, [compteActif]: { ...prev[compteActif], reservations: [...(prev[compteActif]?.reservations || []), ref] } };
        sauvegarderCompte(compteActif, next[compteActif]);
        return next;
      });
    }
    setStep(5);
  }

  async function accepterReservation(ref) {
    const current = reservations.find(r => r.ref === ref);
    if (!current) return;
    // Envoi systématique d'un lien de paiement — le créneau reste ouvert aux
    // autres visiteurs tant que ce paiement n'est pas confirmé (voir statutHeures)
    let paiement = current.paiement || null;
    try {
      const rep = await fetch('/api/paiement', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'creer-lien-paiement', ref }),
      });
      if (rep.ok) {
        const d = await rep.json();
        paiement = { statut: "en_attente", url: d.url, montant: d.montant, lienId: d.lienId, creeLe: new Date().toISOString() };
      } else {
        console.error('Création lien paiement échouée:', await rep.json().catch(() => ({})));
      }
    } catch (e) {
      console.error('Erreur réseau création lien paiement:', e);
    }

    const updated = { ...current, statut: "acceptee", dateAcceptation: new Date().toISOString(), ...(paiement ? { paiement } : {}) };
    setReservations(prev => prev.map(r => r.ref === ref ? updated : r));
    sauvegarderReservation(updated);
    envoyerEmailAcceptation(updated);
    // SMS d'invitation à payer : le client reçoit le lien directement sur son
    // téléphone, cliquable, sans avoir à ouvrir sa boîte mail. C'est le moment
    // le plus sensible du parcours — le créneau n'est bloqué qu'une fois payé.
    if (paiement?.url) envoyerSmsInvitationPaiement(updated, paiement);
  }

  function refuserReservation(ref, motif) {
    setReservations(prev => {
      const next = prev.map(r => r.ref === ref ? { ...r, statut: "refusee", motifRefus: motif || "" } : r);
      const updated = next.find(r => r.ref === ref);
      if (updated) { sauvegarderReservation(updated); envoyerEmailRefus(updated); }
      return next;
    });
  }

  // Annulation d'une réservation déjà acceptée (initiative propriétaire ou demande locataire relayée)
  async function annulerReservation(ref, motif, origineLocataire) {
    const r = reservations.find(x => x.ref === ref);
    if (!r) return;
    let updated = { ...r, statut: "annulee", motifAnnulation: motif || "", annulationParLocataire: !!origineLocataire };
    setReservations(prev => prev.map(x => x.ref === ref ? updated : x));
    await sauvegarderReservation(updated); // avant le remboursement, qui relit la réservation
    // Remboursement automatique intégral si la réservation était déjà payée
    // (annulation à l'initiative du propriétaire = pas de pénalité pour le client)
    if (r.paiement?.statut === "paye") {
      try {
        const rep = await fetch('/api/paiement', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
          body: JSON.stringify({ action: 'rembourser', ref }), // pas de "montant" → remboursement intégral
        });
        if (rep.ok) {
          const d = await rep.json();
          updated = { ...updated, paiement: { ...updated.paiement, rembourse: true, montantRembourseStripe: d.montantRembourse } };
          setReservations(prev => prev.map(x => x.ref === ref ? updated : x));
        } else {
          console.error('Remboursement automatique échoué:', await rep.json().catch(() => ({})));
        }
      } catch (e) { console.error('Erreur réseau remboursement:', e); }
    }
    envoyerEmailAnnulation(updated);
  }

  function cloturerSession() {
    // Même liste que l'entrée (mobilier fixe + extras loués) pour rester cohérent.
    const reponsesCompletes = {};
    elementsEdlAvecExtras(elementsEdl, extras, reservation).forEach(item => { reponsesCompletes[item] = edlReponsesSortie[item] || { present: true, fonctionnel: true }; });
    const edlSortie = { reponses: reponsesCompletes, commentaire: edlCommentaireSortie, signature: edlSignatureSortie, date: new Date().toISOString() };
    setReservations(prev => {
      const next = prev.map(r => r.ref === reservation?.ref ? { ...r, edlSortie, photosCasse, descriptionCasse, edlSortieFait: true, edlValideProprio: false } : r);
      const updated = next.find(r => r.ref === reservation?.ref);
      if (updated) {
        // Notifier la propriétaire une fois l'état des lieux enregistré
        sauvegarderReservation(updated).then(rep => { if (rep.ok) notifier("edl-a-valider", updated.ref); });
      }
      return next;
    });
    if (reservation?.ref) marquerEdlSortie(reservation.ref);
    setMode("locataire"); setStep(7);
  }

  function soumettreAvis() {
    if (note === 0) return;
    // On enregistre l'avis du locataire — le code promo sera généré
    // uniquement quand le propriétaire note le locataire ≥ 4 étoiles
    setReservations(prev => {
      const next = prev.map(r => r.ref === reservation?.ref ? { ...r, note, commentaire } : r);
      const updated = next.find(r => r.ref === reservation?.ref);
      if (updated) sauvegarderReservation(updated);
      return next;
    });
    setAvisEnvoye(true);
  }

  // ── Helpers disponibilités ──
  function estOuvert(date, h) {
    return (disponibilites[date]||[]).some(p => h >= p.debut && h < p.fin);
  }

  function ouvrirPlage(date, debut, fin) {
    if (debut >= fin) return;
    setDisponibilites(prev => {
      const merged = [...(prev[date]||[]), {debut, fin}]
        .sort((a,b)=>a.debut-b.debut)
        .reduce((acc,cur)=>{ if(acc.length&&cur.debut<=acc[acc.length-1].fin) acc[acc.length-1].fin=Math.max(acc[acc.length-1].fin,cur.fin); else acc.push({...cur}); return acc; },[]);
      return {...prev, [date]: merged};
    });
  }

  function fermerPlage(date, debut, fin) {
    setDisponibilites(prev => {
      const plages = prev[date]||[];
      const nouvelles = [];
      plages.forEach(p => {
        if (fin <= p.debut || debut >= p.fin) { nouvelles.push(p); }
        else {
          if (p.debut < debut) nouvelles.push({debut:p.debut, fin:debut});
          if (fin < p.fin) nouvelles.push({debut:fin, fin:p.fin});
        }
      });
      if (!nouvelles.length) { const n={...prev}; delete n[date]; return n; }
      return {...prev, [date]: nouvelles};
    });
  }

  function toutOuvrir(date) { ouvrirPlage(date, 7, 24); }

  // ── Réinitialisation des données de test (admin uniquement) ──
  // Supprime toutes les réservations, notes et codes promo → remet les stats à zéro.
  // Ne touche PAS : annonce, disponibilités, extras, inventaire, comptes locataires, config.
  async function reinitialiserDonneesTest() {
    if (confirmSuppression !== "SUPPRIMER") return;
    setSuppressionEnCours(true);
    setSuppressionResultat(null);
    const okRes = await supprimerToutesReservations();
    const okNotes = await supprimerToutesNotesLocataires();
    const okCodes = await supprimerTousCodesPromo();
    if (okRes && okNotes && okCodes) {
      setReservations([]);
      setNotesLocataires({});
      setSuppressionResultat("ok");
      setConfirmSuppression("");
    } else {
      setSuppressionResultat("erreur");
    }
    setSuppressionEnCours(false);
  }
  function toutFermer(date) {
    setDisponibilites(prev => { const n={...prev}; delete n[date]; return n; });
  }

  function nbJoursPeriode(d1, d2) {
    const diff = new Date(d2) - new Date(d1);
    return Math.max(1, Math.round(diff/86400000)+1);
  }

  function itererPeriode(d1, d2, fn) {
    if (!d1||!d2||d2<d1) return;
    const cur = new Date(d1+"T12:00:00");
    const fin = new Date(d2+"T12:00:00");
    while (cur <= fin) {
      fn(cur.toISOString().split("T")[0]);
      cur.setDate(cur.getDate()+1);
    }
  }

  function ouvrirPeriode(d1, d2) { itererPeriode(d1, d2, d => ouvrirPlage(d, 7, 24)); }
  function fermerPeriode(d1, d2) { itererPeriode(d1, d2, d => toutFermer(d)); }

  function soumettreNoteLocataire(ref) {
    if (noteProprioVal === 0) return;
    const noteData = { note: noteProprioVal, commentaire: commentaireProprioVal };
    setNotesLocataires(prev => ({ ...prev, [ref]: noteData }));
    sauvegarderNoteLocataire(ref, noteData);
    // Code promo selon la note : 4★ = -5%, 5★ = -10%, valable 1 mois
    if (noteProprioVal >= 4) {
      const taux = noteProprioVal === 5 ? 10 : 5;
      const promo = genererCodePromo();
      promo.taux = taux;
      const codeData = { expiration: promo.expiration, dateExpISO: promo.dateExpISO, taux, utilise: false, reservationRef: ref };
      sauvegarderCodePromo(promo.code, codeData);
      // Stocker le code dans la réservation pour que le locataire le voie,
      // et le lui envoyer aussi par email pour qu'il ne le rate pas
      setReservations(prev => {
        const next = prev.map(r => r.ref === ref ? { ...r, codePromo: promo } : r);
        const updated = next.find(r => r.ref === ref);
        if (updated) {
          sauvegarderReservation(updated);
          envoyerEmailCodePromo(updated, noteProprioVal, promo);
        }
        return next;
      });
    }
    setNoteEnCoursRef(null); setNoteProprioVal(0); setCommentaireProprioVal("");
  }

  function ajouterPlage() {
    if (propriDebut >= propriFin) return;
    setDisponibilites(prev => {
      const merged = [...(prev[propriDate] || []), { debut: propriDebut, fin: propriFin }].sort((a, b) => a.debut - b.debut).reduce((acc, cur) => { if (acc.length && cur.debut <= acc[acc.length - 1].fin) acc[acc.length - 1].fin = Math.max(acc[acc.length - 1].fin, cur.fin); else acc.push({ ...cur }); return acc; }, []);
      return { ...prev, [propriDate]: merged };
    });
  }

  // Toggle un créneau d'1h dans les disponibilités proprio
  function toggleCreneauProprio(h) {
    setDisponibilites(prev => {
      const plages = prev[propriDate] || [];
      const estOuvert = plages.some(p => h >= p.debut && h < p.fin);
      let nouvPlages;
      if (estOuvert) {
        // Fermer ce créneau de 30 min : découper les plages existantes
        nouvPlages = [];
        plages.forEach(p => {
          if (h >= p.fin || h < p.debut) { nouvPlages.push(p); }
          else {
            if (p.debut < h) nouvPlages.push({ debut: p.debut, fin: h });
            if (h + PAS < p.fin) nouvPlages.push({ debut: h + PAS, fin: p.fin });
          }
        });
      } else {
        // Ouvrir ce créneau de 30 min : ajouter et fusionner
        nouvPlages = [...plages, { debut: h, fin: h + PAS }]
          .sort((a, b) => a.debut - b.debut)
          .reduce((acc, cur) => {
            if (acc.length && cur.debut <= acc[acc.length - 1].fin)
              acc[acc.length - 1].fin = Math.max(acc[acc.length - 1].fin, cur.fin);
            else acc.push({ ...cur });
            return acc;
          }, []);
      }
      if (nouvPlages.length === 0) { const n = { ...prev }; delete n[propriDate]; return n; }
      return { ...prev, [propriDate]: nouvPlages };
    });
  }

  function supprimerPlage(date, idx) {
    setDisponibilites(prev => { const p = (prev[date] || []).filter((_, i) => i !== idx); if (!p.length) { const n = { ...prev }; delete n[date]; return n; } return { ...prev, [date]: p }; });
  }

  function resetSession() {
    setStep(1); setForm({ prenom: compteConnecte ? comptes[compteConnecte]?.prenom : "", nom: compteConnecte ? comptes[compteConnecte]?.nom : "", email: compteConnecte || "", telephone: compteConnecte ? comptes[compteConnecte]?.telephone : "", date: "", creneaux: [], adultes: 1, enfants12: 0, moins3: 0, reglementAccepte: false });
    setPhotosAvant([]); setPhotosApres([]); setPhotosCasse([]);
    setSignalementCasse(false); setDescriptionCasse("");
    setReservation(null); setNote(0); setCommentaire(""); setAvisEnvoye(false); setCodePromo(null);
    setCodePromoSaisi(""); setCodePromoStatut(null); setRemise(0);
    setExtrasChoisis({}); setModePaiement(null);
    setOtpEnvoye(false); setOtpDemandes([]); setOtpSaisi(""); setOtpErreur(""); setOtpVerifie(false); setOtpEnCours(false);
    setFormMdp({ motdepasse: "", motdepasse2: "" }); setEmailExistant(false); setLoginInlineMode(false); setLoginInlineMdp(""); setLoginInlineErreur("");
  }

  // ── HEADER ────────────────────────────────────────────────────────────────
  const STEP_LABELS = ["", "Calendrier & horaires", "Règlement", "Extras & paiement", "Paiement", "État arrivée", "Session en cours", "État départ"];
  function Header({ showSteps }) {
    return (
      <>
      <header style={{ background: "#fff", borderBottom: "1px solid #e6e1d6", color: "#0d1a24" }}>
        <div style={{ padding: "14px clamp(20px,6vw,96px)" }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "4px 32px" }}>
            <button type="button" onClick={() => setMode("accueil")} style={{ background: "none", border: "none", padding: "6px 0", cursor: "pointer", color: "#0d1a24", fontFamily: TITRE, fontSize: 24, whiteSpace: "nowrap" }}>My Piscine Privée</button>
            {mode !== "proprio" && (
              <nav aria-label="Menu principal" style={{ display: "flex", flexWrap: "wrap", gap: "0 26px" }}>
                {[
                  ...(mode === "accueil" && !compteConnecte
                    ? [["Le lieu", "lieu"], ["Tarifs", "tarifs"], ["Infos", "infos"]].map(([t, id]) => [t, () => document.getElementById(id)?.scrollIntoView()])
                    : mode === "accueil" ? [] : [["Accueil", () => setMode("accueil")]]),
                  ["Mon compte", () => { if (compteConnecte) setMode("compte"); else { setAuthMode("login"); setMode("auth"); } }],
                ].map(([t, agir]) => (
                  <button key={t} type="button" onClick={agir} style={{ background: "none", border: "none", padding: "10px 0", cursor: "pointer", color: "#0d1a24", fontSize: 16 }}>{t}</button>
                ))}
              </nav>
            )}
          </div>
          {(adminConnecte || proprioConnecte) && (
            <div style={{ marginTop:5, display:"flex", alignItems:"center", justifyContent:"center", gap:6, flexWrap:"wrap" }}>
              {adminConnecte && (
                <span style={{ background:"#eef3f7", color:"#0d1a24", fontSize:13, borderRadius:3, padding:"3px 10px" }}>
                  Admin connecté
                </span>
              )}
              {proprioConnecte && !adminConnecte && (
                <span style={{ background:"#eef3f7", color:"#0d1a24", fontSize:13, borderRadius:3, padding:"3px 10px" }}>
                  Propriétaire connecté
                </span>
              )}
              {modeMainenance && (
                <span style={{ background:"#b5382c", color:"#fff", fontSize:13, borderRadius:3, padding:"3px 10px", fontWeight:700 }}>
                  Site fermé : les visiteurs voient seulement le message de fermeture
                </span>
              )}
              {mode !== "proprio" && (
                <button onClick={() => setMode("proprio")} style={{ background:"#0d1a24", color:"#fff", border:"none", fontSize:13, borderRadius:3, padding:"4px 12px", fontWeight:700, cursor:"pointer" }}>
                  ← Retour à mon espace
                </button>
              )}
            </div>
          )}
          {/* Alerte état des lieux */}
        {alerteEdl && (
          <div style={{ background: alerteEdl==="entree" ? "#2f7fb8" : "#b5382c", padding:"10px 16px", display:"flex", alignItems:"center", justifyContent:"space-between", gap:10 }}>
            <div>
              <div style={{ color:"#fff", fontWeight:700, fontSize:15 }}>
                {alerteEdl==="entree" ? "C'est l'heure ! Faites l'état des lieux d'entrée" : "Fin de session ! Faites l'état des lieux de sortie"}
              </div>
              <div style={{ color:"rgba(255,255,255,.8)", fontSize:13, marginTop:1 }}>
                Réservation {edlResaRef}
              </div>
            </div>
            <button onClick={() => {
              const resa = reservations.find(r => r.ref === edlResaRef);
              if (resa) {
                setReservation(resa);
                setMode(alerteEdl === "entree" ? "edlEntree" : "edlSortie");
                setAlerteEdl(null);
              }
            }} style={{ background:"rgba(255,255,255,.25)", border:"none", color:"#fff", borderRadius:3, padding:"6px 12px", fontWeight:700, fontSize:14, cursor:"pointer", flexShrink:0 }}>
              Commencer →
            </button>
          </div>
        )}
        </div>
        {showSteps && (
          <div style={{ maxWidth: 760, margin: "0 auto", padding: "10px 20px 16px", boxSizing: "border-box" }}>
            <div aria-hidden="true" style={{ display: "flex", gap: 6 }}>
              {[1, 2, 3, 4, 5].map(n => <div key={n} style={{ flex: 1, height: 3, background: step >= n ? "#f2c879" : "#e6e1d6" }} />)}
            </div>
            <div style={{ fontSize: 15, color: "#4c5b66", marginTop: 8 }}>Étape {Math.min(step, 5)} sur 5 : {STEP_LABELS[Math.min(step, 7)]}</div>
          </div>
        )}
      </header>
      {/* Bouton flottant WhatsApp — uniquement côté client, pas sur le tableau de bord propriétaire/admin */}
      {mode !== "proprio" && <BoutonWhatsApp />}
      {/* Cible du lien d'évitement « Aller au contenu principal » (voir index.html).
          Placée ici, elle existe sur toutes les pages puisque toutes affichent le Header.
          tabIndex -1 : non atteignable par Tabulation, mais peut recevoir le focus par ancre. */}
      <span id="contenu-principal" tabIndex={-1} />
      </>
    );
  }

  // ── Pied de page légal réutilisable (présent sur toutes les pages publiques) ──
  // origine : la page depuis laquelle on ouvre une page légale, pour y revenir.
  // sticky  : ancre le pied de page tout en bas (nécessite un parent flex-colonne).
  const PiedDePageLegal = ({ origine = "accueil", sticky = false }) => (
    <footer style={{ textAlign:"center", marginTop: sticky ? "auto" : 28, paddingTop:24, fontSize:14, color:"#4c5b66", lineHeight:1.9 }}>
      <nav aria-label="Informations légales" style={{ display:"flex", flexWrap:"wrap", gap:"4px 10px", justifyContent:"center" }}>
        {[
          ["mentions", "Mentions légales"],
          ["confidentialite", "Confidentialité"],
          ["cgu", "CGV / CGU"],
          ["accessibilite", "Accessibilité"],
        ].map(([cle, libelle]) => (
          <button key={cle} onClick={() => { setModeOrigineAvantLegal(origine); setMode(cle); }}
            style={{ background:"none", border:"none", padding:"2px 4px", color:"#1f5f93", fontSize:14, fontFamily:"inherit", cursor:"pointer", textDecoration:"underline" }}>
            {libelle}
          </button>
        ))}
      </nav>
      <div style={{ marginTop:6, fontSize:13, color:"#4c5b66" }}>
        {SOCIETE_NOM} — {SOCIETE_FORME} au capital de {SOCIETE_CAPITAL}<br />
        {SOCIETE_ADRESSE}<br />
        SIRET {SOCIETE_SIRET} · {SOCIETE_RCS}<br />
        {MENTION_TVA}<br />
        Photos d'ambiance. Le matériel fourni est celui de la description.
      </div>
    </footer>
  );

  // ── ÉCRAN DE CHARGEMENT INITIAL ───────────────────────────────────────────
  if (chargementInitial) return (
    <div style={{ fontFamily:"Figtree,sans-serif", background:"#faf7f1", minHeight:"100vh", display:"flex", alignItems:"center", justifyContent:"center" }}>
      <div style={{ textAlign:"center" }}>
        
        <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:22, color:"#0d1a24", fontWeight:400 }}>Chargement...</div>
        <style>{`@keyframes pulse { 0%,100% { opacity:1; } 50% { opacity:.4; } }`}</style>
      </div>
    </div>
  );

  if (erreurChargement) return (
    <div style={{ fontFamily:"Figtree,sans-serif", background:"#faf7f1", minHeight:"100vh", display:"flex", alignItems:"center", justifyContent:"center", padding:24 }}>
      <div style={{ textAlign:"center", maxWidth:340 }}>
        
        <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:22, color:"#b5382c", fontWeight:400, marginBottom:10 }}>Connexion impossible</div>
        <div style={{ fontSize:15, color:"#4c5b66", lineHeight:1.6, marginBottom:16 }}>Impossible de charger les données. Vérifiez votre connexion internet et réessayez.</div>
        <button onClick={() => window.location.reload()} style={{ background:"#2270ab", color:"#fff", border:"none", borderRadius:3, padding:"12px 24px", fontSize:16, fontWeight:700, cursor:"pointer" }}>Réessayer</button>
      </div>
    </div>
  );


  // ── PAGE MAINTENANCE (vue locataires) ─────────────────────────────────────
  // Placée AVANT toutes les pages publiques (accueil, annonce, compte…), sinon
  // celles-ci s'affichent quand même. Restent accessibles : les connexions de
  // gestion, leur « mot de passe oublié » et les pages légales.
  const pagesOuvertesEnMaintenance = ["loginAdmin", "loginProprio", "confidentialite", "cgu", "mentions", "accessibilite"];
  const resetGestion = mode === "resetMdp" && (resetMode === "admin" || resetMode === "proprio");
  if (modeMainenance && !adminConnecte && !proprioConnecte && !resetGestion && !pagesOuvertesEnMaintenance.includes(mode)) return (
    <div style={{ fontFamily:"Figtree,sans-serif", background:"#faf7f1", color:"#0d1a24", minHeight:"100vh", display:"flex", flexDirection:"column" }}>
      <main style={{ flex:1, position:"relative", display:"flex", alignItems:"center", justifyContent:"center", padding:"48px 20px", background:"#0d1a24" }}>
        {annonce.photos.length > 0 && <img src={annonce.photos[PHOTOS_ACCUEIL.nuit] || annonce.photos[0]} alt="" style={{ position:"absolute", inset:0, width:"100%", height:"100%", objectFit:"cover", objectPosition:"55% 0%" }} />}
        <div style={{ position:"relative", background:"#fff", borderTop:"3px solid #f2c879", maxWidth:520, padding:"clamp(28px,5vw,52px)", textAlign:"center" }}>
          <h1 style={{ margin:0, fontFamily:TITRE, fontWeight:400, fontSize:"clamp(30px,5vw,42px)", lineHeight:1.15 }}>My Piscine Privée</h1>
          <p style={{ margin:"18px 0 0", fontSize:18, lineHeight:1.65, whiteSpace:"pre-line" }}>{messageMainenance}</p>
          <div style={{ marginTop:28, paddingTop:24, borderTop:"1px solid #d5dde3" }}>
            <PrevenezMoi voirConfidentialite={() => { setModeOrigineAvantLegal("accueil"); setMode("confidentialite"); }} />
          </div>
        </div>
      </main>
      {/* Aucun lien visible vers la gestion : l'accès se fait par l'URL secrète
          (HASH_ACCES_PROPRIO / HASH_ACCES_ADMIN), qui fonctionne aussi ici. */}
      <div style={{ padding:"0 20px 28px" }}><PiedDePageLegal origine="accueil" /></div>
    </div>
  );

  // Annonce fermée : la gestion connectée garde les boutons de réservation, pour
  // voir le parcours d'un client. Les visiteurs, eux, ne les voient pas.
  const annonceVue = adminConnecte || proprioConnecte ? { ...annonce, ouvert: true } : annonce;

  // ── PAGE ANNONCE PUBLIQUE ────────────────────────────────────────────────
  if (mode === "annonce") return (
    <div style={{ fontFamily:"Figtree,sans-serif", background:"#fff", minHeight:"100vh" }}>
      <Header showSteps={false}/>
      <PageAnnonce annonce={annonceVue} reserver={() => { setMode("locataire"); setStep(1); }} retour={() => setMode("accueil")} ouvrirPhoto={setPhotoPleinEcran} />
      {photoPleinEcran !== null && annonce.photos[photoPleinEcran] && <FenetrePhoto photos={annonce.photos} index={photoPleinEcran} changer={setPhotoPleinEcran} />}
      <div style={{ padding:"0 20px 40px" }}><PiedDePageLegal origine="annonce" /></div>
    </div>
  );

  // ── PAGES LÉGALES (Politique de confidentialité & CGU) ───────────────────
  if (mode === "confidentialite" || mode === "cgu" || mode === "mentions" || mode === "accessibilite") {
    const pagesLegales = {
      confidentialite: ["Politique de confidentialité", POLITIQUE_CONFIDENTIALITE],
      cgu: ["Conditions générales de vente et d'utilisation", CGU_TEXTE],
      mentions: ["Mentions légales", MENTIONS_LEGALES],
      accessibilite: ["Déclaration d'accessibilité", DECLARATION_ACCESSIBILITE],
    };
    const [titreLegal, texteLegal] = pagesLegales[mode];
    return (
      <div style={{ fontFamily: "Figtree,sans-serif", background: "#faf7f1", minHeight: "100vh" }}>
        <Header showSteps={false} />
        <main style={{ padding:"28px 20px 48px", maxWidth:760, margin:"0 auto" }}>
          <div style={card}>
            <h1 style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:24, color:"#0d1a24", fontWeight:400, marginBottom:14, marginTop:0 }}>
              {titreLegal}
            </h1>
            {/* tabIndex 0 : la zone défilante doit rester atteignable au clavier */}
            <div tabIndex={0} style={{ background:"#f4f8fb", borderRadius:3, padding:"14px 16px", fontSize:15, color:"#0d1a24", lineHeight:1.7, whiteSpace:"pre-line", border:"1px solid #d5dde3", maxHeight:480, overflowY:"auto" }}>
              {texteLegal}
            </div>
            {/* Navigation entre les pages légales */}
            <nav aria-label="Autres pages légales" style={{ display:"flex", flexWrap:"wrap", gap:8, marginTop:14 }}>
              {Object.entries(pagesLegales).filter(([k]) => k !== mode).map(([k, [titre]]) => (
                <button key={k} onClick={() => setMode(k)}
                  style={{ padding:"7px 14px", borderRadius:3, background:"#fff", color:"#1f5f93", border:"1px solid #d5dde3", fontWeight:600, fontSize:14, cursor:"pointer" }}>
                  {titre}
                </button>
              ))}
            </nav>
          </div>
          <button style={btnS} onClick={() => setMode(modeOrigineAvantLegal)}>← Retour</button>
        </main>
      </div>
    );
  }

  // ── PAGE ACCUEIL ──────────────────────────────────────────────────────────
  if (mode === "accueil") {
    const prochaine = compteConnecte
      ? reservations.filter(r => r.email?.toLowerCase() === compteConnecte.toLowerCase() && r.date >= today() && r.statut !== "annulee" && r.statut !== "refusee").sort((a,b) => a.date.localeCompare(b.date))[0]
      : null;
    // Réservation en cours maintenant (session active)
    const heureNow = new Date().getHours() + new Date().getMinutes() / 60;
    const sessionEnCours = compteConnecte
      ? reservations.find(r =>
          r.email?.toLowerCase() === compteConnecte.toLowerCase() &&
          r.date === today() &&
          r.statut === "acceptee" &&
          estPayee(r) &&
          parseFloat(r.heureDebut) <= heureNow &&
          parseFloat(r.heureFin) > heureNow
        )
      : null;
    const bandeaux = (
      <>
        {verifEmailResultat && (
          <div style={{
            background: verifEmailResultat === "ok" ? "#eaf4ee" : "#faeeec",
            border: `1px solid ${verifEmailResultat === "ok" ? "#7fd6a2" : "#b5382c"}`,
            borderRadius: 3, padding: "14px 16px", marginBottom: 14, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
            <div style={{ fontSize: 16, color: verifEmailResultat === "ok" ? "#2f7d56" : "#a8322a", lineHeight: 1.5 }}>
              {verifEmailResultat === "ok"
                ? <><strong>Email confirmé !</strong> Votre adresse est bien vérifiée, votre compte est prêt.</>
                : verifEmailResultat === "expire"
                ? <><strong>Lien expiré.</strong> Connectez-vous et renvoyez un email de confirmation depuis votre espace.</>
                : <><strong>Lien invalide.</strong> Il a peut-être déjà été utilisé. Connectez-vous pour vérifier l'état de votre compte.</>}
            </div>
            <button onClick={() => setVerifEmailResultat(null)} style={{ background: "transparent", border: "none", color: verifEmailResultat === "ok" ? "#2f7d56" : "#a8322a", fontSize: 22, cursor: "pointer", fontWeight: 700, flexShrink: 0 }}>✕</button>
          </div>
        )}
        {retourPaiement && (
          <div style={{ background: "#e9f1f7", border: "1px solid #2f7fb8", borderRadius: 3, padding: "14px 16px", marginBottom: 14, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
            <div style={{ fontSize: 16, color: "#1f5f93", lineHeight: 1.5 }}>
              <strong>Paiement bien reçu !</strong> Votre réservation{retourPaiement.ref ? ` ${retourPaiement.ref}` : ""} est définitivement confirmée. Un récapitulatif est disponible dans « Mon compte ».
            </div>
            <button onClick={() => setRetourPaiement(null)} style={{ background: "transparent", border: "none", color: "#1f5f93", fontSize: 22, cursor: "pointer", fontWeight: 700, flexShrink: 0 }}>✕</button>
          </div>
        )}
      </>
    );
    if (!compteConnecte) return (
      <div style={{ fontFamily: "Figtree,sans-serif", background: "#fbf5ea", minHeight: "100vh" }}>
        <Header showSteps={false} />
        <AccueilVisiteur annonce={annonceVue} reserver={() => { setMode("locataire"); setStep(1); }} voirAnnonce={() => setMode("annonce")} voirConfidentialite={() => { setModeOrigineAvantLegal("accueil"); setMode("confidentialite"); }}
          bandeaux={(verifEmailResultat || retourPaiement) && <div style={{ maxWidth: 760, margin: "0 auto", padding: "20px 20px 6px" }}>{bandeaux}</div>} />
        <div style={{ padding: "0 20px 40px" }}>
          <div style={{ maxWidth: 520, margin: "0 auto" }}><BanniereInstallation /></div>
          <PiedDePageLegal origine="accueil" />
        </div>
      </div>
    );
    return (
    <div style={{ fontFamily: "Figtree,sans-serif", background: "#faf7f1", minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      <Header showSteps={false} />
      <div style={{ padding: "28px 20px 48px", width: "100%", boxSizing: "border-box", maxWidth: 760, margin: "0 auto", flex: 1, display: "flex", flexDirection: "column" }}>
        {bandeaux}
        {compteConnecte && annonce.photos.length > 0 && <img src={annonce.photos[PHOTOS_ACCUEIL.nuit] || annonce.photos[0]} alt="La piscine éclairée à la tombée de la nuit" style={{ display: "block", width: "100%", height: "clamp(200px,38vw,320px)", objectFit: "cover", borderRadius: 3, marginBottom: 18 }} />}
        <div style={{ ...card, textAlign: "center" }}>
          {compteConnecte ? (
            // ── Accueil locataire connecté ──
            <>
              
              <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize: 28, fontWeight: 400, color: "#0d1a24", marginBottom: 4 }}>
                Bonjour {comptes[compteConnecte]?.prenom} !
              </div>
              {/* Rappel de vérification tant que l'email n'est pas confirmé : c'est
                  ce qui alerte un client ayant saisi une adresse erronée. */}
              {comptes[compteConnecte] && comptes[compteConnecte].emailVerifie === false && (
                <div style={{ background: "#fbf5ea", border: "1px solid #e2b55c", borderRadius: 3, padding: "12px 14px", margin: "10px 0", textAlign: "left" }}>
                  <div style={{ fontWeight: 700, color: "#77500f", fontSize: 15, marginBottom: 4 }}>Vérifiez votre adresse email</div>
                  <div style={{ fontSize: 14, color: "#77500f", lineHeight: 1.5, marginBottom: 8 }}>
                    Un email de confirmation a été envoyé à <strong>{compteConnecte}</strong>. Cliquez sur le lien qu'il contient. Si vous ne l'avez pas reçu, vérifiez vos spams ou renvoyez-le.
                  </div>
                  <button onClick={async () => {
                    try {
                      const rep = await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ action: 'renvoyer-verification', email: compteConnecte }) });
                      if (rep.ok) alert("Email de confirmation renvoyé. Pensez à vérifier vos spams.");
                      else alert("Impossible de renvoyer l'email pour le moment.");
                    } catch { alert("Erreur réseau."); }
                  }} style={{ padding: "6px 14px", borderRadius: 3, background: "#fff", color: "#77500f", border: "1px solid #e2b55c", fontWeight: 700, fontSize: 14, cursor: "pointer" }}>
                    Renvoyer l'email de confirmation
                  </button>
                </div>
              )}
              {sessionEnCours ? (
                // Session active en ce moment
                <div style={{ background: "#2270ab", borderRadius: 3, padding: "16px", margin: "12px 0", color: "#fff" }}>
                  <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 4 }}>Session en cours !</div>
                  <div style={{ fontSize: 15, opacity: 0.9, marginBottom: 12 }}>{sessionEnCours.ref} · {padH(sessionEnCours.heureDebut)} → {padH(sessionEnCours.heureFin)}</div>
                  {!sessionEnCours.edlEntreeFait ? (
                    <button onClick={() => { setReservation(sessionEnCours); setMode("edlEntree"); }}
                      style={{ width: "100%", padding: "11px", borderRadius: 3, background: "#fff", color: "#1f5f93", border: "none", fontWeight: 700, fontSize: 16, cursor: "pointer" }}>
                      Faire l'état des lieux d'entrée
                    </button>
                  ) : !sessionEnCours.edlSortieFait ? (
                    sortieAutorisee(sessionEnCours) ? (
                      <button onClick={() => { setReservation(sessionEnCours); setMode("edlSortie"); }}
                        style={{ width: "100%", padding: "11px", borderRadius: 3, background: "#fff", color: "#1f5f93", border: "none", fontWeight: 700, fontSize: 16, cursor: "pointer" }}>
                        Faire l'état des lieux de sortie
                      </button>
                    ) : (
                      // Avant les 30 dernières minutes, la sortie n'a pas de sens :
                      // le locataire profite encore de la piscine.
                      <div style={{ background: "rgba(255,255,255,.2)", borderRadius: 3, padding: "11px", textAlign: "center", fontSize: 15, lineHeight: 1.5 }}>
                        L'état des lieux de sortie sera accessible à partir de <strong>{padH(parseFloat(sessionEnCours.heureFin) - 0.5)}</strong><br />
                        <span style={{ fontSize: 14, opacity: 0.9 }}>Profitez bien de votre session !</span>
                      </div>
                    )
                  ) : (
                    <div style={{ background: "rgba(255,255,255,.2)", borderRadius: 3, padding: "10px", textAlign: "center", fontSize: 15 }}>
                      États des lieux complétés
                    </div>
                  )}
                </div>
              ) : prochaine ? (
                <div style={{ background: prochaine.statut === "acceptee" ? "#e9f1f7" : "#fbf5ea", border: `1px solid ${prochaine.statut === "acceptee" ? "#2f7fb8" : "#e2b55c"}`, borderRadius: 3, padding: "12px 14px", margin: "14px 0", textAlign: "left" }}>
                  <div style={{ fontSize: 14, color: "#4c5b66", marginBottom: 4 }}>
                    {prochaine.statut === "acceptee" ? "Prochaine réservation confirmée" : "Demande en attente de validation"}
                  </div>
                  <div style={{ fontWeight: 700, color: "#1f5f93", fontSize: 16 }}>{prochaine.ref}</div>
                  <div style={{ fontSize: 15, color: "#0d1a24" }}>{prochaine.date} · {padH(prochaine.heureDebut)} → {padH(prochaine.heureFin)}</div>
                  <div style={{ fontSize: 14, color: "#4c5b66", marginTop: 4 }}>{prochaine.adultes} adulte{prochaine.adultes > 1 ? "s" : ""}{prochaine.enfants12 > 0 ? ` + ${prochaine.enfants12} enfant` : ""} · {formatEur(prochaine.totalGeneral || prochaine.prix)}</div>
                </div>
              ) : (
                <div style={{ color: "#4c5b66", fontSize: 15, margin: "12px 0" }}>Vous n'avez pas de réservation à venir.</div>
              )}
              <BanniereInstallation />
              <button style={{ ...btnP, marginBottom: 10 }} onClick={() => setMode("annonce")}>Réserver un créneau</button>
              <button style={{ ...btnS }} onClick={() => setMode("compte")}>Mes réservations</button>
              <button style={{ ...btnS, marginTop: 10, color: "#a8322a", borderColor: "#a8322a", fontSize: 14, padding: "8px 20px" }} onClick={deconnecter}>
                Déconnexion
              </button>
            </>
          ) : null}
          {/* Accès gestion : invisibles pour les visiteurs et les clients.
              N'apparaissent que lorsque la propriétaire ou l'admin est déjà connecté(e)
              (connexion via l'URL secrète, voir HASH_ACCES_PROPRIO / HASH_ACCES_ADMIN). */}
          {(proprioConnecte || adminConnecte) && (
            <div style={{ marginTop: 16, paddingTop: 12, borderTop: "1px solid #d5dde3", display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
              <button style={{ background:"none", border:"1px solid #d5dde3", borderRadius:3, padding:"6px 14px", fontSize:14, color:"#1f5f93", cursor:"pointer" }} onClick={() => setMode("proprio")}>Je suis la propriétaire</button>
              <button style={{ background:"none", border:"1px solid #ddd", borderRadius:3, padding:"6px 14px", fontSize:13, color:"#6b7780", cursor:"pointer" }} onClick={() => setMode(adminConnecte ? "proprio" : "loginAdmin")}>Admin</button>
            </div>
          )}
        </div>
        {(proprioConnecte || adminConnecte) && (
          <div style={card}>
            <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 21, color: "#0d1a24", marginBottom: 4, fontWeight: 400 }}>Infos pratiques</div>
            <div style={{ fontSize: 13, color: "#6b7780", marginBottom: 10 }}>Visible uniquement par vous, aide-mémoire</div>
            {[["", "Piscine privée", "Accès exclusif pendant votre créneau"], ["", "Tarifs", "9 €/pers/h · -50% enfants 3–11 ans · gratuit -3 ans"], ["", "Créneaux", "Choisissez librement vos horaires"], ["", "Nettoyage", "1h de battement automatique entre chaque location"]].map(([icon, title, desc]) => (
              <div key={title} style={{ display: "flex", gap: 10, marginBottom: 10, alignItems: "flex-start" }}>
                <span style={{ fontSize: 24 }}>{icon}</span>
                <div><div style={{ fontWeight: 600, fontSize: 15, color: "#0d1a24" }}>{title}</div><div style={{ fontSize: 14, color: "#4c5b66" }}>{desc}</div></div>
              </div>
            ))}
          </div>
        )}
        {/* Pied de page légal — obligations d'information (LCEN, RGPD, accessibilité). */}
        <PiedDePageLegal origine="accueil" sticky />
      </div>
    </div>
  );
  }

  // ── PAGE AUTH ─────────────────────────────────────────────────────────────
  if (mode === "auth") {
    // Honeypot : champ caché, les robots le remplissent, les humains non
    const honeypotStyle = { position:"absolute", left:"-9999px", opacity:0, height:0, overflow:"hidden" };
    const champOeil = (key, val, onChange, placeholder, onEnter) => (
      <div style={{ position:"relative" }}>
        <input style={{ ...inp, paddingRight:42 }} type={showMdp[key] ? "text" : "password"} value={val} onChange={onChange} placeholder={placeholder || "••••••••"} autoComplete="new-password"
          onKeyDown={e => { if (e.key === "Enter" && onEnter) onEnter(); }} />
        <button type="button" onClick={()=>setShowMdp(p=>({...p,[key]:!p[key]}))}
          style={{ position:"absolute", right:10, top:"50%", transform:"translateY(-50%)", background:"none", border:"none", cursor:"pointer", fontSize:22, color:"#4c5b66", padding:2 }}>
          {showMdp[key] ? "🙈" : "👁️"}
        </button>
      </div>
    );
    return (
    <div style={{ fontFamily:"Figtree,sans-serif", background:"#faf7f1", minHeight:"100vh" }}>
      <Header showSteps={false} />
      <div style={{ padding:"16px 16px 40px", maxWidth:480, margin:"0 auto" }}>
        <div style={{ display:"flex", gap:0, marginBottom:14, background:"#eef3f7", borderRadius:3, padding:4 }}>
          {[["login","Se connecter"],["register","Créer un compte"]].map(([v,label]) => (
            <button key={v} onClick={()=>{setAuthMode(v);setAuthErreur("");}} style={{ flex:1, padding:"9px", borderRadius:3, border:"none", background:authMode===v?"#2270ab":"transparent", color:authMode===v?"#fff":"#1f5f93", fontWeight:700, fontSize:15, cursor:"pointer" }}>{label}</button>
          ))}
        </div>
        <div style={card}>

          {/* ── INSCRIPTION ── */}
          {authMode === "register" && (<>
            <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:10, marginBottom:10 }}>
              <div><label style={lbl}>Prénom *</label><input style={inp} value={authForm.prenom} onChange={e=>setAuthForm(f=>({...f,prenom:e.target.value}))}/></div>
              <div><label style={lbl}>Nom *</label><input style={inp} value={authForm.nom} onChange={e=>setAuthForm(f=>({...f,nom:e.target.value}))}/></div>
            </div>
            <div style={{ marginBottom:10 }}><label style={lbl}>Téléphone *</label><input style={inp} type="tel" value={authForm.telephone} onChange={e=>setAuthForm(f=>({...f,telephone:e.target.value}))}/></div>
            <div style={{ marginBottom:10 }}><label style={lbl}>Adresse *</label><input style={inp} placeholder="N° et nom de rue" value={authForm.adresse||""} onChange={e=>setAuthForm(f=>({...f,adresse:e.target.value}))}/></div>
            <div style={{ display:"grid", gridTemplateColumns:"1fr 2fr", gap:10, marginBottom:10 }}>
              <div><label style={lbl}>Code postal *</label><input style={inp} placeholder="49000" maxLength={5} value={authForm.codePostal||""} onChange={e=>setAuthForm(f=>({...f,codePostal:e.target.value.replace(/\D/g,"")}))} /></div>
              <div><label style={lbl}>Ville *</label><input style={inp} placeholder="Angers" value={authForm.ville||""} onChange={e=>setAuthForm(f=>({...f,ville:e.target.value}))}/></div>
            </div>
          </>)}

          {/* Email + détection compte existant */}
          <div style={{ marginBottom:10 }}>
            <label style={lbl}>Email *</label>
            <input style={inp} type="email" value={authForm.email}
              onChange={e=>{
                setAuthForm(f=>({...f,email:e.target.value}));
                setAuthErreur(""); setInscriptionConnue(null);
              }}
              onBlur={async e=>{
                // Détecter si l'email existe déjà (lors de l'inscription)
                const val = e.target.value.trim().toLowerCase();
                if (authMode==="register" && await compteExiste(val)) setInscriptionConnue(val);
              }}/>
          </div>

          {/* Détection compte existant → proposition de connexion */}
          {authMode === "register" && inscriptionConnue && inscriptionConnue === authForm.email.trim().toLowerCase() && (
            <div style={{ background:"#fbf5ea", border:"1px solid #e2b55c", borderRadius:3, padding:"12px 14px", marginBottom:12 }}>
              <div style={{ fontWeight:700, color:"#77500f", fontSize:15, marginBottom:6 }}>Vous avez déjà un compte !</div>
              <div style={{ fontSize:14, color:"#4c5b66", marginBottom:10 }}>Un compte existe pour <strong>{authForm.email}</strong>. Connectez-vous pour retrouver toutes vos réservations.</div>
              <button onClick={()=>{setAuthMode("login");setAuthErreur("");}}
                style={{ width:"100%", padding:"10px", borderRadius:3, background:"#2270ab", color:"#fff", border:"none", fontWeight:700, fontSize:15, cursor:"pointer" }}>
                → Se connecter à mon compte
              </button>
            </div>
          )}

          {/* Mot de passe */}
          <div style={{ marginBottom:10 }}>
            <label style={lbl}>Mot de passe {authMode==="register" ? "* (8 caractères min.)" : ""}</label>
            {champOeil("login", authForm.motdepasse, e=>setAuthForm(f=>({...f,motdepasse:e.target.value})), undefined, authMode === "login" ? connecter : undefined)}
          </div>

          {/* Confirmation mot de passe — en dessous, pas à côté */}
          {authMode === "register" && (
            <div style={{ marginBottom:14 }}>
              <label style={lbl}>Confirmer le mot de passe *</label>
              {champOeil("mdp2", authForm.motdepasse2, e=>setAuthForm(f=>({...f,motdepasse2:e.target.value})))}
              {authForm.motdepasse2 && authForm.motdepasse !== authForm.motdepasse2 && (
                <div style={{ color:"#b5382c", fontSize:14, marginTop:4 }}>Les mots de passe ne correspondent pas</div>
              )}
              {authForm.motdepasse2 && authForm.motdepasse === authForm.motdepasse2 && authForm.motdepasse.length >= 8 && (
                <div style={{ color:"#2f7fb8", fontSize:14, marginTop:4 }}>Mots de passe identiques</div>
              )}
            </div>
          )}

          {/* Honeypot anti-robot (champ invisible) */}
          {authMode === "register" && (
            <div style={honeypotStyle} aria-hidden="true">
              <input tabIndex={-1} autoComplete="off" value={authForm._hp||""} onChange={e=>setAuthForm(f=>({...f,_hp:e.target.value}))} />
            </div>
          )}

          {/* CGU */}
          {authMode === "register" && (
            <label style={{ display:"flex", alignItems:"flex-start", gap:8, marginBottom:14, cursor:"pointer" }}>
              <input type="checkbox" checked={authForm.cguAcceptees||false} onChange={e=>setAuthForm(f=>({...f,cguAcceptees:e.target.checked}))} style={{ marginTop:3, width:16, height:16, accentColor:"#2270ab", flexShrink:0 }}/>
              <span style={{ fontSize:14, color:"#4c5b66", lineHeight:1.6 }}>
                J'accepte les{" "}
                <span onClick={e=>{e.preventDefault();e.stopPropagation();setModeOrigineAvantLegal("auth");setMode("cgu");}} style={{ color:"#1f5f93", fontWeight:600, textDecoration:"underline", cursor:"pointer" }}>CGU</span>
                {" "}et la{" "}
                <span onClick={e=>{e.preventDefault();e.stopPropagation();setModeOrigineAvantLegal("auth");setMode("confidentialite");}} style={{ color:"#1f5f93", fontWeight:600, textDecoration:"underline", cursor:"pointer" }}>politique de confidentialité</span>
              </span>
            </label>
          )}

          {authErreur && <div style={{ color:"#b5382c", fontSize:15, marginBottom:10, padding:"8px 10px", background:"#faeeec", borderRadius:3 }}>{authErreur}</div>}
          {authMode==="login" && estBloque("locataire") && (
            <div style={{ background:"#fbf5ea", border:"1px solid #e2b55c", borderRadius:3, padding:"10px 12px", fontSize:15, color:"#77500f", marginBottom:10 }}>
              Compte bloqué encore {tempsRestant("locataire")} min. Utilisez « Mot de passe oublié ».
            </div>
          )}
          <button
            style={{ ...btnP, opacity:(authMode==="register"&&(!authForm.cguAcceptees||authForm._hp))||(authMode==="login"&&estBloque("locataire"))?.4:1 }}
            disabled={(authMode==="register"&&(!authForm.cguAcceptees||!!authForm._hp))||(authMode==="login"&&estBloque("locataire"))}
            onClick={authMode==="login" ? connecter : inscrire}>
            {authMode==="login" ? "Se connecter" : "Créer mon compte"}
          </button>
          {authMode==="login" && (
            <button onClick={()=>{setResetEmail(authForm.email||"");ouvrirReset("locataire");}}
              style={{ background:"none", border:"none", color:"#4c5b66", fontSize:15, cursor:"pointer", textDecoration:"underline", width:"100%", marginTop:8 }}>
              Mot de passe oublié ?
            </button>
          )}
        </div>
        <button style={btnS} onClick={()=>setMode("accueil")}>← Accueil</button>
        <PiedDePageLegal origine="auth" />
      </div>
    </div>
    );
  }
  // ── PAGE COMPTE LOCATAIRE ─────────────────────────────────────────────────
  if (mode === "compte") {
    const compte = comptes[compteConnecte];
    const aujourdhuiCompte = today();
    // Même classement que côté propriétaire, pour que le client s'y retrouve
    const categorieResa = r => {
      const st = r.statut || "acceptee";
      if (st === "en_attente") return "attente";
      if (st === "refusee" || st === "annulee") return "autres";
      return r.date >= aujourdhuiCompte ? "avenir" : "passees";
    };
    const mesResToutes = reservations.filter(r => r.email && r.email.toLowerCase() === (compteConnecte || "").toLowerCase());
    const parCat = { attente: [], avenir: [], passees: [], autres: [] };
    mesResToutes.forEach(r => parCat[categorieResa(r)].push(r));

    const ongletsClient = [
      ["attente", "En attente", parCat.attente.length],
      ["avenir", "À venir", parCat.avenir.length],
      ["passees", "Passées", parCat.passees.length],
      ["autres", "Autres", parCat.autres.length],
    ];
    // À l'ouverture, on montre la première catégorie non vide en partant des
    // plus utiles : ce qui arrive bientôt, puis ce qui attend une réponse.
    const filtreEffectif = parCat[filtreMesResas].length > 0
      ? filtreMesResas
      : (["avenir", "attente", "passees", "autres"].find(c => parCat[c].length > 0) || "avenir");

    const decroissant = filtreEffectif === "passees" || filtreEffectif === "autres";
    const mesRes = [...parCat[filtreEffectif]].sort((a, b) => {
      const c = a.date.localeCompare(b.date);
      if (c !== 0) return decroissant ? -c : c;
      return (a.heureDebut || 0) - (b.heureDebut || 0);
    });
    const messageVideClient = {
      attente: "Aucune demande en attente de réponse.",
      avenir: "Aucune réservation à venir. À bientôt à la piscine ! ",
      passees: "Aucune réservation passée.",
      autres: "Aucune réservation refusée ou annulée.",
    }[filtreEffectif];
    return (
      <div style={{ fontFamily: "Figtree,sans-serif", background: "#faf7f1", minHeight: "100vh" }}>
        <Header showSteps={false} />
        <div style={{ padding:"28px 20px 48px", maxWidth:760, margin:"0 auto" }}>
          <button onClick={() => setMode("accueil")}
            style={{ display:"flex", alignItems:"center", gap:6, background:"none", border:"none", color:"#1f5f93", fontWeight:600, fontSize:16, cursor:"pointer", marginBottom:14, padding:0 }}>
            ← Retour à l'accueil
          </button>
          <div style={card}>
            <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 22, color: "#0d1a24", fontWeight: 400, marginBottom: 12 }}>Mon compte</div>
            <div style={{ fontSize: 16, color: "#0d1a24", lineHeight: 2 }}>
              <strong>{compte?.prenom} {compte?.nom}</strong><br />
              {compte?.email}<br />
              {compte?.telephone}<br />
              {compte?.adresse && <>{compte.adresse}<br /></>}
              {(compte?.codePostal || compte?.ville) && <span style={{color:"#4c5b66"}}>{compte?.codePostal} {compte?.ville}</span>}
            </div>
          </div>
          <div style={card}>
            <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 22, color: "#0d1a24", fontWeight: 400, marginBottom: 12 }}>Mes réservations</div>
            {mesResToutes.length > 0 && (
              <div role="tablist" aria-label="Filtrer mes réservations" style={{ display:"flex", flexWrap:"wrap", gap:7, marginBottom:14 }}>
                {ongletsClient.map(([cle, libelle, nombre]) => {
                  const actif = filtreEffectif === cle;
                  return (
                    <button key={cle} role="tab" aria-selected={actif} onClick={() => setFiltreMesResas(cle)}
                      style={{ padding:"6px 14px", borderRadius:3, fontSize:14, fontWeight:700, cursor:"pointer",
                        border:`1px solid ${actif ? "#1f5f93" : "#d5dde3"}`,
                        background: actif ? "#2270ab" : "#fff",
                        color: actif ? "#fff" : "#1f5f93",
                        opacity: nombre === 0 && !actif ? 0.5 : 1 }}>
                      {libelle} <span style={{ fontSize:13, opacity:.8 }}>({nombre})</span>
                    </button>
                  );
                })}
              </div>
            )}
            {mesResToutes.length === 0 ? (
              <div style={{ color: "#4c5b66", fontSize: 16, textAlign: "center", padding: "16px 0" }}>Aucune réservation pour l'instant.</div>
            ) : mesRes.length === 0 ? (
              <div style={{ color: "#4c5b66", fontSize: 16, textAlign: "center", padding: "20px 0" }}>{messageVideClient}</div>
            ) : mesRes.map(r => {
              const noteP = notesLocataires[r.ref];
              const showFacture = factureOuverte === r.ref;
              const extrasRes = extras.filter(e => r.extrasChoisis?.[e.id]);
              return (
                <div key={r.ref} style={{ background: "#f4f8fb", borderRadius: 3, padding: "12px 14px", marginBottom: 10, border: "1px solid #d5dde3" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                    <div>
                      <div style={{ fontWeight: 700, color: "#1f5f93", fontSize: 15 }}>{r.ref}</div>
                      <div style={{ fontSize: 14, color: "#4c5b66" }}>{r.date} · {padH(r.heureDebut ?? parseInt(r.heureDebut))} → {padH(r.heureFin ?? parseInt(r.heureFin))}</div>
                      <div style={{ fontSize: 14, color: "#4c5b66" }}>{r.adultes} adulte{r.adultes > 1 ? "s" : ""}{r.enfants12 > 0 ? ` + ${r.enfants12} enfant` : ""} · {formatEur(r.totalGeneral || r.prix)}</div>
                    </div>
                    <div style={{ display:"flex", flexDirection:"column", alignItems:"flex-end", gap:4 }}>
                      {/* Badge statut validation */}
                      {(() => {
                        const s = r.statut || "en_attente";
                        const cfg = {
                          en_attente: { bg:"#fbf5ea", color:"#77500f", border:"#e2b55c", label:"En attente" },
                          acceptee:   { bg:"#e9f1f7", color:"#1f5f93", border:"#2f7fb8", label:"Confirmée" },
                          refusee:    { bg:"#faeeec", color:"#a8322a", border:"#b5382c", label:"✗ Non acceptée" },
                          annulee:    { bg:"#f5f5f5", color:"#5c6a75",    border:"#ccc",    label:"Annulée" },
                        }[s] || { bg:"#f4f8fb", color:"#1f5f93", border:"#d5dde3", label:"—" };
                        return (
                          <span style={{ fontSize:13, padding:"3px 9px", borderRadius:3, background:cfg.bg, color:cfg.color, border:`1px solid ${cfg.border}`, fontWeight:700 }}>
                            {cfg.label}
                          </span>
                        );
                      })()}
                      {/* Badge à venir / passée */}
                      <span style={{ fontSize:13, padding:"3px 8px", borderRadius:3, background: r.date >= today() ? "#f4f8fb" : "#f0f0f0", color: r.date >= today() ? "#1f5f93" : "#5c6a75", fontWeight:600 }}>
                        {r.date >= today() ? "À venir" : "Passée"}
                      </span>
                    </div>
                  </div>

                  {/* Message contextuel selon statut */}
                  {r.statut === "en_attente" && (
                    <div style={{ marginTop:10, background:"#fbf5ea", borderRadius:3, padding:"9px 12px", fontSize:14, color:"#77500f", lineHeight:1.5 }}>
                      Votre demande est en attente de validation par le propriétaire. Vous recevrez un email dès qu'elle sera traitée.
                    </div>
                  )}
                  {/* Paiement en attente après acceptation */}
                  {r.statut === "acceptee" && r.paiement && r.paiement.statut !== "paye" && r.paiement.url && (
                    <div style={{ marginTop:10, background:"#f4f8fb", border:"1px solid #2f7fb8", borderRadius:3, padding:"12px", fontSize:14, color:"#1f5f93", lineHeight:1.5 }}>
                      <strong>Dernière étape :</strong> réglez {formatEur(r.paiement.montant)} pour confirmer définitivement votre réservation.
                      {r.modePaiement === "especes" && (
                        <div style={{ marginTop:4, color:"#4c5b66" }}>
                          Acompte de 20% — le solde de {formatEur((r.totalGeneral || r.prix || 0) - r.paiement.montant)} sera à régler en espèces sur place.
                        </div>
                      )}
                      <a href={r.paiement.url} target="_blank" rel="noopener noreferrer"
                        style={{ display:"block", textAlign:"center", background:"#2270ab", color:"#fff", textDecoration:"none", fontWeight:700, fontSize:15, padding:"10px 0", borderRadius:3, marginTop:8 }}>
                        Payer {formatEur(r.paiement.montant)} en ligne
                      </a>
                      <div style={{ marginTop:8, background:"#fbf5ea", borderRadius:3, padding:"8px 10px", color:"#77500f", fontSize:13 }}>
                        Créneau non garanti tant que le paiement n'est pas reçu — le premier qui règle l'obtient.
                      </div>
                    </div>
                  )}
                  {/* Paiement effectué */}
                  {r.paiement?.statut === "paye" && (
                    <div style={{ marginTop:10, background:"#e9f1f7", border:"1px solid #2f7fb8", borderRadius:3, padding:"9px 12px", fontSize:14, color:"#1f5f93", lineHeight:1.5 }}>
                      Paiement de <strong>{formatEur(r.paiement.montantPaye || r.paiement.montant)}</strong> bien reçu{r.paiement.datePaiement ? ` le ${new Date(r.paiement.datePaiement).toLocaleDateString("fr-FR")}` : ""}.
                      {r.modePaiement === "especes" && (
                        <> Solde de {formatEur((r.totalGeneral || r.prix || 0) - (r.paiement.montantPaye || r.paiement.montant))} à régler en espèces sur place.</>
                      )}
                    </div>
                  )}
                  {r.statut === "refusee" && (
                    <div style={{ marginTop:10, background:"#faeeec", borderRadius:3, padding:"9px 12px", fontSize:14, color:"#a8322a", lineHeight:1.5 }}>
                      Le propriétaire n'a pas pu accepter votre demande.{r.motifRefus ? ` Motif : "${r.motifRefus}"` : ""} Vous serez remboursé(e) intégralement.
                    </div>
                  )}
                  {r.statut === "annulee" && (
                    <div style={{ marginTop:10, background:"#f5f5f5", borderRadius:3, padding:"9px 12px", fontSize:14, color:"#5c6a75", lineHeight:1.5 }}>
                      Réservation annulée.{r.motifAnnulation ? ` Motif : "${r.motifAnnulation}"` : ""}
                      {(r.montantRembourse > 0 || r.montantRetenu > 0) && (
                        <div style={{ marginTop:4 }}>
                          {r.montantRetenu > 0
                            ? <>Retenu : <strong>{formatEur(r.montantRetenu)}</strong> · Remboursé : <strong>{formatEur(r.montantRembourse)}</strong></>
                            : <>Remboursement intégral : <strong>{formatEur(r.montantRembourse)}</strong></>
                          }
                        </div>
                      )}
                    </div>
                  )}

                  {/* Bouton annulation locataire — uniquement si statut en_attente ou acceptee et pas encore commencée */}
                  {(r.statut === "en_attente" || r.statut === "acceptee") && (() => {
                    const pen = calculerPenalite(r);
                    if (pen.impossible) return null;
                    return annulLocRef === r.ref ? (
                      <div style={{ marginTop:10, background:"#faeeec", border:"1px solid #b5382c", borderRadius:3, padding:"12px 14px" }}>
                        <div style={{ fontWeight:700, color:"#a8322a", fontSize:15, marginBottom:6 }}>Confirmer l'annulation</div>
                        <div style={{ fontSize:14, color:"#a8322a", background:"#faeeec", borderRadius:3, padding:"8px 10px", marginBottom:10, lineHeight:1.6 }}>
                          {pen.label}<br/>
                          {pen.taux > 0
                            ? <>Montant retenu : <strong>{formatEur(pen.retenu)}</strong> · Remboursé : <strong>{formatEur(pen.rembourse)}</strong></>
                            : <strong>{pen.paye > 0 ? "Vous serez remboursé(e) intégralement." : "Rien n'a été prélevé."}</strong>
                          }
                        </div>
                        {annulLocErreur && <div role="alert" style={{ fontSize:14, color:"#a8322a", fontWeight:700, marginBottom:10 }}>{annulLocErreur}</div>}
                        <label style={{ fontSize:14, color:"#4c5b66", marginBottom:6, display:"block" }}>Motif (optionnel)</label>
                        <input value={annulLocMotif} onChange={e=>setAnnulLocMotif(e.target.value)}
                          style={{ width:"100%", padding:"9px 10px", borderRadius:3, border:"1px solid #FFb0b0", fontSize:15, marginBottom:10, boxSizing:"border-box" }}
                          placeholder="Raison de l'annulation..."/>
                        <div style={{ display:"flex", gap:8 }}>
                          <button disabled={annulLocEnCours} onClick={()=>annulerParLocataire(r.ref)}
                            style={{ flex:1, padding:"10px", borderRadius:3, background:"#b5382c", color:"#fff", border:"none", fontWeight:700, fontSize:15, cursor:"pointer" }}>
                            {annulLocEnCours ? "Annulation en cours…" : "✗ Confirmer l'annulation"}
                          </button>
                          <button onClick={()=>{ setAnnulLocRef(null); setAnnulLocMotif(""); setAnnulLocErreur(""); }}
                            style={{ flex:1, padding:"10px", borderRadius:3, background:"#eef3f7", color:"#1f5f93", border:"none", fontWeight:600, fontSize:15, cursor:"pointer" }}>
                            Garder ma réservation
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button onClick={()=>setAnnulLocRef(r.ref)}
                        style={{ marginTop:10, width:"100%", padding:"9px", borderRadius:3, background:"none", border:"1px solid #b5382c", color:"#a8322a", fontSize:14, fontWeight:600, cursor:"pointer" }}>
                        ✗ Annuler cette réservation
                      </button>
                    )
                  })()}
                    <div style={{ display:"flex", gap:8, marginTop:10 }}>
                      {!r.edlEntreeFait && !estPayee(r) && r.statut === "acceptee" && (
                        // Verrouillé tant que la réservation n'est pas réglée : le bandeau
                        // de paiement est déjà affiché juste au-dessus pour indiquer quoi faire.
                        <div style={{ flex:1, padding:"9px", borderRadius:3, background:"#f5f5f5", color:"#5c6a75", textAlign:"center", fontWeight:600, fontSize:14 }}>
                          État des lieux disponible après règlement
                        </div>
                      )}
                      {!r.edlEntreeFait && estPayee(r) && !entreeAutorisee(r) && (
                        // Payée mais trop tôt : la session n'a pas encore commencé.
                        // Évite un bouton cliquable qui mènerait à un écran bloqué.
                        <div style={{ flex:1, padding:"9px", borderRadius:3, background:"#f5f5f5", color:"#5c6a75", textAlign:"center", fontWeight:600, fontSize:14 }}>
                          Ouverture le {r.date} à {padH(parseFloat(r.heureDebut) - MINUTES_AVANT_ENTREE / 60)}
                        </div>
                      )}
                      {!r.edlEntreeFait && estPayee(r) && entreeAutorisee(r) && (
                        <button onClick={() => { setReservation(r); setMode("edlEntree"); }}
                          style={{ flex:1, padding:"9px", borderRadius:3, background:"#2f7fb8", color:"#fff", border:"none", fontWeight:700, fontSize:14, cursor:"pointer" }}>
                          État des lieux d'entrée
                        </button>
                      )}
                      {r.edlEntreeFait && !r.edlSortieFait && (
                        sortieAutorisee(r) ? (
                          <button onClick={() => { setReservation(r); setMode("edlSortie"); }}
                            style={{ flex:1, padding:"9px", borderRadius:3, background:"#b5382c", color:"#fff", border:"none", fontWeight:700, fontSize:14, cursor:"pointer" }}>
                            État des lieux de sortie
                          </button>
                        ) : (
                          <div style={{ flex:1, padding:"9px", borderRadius:3, background:"#f5f5f5", color:"#5c6a75", textAlign:"center", fontWeight:600, fontSize:14 }}>
                            Sortie accessible dès {padH(parseFloat(r.heureFin) - 0.5)}
                          </div>
                        )
                      )}
                      {r.edlEntreeFait && r.edlSortieFait && (
                        <div style={{ flex:1, padding:"9px", borderRadius:3, background:"#e9f1f7", color:"#1f5f93", textAlign:"center", fontWeight:600, fontSize:14 }}>
                          ✓ États des lieux complétés
                        </div>
                      )}
                    </div>
                    {/* Avis accessible après coup : si la session est terminée et pas encore notée */}
                    {r.edlSortieFait && !r.note && (
                      <button onClick={() => { setReservation(r); setNote(0); setCommentaire(""); setAvisEnvoye(false); setMode("locataire"); setStep(7); }}
                        style={{ width:"100%", marginTop:8, padding:"9px", borderRadius:3, background:"#e2b55c", color:"#fff", border:"none", fontWeight:700, fontSize:14, cursor:"pointer" }}>
                        ⭐ Donner mon avis sur ma session
                      </button>
                    )}
                  {r.note && <div style={{ fontSize: 14, color: "#8a5d10", marginTop: 4 }}>Votre avis : {"⭐".repeat(r.note)}</div>}
                  {noteP && (
                    <div style={{ fontSize: 14, marginTop: 4, color: noteP.note >= 4 ? "#1f5f93" : "#5c6a75" }}>
                      Note propriétaire : {"⭐".repeat(noteP.note)}
                      {r.codePromo && (
                        <div style={{ marginTop: 8, background: "#2270ab", borderRadius: 3, padding: "10px 14px", textAlign: "center" }}>
                          <div style={{ fontSize: 13, color: "#dceaf4", marginBottom: 2 }}>Code promo -{r.codePromo.taux || 5}%</div>
                          <div style={{ fontSize: 21, fontWeight: 900, color: "#fff", fontFamily: "monospace", letterSpacing: 2 }}>{r.codePromo.code}</div>
                          <div style={{ fontSize: 13, color: "#dceaf4", marginTop: 2 }}>Valable jusqu'au {r.codePromo.expiration} · usage unique</div>
                        </div>
                      )}
                    </div>
                  )}
                  {/* Bouton facture */}
                  <button onClick={async () => {
                      const ouvrir = !showFacture;
                      setFactureOuverte(ouvrir ? r.ref : null);
                      // Rattrapage : si la réservation est payée mais n'a pas encore
                      // de numéro de facture (webhook Stripe qui avait échoué), on le
                      // fait attribuer par le serveur à la première ouverture, puis on
                      // met à jour l'affichage avec le numéro renvoyé.
                      if (ouvrir && estPayee(r) && !r.numeroFacture) {
                        const res = await sauvegarderReservation(r);
                        if (res?.numeroFacture) {
                          setReservations(prev => prev.map(x => x.ref === r.ref ? { ...x, numeroFacture: res.numeroFacture, dateFacture: x.dateFacture || r.paiement?.datePaiement } : x));
                        }
                      }
                    }}
                    style={{ marginTop:10, width:"100%", padding:"8px", borderRadius:3, background:showFacture?"#eef3f7":"#1f5f93", color:showFacture?"#1f5f93":"#fff", border:showFacture?"1px solid #1f5f93":"none", fontSize:15, fontWeight:600, cursor:"pointer" }}>
                    {showFacture ? "▲ Masquer la facture" : "Voir la facture / ticket"}
                  </button>
                  {/* Facture dépliable */}
                  {showFacture && (
                    <div style={{ marginTop:10, background:"#fff", borderRadius:3, padding:"16px", border:"1px solid #1f5f93" }}>
                      <div style={{ textAlign:"center", marginBottom:12 }}>
                        <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:22, fontWeight:400, color:"#0d1a24" }}>My Piscine Privée</div>
                        <div style={{ fontSize:13, color:"#4c5b66" }}>Écouflant · Maine-et-Loire</div>
                        <div style={{ height:1, background:"#2270ab", margin:"8px 0" }}/>
                        <div style={{ fontSize:16, fontWeight:700, color:"#0d1a24", letterSpacing:.5 }}>FACTURE</div>
                      </div>
                      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:6, marginBottom:10, fontSize:13, fontFamily:"monospace" }}>
                        <div><span style={{ color:"#4c5b66" }}>N° facture</span><br/><strong>{numeroFactureAffiche(r)}</strong></div>
                        <div><span style={{ color:"#4c5b66" }}>Émise le</span><br/><strong>{dateFactureAffichee(r)}</strong></div>
                        <div style={{ marginTop:4 }}><span style={{ color:"#4c5b66" }}>Réf. réservation</span><br/><strong>{r.ref}</strong></div>
                        <div style={{ marginTop:4 }}><span style={{ color:"#4c5b66" }}>Session du</span><br/><strong>{r.date}</strong></div>
                        <div style={{ marginTop:4 }}><span style={{ color:"#4c5b66" }}>Client</span><br/><strong>{r.prenom} {r.nom}</strong></div>
                      </div>
                      <div style={{ height:1, background:"#dfe4e8", margin:"8px 0" }}/>
                      <div style={{ fontSize:13, fontFamily:"monospace", marginBottom:8 }}>
                        <div style={{ display:"flex", justifyContent:"space-between", fontWeight:700, color:"#4c5b66", marginBottom:5, fontSize:10 }}>
                          <span>DÉSIGNATION</span><span>MONTANT</span>
                        </div>
                        <div style={{ display:"flex", justifyContent:"space-between", marginBottom:4 }}>
                          <div>
                            <div style={{ fontWeight:600 }}>Location piscine privée</div>
                            <div style={{ fontSize:10, color:"#4c5b66" }}>{padH(r.heureDebut)} → {padH(r.heureFin)} · {r.adultes} adulte{r.adultes>1?"s":""}{r.enfants12>0?` + ${r.enfants12} enfant`:""}{r.moins3>0?` + ${r.moins3} bébé`:""}</div>
                            {r.creneaux?.some(h=>h>=20) && <div style={{ fontSize:10, color:"#77500f" }}>Majoration soirée incluse</div>}
                          </div>
                          <span style={{ fontWeight:600 }}>{formatEur(r.prix)}</span>
                        </div>
                        {extrasRes.map(e => {
                          const qte = r.extrasChoisis?.[e.id] || 0;
                          const nb = e.type==="personne" ? qte : 1;
                          const offert = e.id === "e1" && (r.prixBrut ?? r.prix) >= 30;
                          return (
                            <div key={e.id} style={{ display:"flex", justifyContent:"space-between", marginBottom:4 }}>
                              <div>
                                <div style={{ fontWeight:600 }}>{e.emoji} {e.nom}</div>
                                <div style={{ fontSize:10, color:"#4c5b66" }}>{e.type==="personne"?`${e.tarif}€ × ${nb}`:"Forfait"}</div>
                              </div>
                              <span style={{ fontWeight:600, color: offert ? "#2f7fb8" : "inherit" }}>{offert ? "Gratuit " : formatEur(e.tarif*nb)}</span>
                            </div>
                          );
                        })}
                        {r.remiseFidelite > 0 && (
                          <div style={{ display:"flex", justifyContent:"space-between", color:"#1f5f93", fontWeight:700, marginBottom:4 }}>
                            <span>Remise fidélité -{r.remiseFidelite}%</span>
                            <span>offerte</span>
                          </div>
                        )}
                        {r.remise > 0 && (
                          <div style={{ display:"flex", justifyContent:"space-between", color:"#2f7fb8", marginBottom:4 }}>
                            <span>Code promo -{r.remise}%</span>
                            <span>-{formatEur(r.prix*(r.remise/100))}</span>
                          </div>
                        )}
                      </div>
                      <div style={{ height:1, background:"#2270ab", margin:"6px 0" }}/>
                      <div style={{ display:"flex", justifyContent:"space-between", fontWeight:700, fontSize:15, marginBottom:6, fontFamily:"monospace" }}>
                        <span>TOTAL</span>
                        <span style={{ color:"#1f5f93" }}>{formatEur(r.totalGeneral||r.prix)}</span>
                      </div>
                      <div style={{ fontSize:13, color:"#4c5b66", fontFamily:"monospace", marginBottom:2 }}>
                        Mode : {r.modePaiement==="especes"?"Espèces (acompte 20% en ligne)":"Carte bancaire"}
                      </div>
                      {r.modePaiement==="especes" && (
                        <div style={{ fontSize:13, fontFamily:"monospace" }}>
                          <div style={{ display:"flex", justifyContent:"space-between" }}>
                            <span style={{ color:"#4c5b66" }}>Acompte réglé</span>
                            <span style={{ fontWeight:600, color:"#2f7fb8" }}>{formatEur(r.acompte)} ✓</span>
                          </div>
                          <div style={{ display:"flex", justifyContent:"space-between" }}>
                            <span style={{ color:"#4c5b66" }}>Reste en espèces</span>
                            <span style={{ fontWeight:600, color:"#b5382c" }}>{formatEur(r.resteARegler)}</span>
                          </div>
                        </div>
                      )}
                      <div style={{ height:1, background:"#dfe4e8", margin:"10px 0" }}/>
                      <div style={{ textAlign:"center", fontSize:10, color:"#6b7780", lineHeight:1.7 }}>
                        {ASSUJETTI_TVA ? `TVA ${TAUX_TVA}% — N° ${SOCIETE_EUID}` : "TVA non applicable, art. 293 B du CGI"}<br/>
                        {SOCIETE_NOM} — {SOCIETE_FORME} au capital de {SOCIETE_CAPITAL}<br/>
                        {SOCIETE_SIRET ? `SIRET ${SOCIETE_SIRET}` : `SIREN ${SOCIETE_SIREN}`} · {SOCIETE_RCS}<br/>
                        Merci de votre confiance — My Piscine Privée 
                      </div>
                      <button onClick={() => imprimerFactureA4(r, extras)} style={{ marginTop:10, width:"100%", padding:"8px", borderRadius:3, background:"#f4f8fb", color:"#1f5f93", border:"1px solid #1f5f93", fontSize:15, fontWeight:700, cursor:"pointer" }}>
                        Imprimer / Enregistrer en PDF (1 page)
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <button style={{ ...btnS, borderColor: "#b5382c", color: "#b5382c", marginTop: 8 }} onClick={deconnecter}>Se déconnecter</button>

          {/* Droit à l'effacement RGPD */}
          {!confirmationSuppression ? (
            <button onClick={() => setConfirmationSuppression(true)}
              style={{ background:"none", border:"none", color:"#6b7780", fontSize:14, textDecoration:"underline", cursor:"pointer", marginTop:14, width:"100%", textAlign:"center" }}>
              Supprimer mon compte et mes données
            </button>
          ) : (
            <div style={{ marginTop:14, background:"#faeeec", borderRadius:3, padding:"14px", border:"1px solid #b5382c" }}>
              <div style={{ fontWeight:700, color:"#a8322a", fontSize:15, marginBottom:6 }}>Confirmer la suppression</div>
              <div style={{ fontSize:14, color:"#0d1a24", lineHeight:1.6, marginBottom:10 }}>
                Cette action supprimera définitivement votre compte et vos coordonnées. Vos réservations passées resteront archivées à des fins comptables, mais ne seront plus liées à un compte actif. Cette action est irréversible.
              </div>
              <div style={{ display:"flex", gap:8 }}>
                <button onClick={supprimerMonCompte} style={{ flex:1, padding:"9px", borderRadius:3, background:"#b5382c", color:"#fff", border:"none", fontWeight:700, fontSize:15, cursor:"pointer" }}>
                  Oui, supprimer
                </button>
                <button onClick={() => setConfirmationSuppression(false)} style={{ ...btnS, marginTop:0, fontSize:15, padding:"9px" }}>
                  Annuler
                </button>
              </div>
            </div>
          )}
        </div>
        <div style={{ padding: "0 8px 24px" }}>
          <div style={{ maxWidth:760, margin:"0 auto", padding:"0 20px", boxSizing:"border-box" }}><button style={btnS} onClick={() => setMode("accueil")}>← Retour à l'accueil</button></div>
          <PiedDePageLegal origine="compte" />
        </div>
      </div>
    );
  }


  // ── PAGE LOGIN ADMIN ─────────────────────────────────────────────────────────
  // ── PAGE RÉINITIALISATION MOT DE PASSE ──────────────────────────────────────
  if (mode === "resetMdp") {
    const titres = { admin: "Administrateur", proprio: "Propriétaire", locataire: "Mon compte" };
    return (
      <div style={{ fontFamily:"Figtree,sans-serif", background:"#faf7f1", minHeight:"100vh" }}>
        <BandeauConnexion titre="Mot de passe oublié" sousTitre={`Espace ${titres[resetMode]}`} />
        <div style={{ padding:"32px 20px 48px", maxWidth:520, margin:"0 auto" }}>
          <div style={{ background:"#fff", border:"1px solid #e6e1d6", borderRadius:3, padding:"24px 20px", marginBottom:14 }}>

            {/* Étape 1 : saisie email */}
            {resetEtape === 1 && (<>
              <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:22, color:"#0d1a24", fontWeight:400, marginBottom:8 }}>Vérification de votre identité</div>
              <div style={{ fontSize:15, color:"#4c5b66", marginBottom:16 }}>
                Saisissez votre adresse email. Nous vous enverrons un code de vérification à 6 chiffres.
              </div>
              {resetMode === "locataire" && (
                <div style={{ marginBottom:12 }}>
                  <label style={{ fontSize:15, fontWeight:600, color:"#1f5f93", marginBottom:4, display:"block" }}>Votre adresse email</label>
                  <input type="email" value={resetEmail} onChange={e=>{ setResetEmail(e.target.value); setResetErreur(""); }}
                    style={{ width:"100%", padding:"11px 12px", borderRadius:3, fontSize:15, border:"1px solid #d5dde3", boxSizing:"border-box" }}
                    placeholder="votre@email.fr"/>
                </div>
              )}
              {resetMode !== "locataire" && (
                <div style={{ background:"#f4f8fb", borderRadius:3, padding:"12px 14px", marginBottom:14, fontSize:15, color:"#1f5f93" }}>
                  Un code sera envoyé à <strong>{resetEmail}</strong>
                </div>
              )}
              {resetErreur && <div style={{ color:"#b5382c", fontSize:15, marginBottom:10 }}>{resetErreur}</div>}
              <button onClick={envoyerResetOTP}
                style={{ width:"100%", padding:"13px", borderRadius:3, background:"#2270ab", color:"#fff", border:"none", fontWeight:700, fontSize:15, cursor:"pointer", marginBottom:10 }}>
                Envoyer le code de vérification
              </button>
            </>)}

            {/* Étape 2 : saisie du code */}
            {resetEtape === 2 && (<>
              <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:22, color:"#0d1a24", fontWeight:400, marginBottom:8 }}>Entrez votre code</div>
              <div style={{ background:"#e9f1f7", borderRadius:3, padding:"10px 14px", marginBottom:14, fontSize:15, color:"#1f5f93" }}>
                {resetMode === "locataire" ? "Si un compte existe pour cette adresse, un" : "Un"} code à 6 chiffres a été envoyé à <strong>{resetEmail}</strong>. Valable 15 minutes.
              </div>
              <input type="text" inputMode="numeric" maxLength={6} placeholder="Code à 6 chiffres"
                value={resetOtpSaisi} onChange={e=>{ setResetOtpSaisi(e.target.value.replace(/\D/g,"")); setResetErreur(""); }}
                style={{ width:"100%", padding:"14px", borderRadius:3, border:`1px solid ${resetErreur ? "#b5382c" : "#d5dde3"}`, fontSize:28, fontWeight:900, letterSpacing:12, textAlign:"center", boxSizing:"border-box", marginBottom:10 }}/>
              {resetErreur && <div style={{ color:"#b5382c", fontSize:15, marginBottom:8 }}>{resetErreur}</div>}
              <button onClick={validerResetOTP}
                style={{ width:"100%", padding:"13px", borderRadius:3, background:"#2270ab", color:"#fff", border:"none", fontWeight:700, fontSize:15, cursor:"pointer", marginBottom:10 }}>
                Valider le code →
              </button>
              <button onClick={()=>{ setResetEtape(1); setResetOtpSaisi(""); setResetErreur(""); }}
                style={{ background:"none", border:"none", color:"#4c5b66", fontSize:15, cursor:"pointer", textDecoration:"underline" }}>
                Renvoyer le code
              </button>
            </>)}

            {/* Étape 3 : nouveau mot de passe */}
            {resetEtape === 3 && (resetMode === "admin" || resetMode === "proprio") && (<>
              <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:22, color:"#0d1a24", fontWeight:400, marginBottom:8 }}>Changement via Vercel</div>
              <div style={{ fontSize:15, color:"#4c5b66", marginBottom:14, lineHeight:1.6 }}>
                Pour votre sécurité, le mot de passe {resetMode === "admin" ? "administrateur" : "propriétaire"} ne peut plus être modifié depuis l'application — il vit uniquement dans les variables d'environnement de Vercel. Pour le changer : Vercel → Settings → Environment Variables → {resetMode === "admin" ? "ADMIN_PASSWORD" : "PROPRIO_PASSWORD"}, puis redéployez.
              </div>
              <button onClick={()=>setMode(resetMode === "proprio" ? "loginProprio" : "loginAdmin")}
                style={{ width:"100%", padding:"13px", borderRadius:3, background:"#2270ab", color:"#fff", border:"none", fontWeight:700, fontSize:15, cursor:"pointer" }}>
                J'ai compris
              </button>
            </>)}
            {resetEtape === 3 && resetMode === "locataire" && (<>
              <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:22, color:"#0d1a24", fontWeight:400, marginBottom:8 }}>Nouveau mot de passe</div>
              <div style={{ fontSize:15, color:"#4c5b66", marginBottom:14 }}>Choisissez un mot de passe sécurisé (8 caractères minimum).</div>
              <div style={{ marginBottom:10 }}>
                <label style={{ fontSize:15, fontWeight:600, color:"#1f5f93", marginBottom:4, display:"block" }}>Nouveau mot de passe</label>
                <div style={{ position:"relative" }}>
                  <input type={voirResetMdp ? "text" : "password"} value={resetNouveauMdp} onChange={e=>{ setResetNouveauMdp(e.target.value); setResetErreur(""); }}
                    style={{ width:"100%", padding:"11px 40px 11px 12px", borderRadius:3, fontSize:15, border:"1px solid #d5dde3", boxSizing:"border-box" }}
                    placeholder="Minimum 8 caractères"/>
                  <button type="button" onClick={()=>setVoirResetMdp(v=>!v)}
                    style={{ position:"absolute", right:10, top:"50%", transform:"translateY(-50%)", background:"none", border:"none", cursor:"pointer", fontSize:21, color:"#4c5b66", padding:4 }}
                    aria-label={voirResetMdp ? "Masquer le mot de passe" : "Afficher le mot de passe"}>
                    {voirResetMdp ? "🙈" : "👁"}
                  </button>
                </div>
              </div>
              <div style={{ marginBottom:14 }}>
                <label style={{ fontSize:15, fontWeight:600, color:"#1f5f93", marginBottom:4, display:"block" }}>Confirmer le mot de passe</label>
                <div style={{ position:"relative" }}>
                  <input type={voirResetMdp ? "text" : "password"} value={resetNouveauMdp2} onChange={e=>{ setResetNouveauMdp2(e.target.value); setResetErreur(""); }}
                    style={{ width:"100%", padding:"11px 40px 11px 12px", borderRadius:3, fontSize:15, border:`1px solid ${resetErreur ? "#b5382c" : "#d5dde3"}`, boxSizing:"border-box" }}
                    placeholder="Répétez le mot de passe"/>
                  <button type="button" onClick={()=>setVoirResetMdp(v=>!v)}
                    style={{ position:"absolute", right:10, top:"50%", transform:"translateY(-50%)", background:"none", border:"none", cursor:"pointer", fontSize:21, color:"#4c5b66", padding:4 }}
                    aria-label={voirResetMdp ? "Masquer le mot de passe" : "Afficher le mot de passe"}>
                    {voirResetMdp ? "🙈" : "👁"}
                  </button>
                </div>
              </div>
              {resetErreur && <div style={{ color:"#b5382c", fontSize:15, marginBottom:10 }}>{resetErreur}</div>}
              <button onClick={validerNouveauMdp}
                style={{ width:"100%", padding:"13px", borderRadius:3, background:"#2270ab", color:"#fff", border:"none", fontWeight:700, fontSize:15, cursor:"pointer" }}>
                ✓ Enregistrer le nouveau mot de passe
              </button>
            </>)}

            {/* Étape 4 : succès */}
            {resetEtape === 4 && (<>
              <div style={{ textAlign:"center", padding:"16px 0" }}>
                
                <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:20, color:"#0d1a24", fontWeight:400, marginBottom:8 }}>Mot de passe modifié !</div>
                <div style={{ fontSize:16, color:"#4c5b66", marginBottom:20 }}>Vous pouvez maintenant vous connecter avec votre nouveau mot de passe.</div>
                <button onClick={()=>{
                    if (resetMode === "locataire") {
                      setAuthForm(f => ({ ...f, email: resetEmail, motdepasse: "" }));
                      setAuthMode("login");
                      setAuthErreur("");
                      setMode("auth");
                    } else if (resetMode === "proprio") {
                      setMode("loginProprio");
                    } else {
                      setMode("loginAdmin");
                    }
                  }}
                  style={{ width:"100%", padding:"13px", borderRadius:3, background:"#2270ab", color:"#fff", border:"none", fontWeight:700, fontSize:15, cursor:"pointer" }}>
                  → Se connecter
                </button>
              </div>
            </>)}

          </div>
          <button onClick={()=>setMode(resetMode === "locataire" ? "accueil" : resetMode === "proprio" ? "loginProprio" : "loginAdmin")}
            style={{ background:"transparent", color:"#1f5f93", border:"1px solid #1f5f93", borderRadius:3, padding:"11px 24px", fontSize:16, fontWeight:600, cursor:"pointer", width:"100%" }}>
            ← Retour
          </button>
          <PiedDePageLegal origine="accueil" />
        </div>
      </div>
    );
  }

  if (mode === "loginAdmin") return (
    <div style={{ fontFamily:"Figtree,sans-serif", background:"#faf7f1", minHeight:"100vh" }}>
      <BandeauConnexion titre="Espace administrateur" sousTitre={"Accès réservé"} />
      <div style={{ padding:"32px 20px 48px", maxWidth:520, margin:"0 auto" }}>
        <div style={{ background:"#fff", border:"1px solid #e6e1d6", borderRadius:3, padding:"24px 20px", marginBottom:14 }}>
          <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:24, color:"#0d1a24", fontWeight:400, marginBottom:16 }}>Connexion administrateur</div>
          <div style={{ marginBottom:12 }}>
            <label style={{ fontSize:15, fontWeight:600, color:"#1f5f93", marginBottom:4, display:"block" }}>Email</label>
            <input type="email" style={{ width:"100%", padding:"11px 12px", borderRadius:3, fontSize:15, border:"1px solid #d5dde3", outline:"none", background:"#fff", boxSizing:"border-box" }}
              value={authAdmin.email} onChange={e=>setAuthAdmin(a=>({...a,email:e.target.value}))}
              placeholder="votre@email.fr"/>
          </div>
          <div style={{ marginBottom:16 }}>
            <label style={{ fontSize:15, fontWeight:600, color:"#1f5f93", marginBottom:4, display:"block" }}>Mot de passe</label>
            <div style={{ position:"relative" }}>
              <input type={showMdp.admin?"text":"password"} style={{ width:"100%", padding:"11px 42px 11px 12px", borderRadius:3, fontSize:15, border:"1px solid #d5dde3", outline:"none", background:"#fff", boxSizing:"border-box" }}
                value={authAdmin.password} onChange={e=>setAuthAdmin(a=>({...a,password:e.target.value}))}
                onKeyDown={e=>e.key==="Enter"&&connecterAdmin()} placeholder="••••••••"/>
              <button type="button" onClick={()=>setShowMdp(p=>({...p,admin:!p.admin}))} style={{ position:"absolute", right:10, top:"50%", transform:"translateY(-50%)", background:"none", border:"none", cursor:"pointer", fontSize:22, color:"#4c5b66" }}>{showMdp.admin?"🙈":"👁️"}</button>
            </div>
          </div>
          {erreurAdmin && (
            <div style={{ background:"#faeeec", border:"1px solid #b5382c", borderRadius:3, padding:"10px 12px", color:"#a8322a", fontSize:15, marginBottom:12 }}>
              {erreurAdmin}
            </div>
          )}
          {estBloque("admin") && (
            <div style={{ background:"#fbf5ea", border:"1px solid #e2b55c", borderRadius:3, padding:"10px 12px", fontSize:15, color:"#77500f", marginBottom:12 }}>
              Compte bloqué encore {tempsRestant("admin")} min. Réinitialisez votre mot de passe.
            </div>
          )}
          <button style={{ background:"#2270ab", color:"#fff", border:"none", borderRadius:3, padding:"13px 24px", fontSize:15, fontWeight:700, cursor:"pointer", width:"100%", marginBottom:10, opacity: estBloque("admin") ? 0.4 : 1 }}
            onClick={connecterAdmin} disabled={estBloque("admin")}>
            Se connecter
          </button>
          <button onClick={()=>ouvrirReset("admin")}
            style={{ background:"none", border:"none", color:"#4c5b66", fontSize:15, cursor:"pointer", textDecoration:"underline", width:"100%", marginBottom:4 }}>
            Mot de passe oublié ?
          </button>
        </div>
        <button style={{ background:"transparent", color:"#1f5f93", border:"1px solid #1f5f93", borderRadius:3, padding:"11px 24px", fontSize:16, fontWeight:600, cursor:"pointer", width:"100%" }}
          onClick={()=>setMode("accueil")}>← Accueil</button>
        <PiedDePageLegal origine="accueil" />
      </div>
    </div>
  );

  // ── PAGE LOGIN PROPRIÉTAIRE ──────────────────────────────────────────────────
  if (mode === "loginProprio") return (
    <div style={{ fontFamily:"Figtree,sans-serif", background:"#faf7f1", minHeight:"100vh" }}>
      <BandeauConnexion titre="Espace propriétaire" sousTitre={"Gérez votre annonce et vos réservations"} />
      <div style={{ padding:"32px 20px 48px", maxWidth:520, margin:"0 auto" }}>
        <div style={{ background:"#fff", border:"1px solid #e6e1d6", borderRadius:3, padding:"24px 20px", marginBottom:14 }}>
          <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:24, color:"#0d1a24", fontWeight:400, marginBottom:16 }}>Connexion propriétaire</div>
          <div style={{ marginBottom:12 }}>
            <label style={{ fontSize:15, fontWeight:600, color:"#1f5f93", marginBottom:4, display:"block" }}>Email</label>
            <input type="email" style={{ width:"100%", padding:"11px 12px", borderRadius:3, fontSize:15, border:"1px solid #d5dde3", outline:"none", background:"#fff", boxSizing:"border-box" }}
              value={authProprio.email} onChange={e=>setAuthProprio(a=>({...a,email:e.target.value}))}
              placeholder="votre@email.fr"/>
          </div>
          <div style={{ marginBottom:16 }}>
            <label style={{ fontSize:15, fontWeight:600, color:"#1f5f93", marginBottom:4, display:"block" }}>Mot de passe</label>
            <div style={{ position:"relative" }}>
              <input type={showMdp.proprio?"text":"password"} style={{ width:"100%", padding:"11px 42px 11px 12px", borderRadius:3, fontSize:15, border:"1px solid #d5dde3", outline:"none", background:"#fff", boxSizing:"border-box" }}
                value={authProprio.password} onChange={e=>setAuthProprio(a=>({...a,password:e.target.value}))}
                onKeyDown={e=>e.key==="Enter"&&connecterProprio()} placeholder="••••••••"/>
              <button type="button" onClick={()=>setShowMdp(p=>({...p,proprio:!p.proprio}))} style={{ position:"absolute", right:10, top:"50%", transform:"translateY(-50%)", background:"none", border:"none", cursor:"pointer", fontSize:22, color:"#4c5b66" }}>{showMdp.proprio?"🙈":"👁️"}</button>
            </div>
          </div>
          {erreurProprio && (
            <div style={{ background:"#faeeec", border:"1px solid #b5382c", borderRadius:3, padding:"10px 12px", color:"#a8322a", fontSize:15, marginBottom:12 }}>
              {erreurProprio}
            </div>
          )}
          {estBloque("proprio") && (
            <div style={{ background:"#fbf5ea", border:"1px solid #e2b55c", borderRadius:3, padding:"10px 12px", fontSize:15, color:"#77500f", marginBottom:12 }}>
              Compte bloqué encore {tempsRestant("proprio")} min. Réinitialisez votre mot de passe.
            </div>
          )}
          <button style={{ background:"#2270ab", color:"#fff", border:"none", borderRadius:3, padding:"13px 24px", fontSize:15, fontWeight:700, cursor:"pointer", width:"100%", marginBottom:10, opacity: estBloque("proprio") ? 0.4 : 1 }}
            onClick={connecterProprio} disabled={estBloque("proprio")}>
            Se connecter
          </button>
          <button onClick={()=>ouvrirReset("proprio")}
            style={{ background:"none", border:"none", color:"#4c5b66", fontSize:15, cursor:"pointer", textDecoration:"underline", width:"100%", marginBottom:4 }}>
            Mot de passe oublié ?
          </button>
        </div>
        <button style={{ background:"transparent", color:"#1f5f93", border:"1px solid #1f5f93", borderRadius:3, padding:"11px 24px", fontSize:16, fontWeight:600, cursor:"pointer", width:"100%" }}
          onClick={()=>setMode("accueil")}>← Accueil</button>
        <PiedDePageLegal origine="accueil" />
      </div>
    </div>
  );

  // Redirection proprio si non connecté (admin a aussi le droit d'entrer en mode "supervision")
  if (mode === "proprio" && !proprioConnecte && !adminConnecte) {
    setMode("loginProprio");
    return null;
  }

  // ── ESPACE PROPRIÉTAIRE ───────────────────────────────────────────────────
  if (mode === "proprio") {
    const blockedH = heuresBloquees(reservations, propriDate);
    const ongletStyle = o => ({ flex: 1, padding: "8px 0", borderRadius: 3, fontSize: 12, fontWeight: 600, border: "none", cursor: "pointer", background: ongletPropri === o ? "#2270ab" : "#eef3f7", color: ongletPropri === o ? "#fff" : "#1f5f93" });
    return (
      <div style={{ fontFamily: "Figtree,sans-serif", background: "#faf7f1", minHeight: "100vh" }}>
        <Header showSteps={false} />
        <div style={{ padding:"28px 20px 48px", maxWidth:760, margin:"0 auto" }}>
          <div style={{ display: "flex", gap: 5, marginBottom: 14 }}>
            <button style={ongletStyle("annonce")} onClick={() => setOngletPropri("annonce")}>📝 Annonce</button>
            {adminConnecte && <button style={ongletStyle("maintenance")} onClick={() => setOngletPropri("maintenance")}>🔒 Fermeture</button>}
            <button style={ongletStyle("dispo")} onClick={() => setOngletPropri("dispo")}>🗓 Dispos</button>
            <button style={ongletStyle("extras")} onClick={() => setOngletPropri("extras")}>🎁 Extras</button>
            <button style={ongletStyle("inventaire")} onClick={() => setOngletPropri("inventaire")}>🛋️ État des lieux</button>
            <button style={ongletStyle("reservations")} onClick={() => setOngletPropri("reservations")}>📋 Résas</button>
            <button style={ongletStyle("stats")} onClick={() => setOngletPropri("stats")}>📊 Stats</button>
          </div>

          {ongletPropri === "annonce" && <PersonnesAPrevenir ouvert={annonce.ouvert && !modeMainenance} />}
          {ongletPropri === "annonce" && <GestionAnnonce annonce={annonce} setAnnonce={setAnnonce} onVoir={() => setMode("annonce")} />}

          {ongletPropri === "maintenance" && adminConnecte && (
            <div style={{ background:"#fff", border:"1px solid #e6e1d6", borderRadius:3, padding:"20px 16px", marginBottom:14 }}>
              <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:18, color:"#0d1a24", marginBottom:6, fontWeight:400 }}>🔒 Fermeture du site</div>
              <div style={{ fontSize:13, color:"#4c5b66", marginBottom:18, lineHeight:1.5 }}>
                Quand le site est fermé, les visiteurs voient votre message et peuvent laisser leur email pour être prévenus de l'ouverture. Vous gardez l'accès à votre espace.
              </div>

              {/* Toggle maintenance */}
              <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", background: modeMainenance ? "#faeeec" : "#e9f1f7", borderRadius:3, padding:"16px", border:`1px solid ${modeMainenance?"#b5382c":"#2f7fb8"}`, marginBottom:16 }}>
                <div>
                  <div style={{ fontWeight:700, fontSize:15, color: modeMainenance?"#a8322a":"#1f5f93" }}>
                    {modeMainenance ? "🔴 Site fermé" : "🟢 Site ouvert"}
                  </div>
                  <div style={{ fontSize:12, color:"#4c5b66", marginTop:3 }}>
                    {modeMainenance ? "Les visiteurs voient le message de fermeture" : "Les visiteurs accèdent normalement au site"}
                  </div>
                </div>
                <div onClick={() => setModeMaintenance(m => !m)}
                  style={{ width:52, height:30, borderRadius:3, background: modeMainenance?"#b5382c":"#2f7fb8", cursor:"pointer", position:"relative", transition:"background .3s", flexShrink:0, marginLeft:12 }}>
                  <div style={{ position:"absolute", top:3, left: modeMainenance?25:3, width:24, height:24, borderRadius:"50%", background:"#fff", transition:"left .3s", boxShadow:"0 1px 4px rgba(0,0,0,.25)" }}/>
                </div>
              </div>

              {/* Message personnalisé */}
              <div style={{ marginBottom:14 }}>
                <label style={{ fontSize:13, fontWeight:600, color:"#1f5f93", marginBottom:6, display:"block" }}>Message affiché aux locataires</label>
                <textarea value={messageMainenance} onChange={e => setMessageMaintenance(e.target.value)}
                  style={{ width:"100%", padding:"11px 12px", borderRadius:3, fontSize:13, border:"1px solid #d5dde3", outline:"none", background:"#fff", boxSizing:"border-box", height:100, resize:"vertical", lineHeight:1.6 }}/>
              </div>

              {/* Aperçu */}
              <div style={{ background:"#faf7f1", borderRadius:3, padding:"16px", border:"1px solid #ead9b6" }}>
                <div style={{ fontSize:12, fontWeight:700, color:"#4c5b66", marginBottom:10, textTransform:"uppercase", letterSpacing:.5 }}>Aperçu — Ce que voient les locataires</div>
                <div style={{ textAlign:"center", padding:"16px 12px" }}>
                  <div style={{ fontSize:40, marginBottom:8 }}>🏊</div>
                  <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:17, fontWeight:400, color:"#0d1a24", marginBottom:8 }}>My Piscine Privée</div>
                  <div style={{ fontSize:13, color:"#4c5b66", lineHeight:1.6, background:"#fff", borderRadius:3, padding:"12px 14px" }}>{messageMainenance}</div>
                </div>
              </div>

              {/* Messages rapides */}
              <div style={{ marginTop:14 }}>
                <div style={{ fontSize:12, fontWeight:600, color:"#4c5b66", marginBottom:8 }}>Messages rapides :</div>
                {[
                  "🔧 L'application est momentanément en maintenance. Nous revenons très bientôt !",
                  "🏊 La piscine est fermée pour entretien. Réouverture prochainement.",
                  "❄️ Fermeture hivernale. La piscine rouvre au printemps. À bientôt !",
                  "🌊 Traitement de l'eau en cours. Réouverture dans quelques heures.",
                ].map((msg, i) => (
                  <button key={i} onClick={() => setMessageMaintenance(msg)}
                    style={{ width:"100%", textAlign:"left", padding:"9px 12px", borderRadius:3, background: messageMainenance===msg?"#e9f1f7":"#f5f5f5", border:`1px solid ${messageMainenance===msg?"#2f7fb8":"#dfe4e8"}`, fontSize:12, color:"#0d1a24", cursor:"pointer", marginBottom:6, lineHeight:1.4 }}>
                    {msg}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Zone de réinitialisation des données de test — admin uniquement */}
          {ongletPropri === "maintenance" && adminConnecte && (
            <div style={{ background:"#fff", borderRadius:3, padding:"20px 16px", marginBottom:14, border:"1px solid #b5382c" }}>
              <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:18, color:"#a8322a", marginBottom:6, fontWeight:400 }}>🗑 Réinitialiser les données de test</div>
              <div style={{ fontSize:13, color:"#4c5b66", lineHeight:1.5, marginBottom:10 }}>
                Supprime définitivement <strong>toutes les réservations</strong>, les <strong>notes locataires</strong> et les <strong>codes promo</strong>. Les statistiques repartiront de zéro.
              </div>
              <div style={{ fontSize:12, color:"#0d1a24", background:"#f4f8fb", borderRadius:3, padding:"8px 12px", marginBottom:12, lineHeight:1.5 }}>
                ✅ Conservés : annonce, disponibilités, extras, éléments d'état des lieux, comptes locataires, réglages.
              </div>
              {suppressionResultat === "ok" && (
                <div style={{ background:"#e9f1f7", border:"1px solid #2f7fb8", borderRadius:3, padding:"10px 12px", fontSize:13, color:"#1f5f93", fontWeight:600, marginBottom:12 }}>
                  ✅ Données de test supprimées. Les statistiques sont remises à zéro.
                </div>
              )}
              {suppressionResultat === "erreur" && (
                <div style={{ background:"#f3dcd8", border:"1px solid #a8322a", borderRadius:3, padding:"10px 12px", fontSize:13, color:"#a8322a", fontWeight:600, marginBottom:12 }}>
                  ❌ Une erreur est survenue pendant la suppression. Certaines données ont pu ne pas être effacées — vérifiez la console et réessayez.
                </div>
              )}
              <label style={{ fontSize:13, fontWeight:600, color:"#a8322a", marginBottom:4, display:"block" }}>
                Pour confirmer, tapez SUPPRIMER :
              </label>
              <input
                value={confirmSuppression}
                onChange={e => setConfirmSuppression(e.target.value)}
                placeholder="SUPPRIMER"
                style={{ width:"100%", padding:"10px 12px", borderRadius:3, fontSize:15, border:"1px solid #b5382c", outline:"none", background:"#fff", boxSizing:"border-box", marginBottom:10 }}
              />
              <button
                onClick={reinitialiserDonneesTest}
                disabled={confirmSuppression !== "SUPPRIMER" || suppressionEnCours}
                style={{
                  width:"100%", padding:"13px 24px", borderRadius:3, fontSize:15, fontWeight:700, border:"none",
                  background: confirmSuppression === "SUPPRIMER" && !suppressionEnCours ? "#a8322a" : "#dfe4e8",
                  color: confirmSuppression === "SUPPRIMER" && !suppressionEnCours ? "#fff" : "#6b7780",
                  cursor: confirmSuppression === "SUPPRIMER" && !suppressionEnCours ? "pointer" : "not-allowed",
                }}>
                {suppressionEnCours ? "Suppression en cours…" : "🗑 Supprimer définitivement les données de test"}
              </button>
            </div>
          )}

          {ongletPropri === "dispo" && (
            <div style={card}>
              <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:12 }}><div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 18, color: "#0d1a24", fontWeight: 400 }}>🗓 Disponibilités</div>
                {/* Indicateur d'état réel : reflète le résultat de l'écriture en base,
                    et non une simple promesse d'enregistrement automatique. */}
                <span aria-live="polite" style={{ fontSize:11, borderRadius:3, padding:"3px 10px", fontWeight:600,
                  color: dispoStatut==="erreur" ? "#a8322a" : dispoStatut==="encours" ? "#77500f" : "#2f7d56",
                  background: dispoStatut==="erreur" ? "#faeeec" : dispoStatut==="encours" ? "#fbf5ea" : "#eaf4ee" }}>
                  {dispoStatut==="encours" ? "⏳ Enregistrement…" : dispoStatut==="erreur" ? "⚠️ Non enregistré" : dispoStatut==="ok" ? "✓ Enregistré" : "✓ Enregistrement automatique"}
                </span></div>

              {/* Sélecteur de date */}
              <label style={lbl}>Date</label>
              <input type="date" min={today()} value={propriDate} onChange={e => setPropriDate(e.target.value)} style={{ ...inp, marginBottom: 14 }} />

              {/* Boutons rapides */}
              <div style={{ marginBottom: 14 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: "#4c5b66", marginBottom: 8 }}>Actions rapides pour cette date</div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button onClick={() => toutOuvrir(propriDate)} style={{ flex:1, padding:"9px 0", borderRadius:3, background:"#2f7fb8", color:"#fff", border:"none", fontWeight:700, fontSize:13, cursor:"pointer" }}>
                    ✓ Tout ouvrir
                  </button>
                  <button onClick={() => toutFermer(propriDate)} style={{ flex:1, padding:"9px 0", borderRadius:3, background:"#b5382c", color:"#fff", border:"none", fontWeight:700, fontSize:13, cursor:"pointer" }}>
                    ✗ Tout fermer
                  </button>
                </div>
              </div>

              {/* Plage horaire rapide */}
              <div style={{ background:"#f4f8fb", borderRadius:3, padding:"12px", border:"1px solid #d5dde3", marginBottom:14 }}>
                <div style={{ fontSize:13, fontWeight:700, color:"#1f5f93", marginBottom:10 }}>⏱ Ouvrir / Fermer une plage</div>
                <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:8, marginBottom:8 }}>
                  <div>
                    <label style={lbl}>De</label>
                    <select value={propriDebut} onChange={e => setPropriDebut(+e.target.value)} style={inp}>
                      {ALL_SLOTS.map(h => <option key={h} value={h}>{padH(h)}</option>)}
                    </select>
                  </div>
                  <div>
                    <label style={lbl}>À</label>
                    <select value={propriFin} onChange={e => setProprieFin(+e.target.value)} style={inp}>
                      {[...ALL_SLOTS.filter(h=>h>propriDebut),24].map(h => <option key={h} value={h}>{padH(h)}</option>)}
                    </select>
                  </div>
                </div>
                <div style={{ display:"flex", gap:8 }}>
                  <button onClick={() => ouvrirPlage(propriDate, propriDebut, propriFin)} style={{ flex:1, padding:"9px 0", borderRadius:3, background:"#2f7fb8", color:"#fff", border:"none", fontWeight:700, fontSize:13, cursor:"pointer" }}>
                    ✓ Ouvrir cette plage
                  </button>
                  <button onClick={() => fermerPlage(propriDate, propriDebut, propriFin)} style={{ flex:1, padding:"9px 0", borderRadius:3, background:"#b5382c", color:"#fff", border:"none", fontWeight:700, fontSize:13, cursor:"pointer" }}>
                    ✗ Fermer cette plage
                  </button>
                </div>
              </div>

              {/* Fermeture sur une période */}
              <div style={{ background:"#fbf5ea", borderRadius:3, padding:"12px", border:"1px solid #e2b55c", marginBottom:14 }}>
                <div style={{ fontSize:13, fontWeight:700, color:"#77500f", marginBottom:10 }}>📅 Fermeture sur une période (ex: hivernale)</div>
                <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:8, marginBottom:8 }}>
                  <div>
                    <label style={{...lbl, color:"#77500f"}}>Date début</label>
                    <input type="date" min={today()} value={periodeDebut} onChange={e=>setPeriodeDebut(e.target.value)} style={inp}/>
                  </div>
                  <div>
                    <label style={{...lbl, color:"#77500f"}}>Date fin</label>
                    <input type="date" min={periodeDebut||today()} value={periodeFin} onChange={e=>setPeriodeFin(e.target.value)} style={inp}/>
                  </div>
                </div>
                <div style={{ display:"flex", gap:8 }}>
                  <button onClick={() => fermerPeriode(periodeDebut, periodeFin)} style={{ flex:1, padding:"9px 0", borderRadius:3, background:"#b5382c", color:"#fff", border:"none", fontWeight:700, fontSize:13, cursor:"pointer" }}>
                    ✗ Fermer toute la période
                  </button>
                  <button onClick={() => ouvrirPeriode(periodeDebut, periodeFin)} style={{ flex:1, padding:"9px 0", borderRadius:3, background:"#2f7fb8", color:"#fff", border:"none", fontWeight:700, fontSize:13, cursor:"pointer" }}>
                    ✓ Ouvrir toute la période
                  </button>
                </div>
                {periodeDebut && periodeFin && periodeFin >= periodeDebut && (
                  <div style={{ fontSize:12, color:"#77500f", marginTop:6, textAlign:"center" }}>
                    {nbJoursPeriode(periodeDebut, periodeFin)} jour{nbJoursPeriode(periodeDebut, periodeFin)>1?"s":""} concerné{nbJoursPeriode(periodeDebut, periodeFin)>1?"s":""}
                  </div>
                )}
              </div>

              {/* Vue case par case */}
              <div style={{ fontSize:13, color:"#4c5b66", marginBottom:10, lineHeight:1.5 }}>
                Appuyez sur un créneau pour l'<strong style={{color:"#2f7fb8"}}>ouvrir</strong> ou le <strong style={{color:"#b5382c"}}>fermer</strong> individuellement.
              </div>
              <div style={{ display:"flex", flexWrap:"wrap", gap:6, marginBottom:14 }}>
                {ALL_SLOTS.map(h => {
                  const res = reservations.find(r => r.date === propriDate && occupeCreneau(r) && parseFloat(r.heureDebut) <= h && parseFloat(r.heureFin) > h);
                  // Informatif uniquement (n'empêche pas d'ouvrir/fermer) : une demande acceptée mais pas encore payée sur ce créneau
                  const enAttentePaiement = !res && reservations.find(r => r.date === propriDate && r.statut === "acceptee" && r.paiement?.statut !== "paye" && parseFloat(r.heureDebut) <= h && parseFloat(r.heureFin) > h);
                  const blocked = blockedH.has(h) && !res;
                  const dispo = estOuvert(propriDate, h);
                  const isSoir = h >= 20;
                  let bg, color, border, labelH, cliquable = false;
                  // 💰 = réservation payée (argent encaissé) — bien distinct des
                  // créneaux simplement fermés par la propriétaire (—) ou des tampons (🔒)
                  if (res) { bg="#1f5f93"; color="#fff"; border="1px solid #1f5f93"; labelH="💰 Payé"; }
                  else if (blocked) { bg="#f6e6c4"; color="#77500f"; border="1px solid #e2b55c"; labelH="🔒 Tampon"; }
                  else if (dispo) { bg=isSoir?"#1f5f93":"#2f7fb8"; color="#fff"; border=`1px solid ${isSoir?"#1f5f93":"#2f7fb8"}`; labelH=isSoir?"✓🌙":"✓"; cliquable=true; }
                  else { bg="#f5f5f5"; color="#7f8b94"; border="1px dashed #ddd"; labelH="—"; cliquable=true; }
                  return (
                    <div key={h} onClick={() => cliquable && toggleCreneauProprio(h)}
                      style={{ borderRadius:3, padding:"8px 3px", fontSize:10, fontWeight:700, background:bg, color, border, cursor:cliquable?"pointer":"not-allowed", minWidth:60, textAlign:"center", transition:"all .15s", position:"relative" }}>
                      {padH(h)}<span style={{ fontWeight:400, opacity:.75 }}>→{padH(h + PAS)}</span><br/>
                      <span style={{ fontSize:9, fontWeight:400 }}>{labelH}</span>
                      {isSoir && !res && <div style={{ fontSize:8, opacity:.8, marginTop:1 }}>+1€/h</div>}
                      {enAttentePaiement && <div title="Accepté, en attente de paiement" style={{ position:"absolute", top:-4, right:-4, fontSize:11 }}>⏳</div>}
                    </div>
                  );
                })}
              </div>

              {/* Résumé plages */}
              {(disponibilites[propriDate]||[]).length > 0 ? (
                <div>
                  <div style={{ fontSize:12, fontWeight:700, color:"#1f5f93", marginBottom:6 }}>Plages ouvertes :</div>
                  {(disponibilites[propriDate]||[]).map((p,i) => (
                    <div key={i} style={{ display:"flex", justifyContent:"space-between", alignItems:"center", background:"#e9f1f7", borderRadius:3, padding:"7px 12px", marginBottom:5 }}>
                      <span style={{ fontWeight:600, color:"#1f5f93", fontSize:13 }}>{padH(p.debut)} → {padH(p.fin)}</span>
                      <button onClick={() => fermerPlage(propriDate, p.debut, p.fin)} style={{ background:"none", border:"none", color:"#b5382c", cursor:"pointer", fontSize:15, fontWeight:700 }}>×</button>
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ fontSize:13, color:"#b5382c", textAlign:"center", padding:"8px", background:"#faeeec", borderRadius:3 }}>
                  ✗ Aucune disponibilité ce jour
                </div>
              )}

              {/* Légende */}
              <div style={{ display:"flex", flexWrap:"wrap", gap:8, marginTop:12 }}>
                {[["#2f7fb8","Ouvert"],["#1f5f93","Ouvert soirée (+1€)"],["#1f5f93","💰 Réservé & payé"],["#f6e6c4","Tampon"],["#f5f5f5","Fermé par moi"]].map(([bg,label])=>(
                  <div key={label} style={{display:"flex",alignItems:"center",gap:3,fontSize:10}}>
                    <div style={{width:11,height:11,borderRadius:3,background:bg,border:"1px solid #ccc"}}/>
                    <span style={{color:"#4c5b66"}}>{label}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {ongletPropri === "extras" && (
            <div style={{ background:"#fff", border:"1px solid #e6e1d6", borderRadius:3, padding:"20px 16px", marginBottom:14 }}>
              <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:18, color:"#0d1a24", marginBottom:4, fontWeight:400 }}>🖼️ Banque d'images</div>
              <div style={{ fontSize:12, color:"#4c5b66", marginBottom:12, lineHeight:1.5 }}>
                Ajoute des photos une fois, réutilise-les ensuite sur n'importe quel extra.
              </div>
              <div style={{ display:"flex", flexWrap:"wrap", gap:10, marginBottom:12 }}>
                {banqueImages.map(img => (
                  <div key={img.id} style={{ position:"relative", width:72 }}>
                    <img src={img.url} alt={img.nom} style={{ width:72, height:72, borderRadius:3, objectFit:"cover", border:"1px solid #d5dde3" }} />
                    <div style={{ fontSize:9, color:"#4c5b66", textAlign:"center", marginTop:2, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{img.nom}</div>
                    <button onClick={()=>{ if (window.confirm(`Supprimer l'image "${img.nom}" de la banque ? Les extras qui l'utilisent garderont leur photo actuelle, mais tu ne pourras plus la choisir pour de nouveaux extras.`)) { supprimerImageBanque(img.id); setBanqueImages(prev=>prev.filter(i=>i.id!==img.id)); } }}
                      style={{ position:"absolute", top:-6, right:-6, width:20, height:20, borderRadius:"50%", background:"#fff", border:"1px solid #b5382c", color:"#b5382c", fontSize:11, fontWeight:700, cursor:"pointer", display:"flex", alignItems:"center", justifyContent:"center", padding:0 }}>✕</button>
                  </div>
                ))}
                {banqueImages.length === 0 && <div style={{ fontSize:12, color:"#7f8b94" }}>Aucune image pour l'instant.</div>}
              </div>
              <label style={{ display:"inline-block", padding:"9px 16px", borderRadius:3, background:"#2270ab", color:"#fff", fontWeight:700, fontSize:13, cursor:"pointer" }}>
                📤 Ajouter une image
                <input type="file" accept="image/*" style={{ display:"none" }} onChange={e => {
                  const file = e.target.files[0];
                  if (!file) return;
                  compresserImage(file)
                    .then(url => setNouvelleImageBanque({ url, nom: file.name.replace(/\.[^.]+$/, "") }))
                    .catch(() => alert("Cette image n'a pas pu être traitée."));
                  e.target.value = "";
                }} />
              </label>
              {nouvelleImageBanque && (
                <div style={{ marginTop:10, background:"#f4f8fb", borderRadius:3, padding:12, border:"1px solid #d5dde3" }}>
                  <img src={nouvelleImageBanque.url} alt="" style={{ width:80, height:80, borderRadius:3, objectFit:"cover", marginBottom:8 }} />
                  <input value={nouvelleImageBanque.nom} onChange={e=>setNouvelleImageBanque(prev=>({...prev, nom:e.target.value}))}
                    placeholder="Nom de l'image" style={{ width:"100%", padding:"8px 10px", borderRadius:3, border:"1px solid #d5dde3", fontSize:13, boxSizing:"border-box", marginBottom:8 }} />
                  <div style={{ display:"flex", gap:8 }}>
                    <button onClick={()=>{
                        const id = "img_"+Date.now();
                        sauvegarderImageBanque(id, nouvelleImageBanque.nom || "Sans nom", nouvelleImageBanque.url);
                        setBanqueImages(prev=>[{ id, nom: nouvelleImageBanque.nom || "Sans nom", url: nouvelleImageBanque.url }, ...prev]);
                        setNouvelleImageBanque(null);
                      }} style={{ flex:1, padding:"8px", borderRadius:3, background:"#2270ab", color:"#fff", border:"none", fontWeight:700, fontSize:13, cursor:"pointer" }}>✓ Enregistrer</button>
                    <button onClick={()=>setNouvelleImageBanque(null)} style={{ padding:"8px 14px", borderRadius:3, background:"transparent", color:"#4c5b66", border:"1px solid #ddd", fontWeight:600, fontSize:13, cursor:"pointer" }}>Annuler</button>
                  </div>
                </div>
              )}
            </div>
          )}

          {ongletPropri === "extras" && (
            <div style={{ background:"#fff", border:"1px solid #e6e1d6", borderRadius:3, padding:"20px 16px", marginBottom:14 }}>
              <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:12 }}><div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:18, color:"#0d1a24", fontWeight:400 }}>🎁 Gérer les extras</div><span style={{ fontSize:11, color:"#2f7d56", background:"#eaf4ee", borderRadius:3, padding:"3px 10px", fontWeight:600 }}>✓ Enregistrement automatique</span></div>

              {extras.map((e, i) => (
                <div key={e.id} style={{ background:"#f4f8fb", borderRadius:3, padding:"12px 14px", marginBottom:10, border:"1px solid #d5dde3" }}>
                  {extraEnEdition === e.id ? (
                    /* Mode édition */
                    <div>
                      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:8, marginBottom:8 }}>
                        <div>
                          <label style={{ fontSize:12, fontWeight:600, color:"#1f5f93", marginBottom:3, display:"block" }}>Emoji</label>
                          <div style={{ display:"flex", gap:6 }}>
                            <input style={{ flex:1, padding:"8px", borderRadius:3, fontSize:18, border:"1px solid #d5dde3", textAlign:"center", boxSizing:"border-box" }} value={e.emoji}
                              onChange={ev=>setExtras(prev=>prev.map((x,j)=>j===i?{...x,emoji:ev.target.value}:x))} maxLength={2}/>
                            <button type="button" onClick={()=>setChoixEmojiExtraId(choixEmojiExtraId===e.id?null:e.id)} style={{ padding:"0 10px", borderRadius:3, border:"1px solid #d5dde3", background:"#f4f8fb", cursor:"pointer", fontSize:14 }}>😀</button>
                          </div>
                          {choixEmojiExtraId === e.id && <SelecteurEmoji onChoisir={em=>{ setExtras(prev=>prev.map((x,j)=>j===i?{...x,emoji:em}:x)); setChoixEmojiExtraId(null); }} />}
                        </div>
                        <div>
                          <label style={{ fontSize:12, fontWeight:600, color:"#1f5f93", marginBottom:3, display:"block" }}>Nom</label>
                          <input style={{ width:"100%", padding:"8px", borderRadius:3, fontSize:13, border:"1px solid #d5dde3", boxSizing:"border-box" }} value={e.nom}
                            onChange={ev=>setExtras(prev=>prev.map((x,j)=>j===i?{...x,nom:ev.target.value}:x))}/>
                        </div>
                      </div>
                      <div style={{ marginBottom:8 }}>
                        <label style={{ fontSize:12, fontWeight:600, color:"#1f5f93", marginBottom:3, display:"block" }}>Description</label>
                        <textarea style={{ width:"100%", padding:"8px", borderRadius:3, fontSize:12, border:"1px solid #d5dde3", boxSizing:"border-box", height:60, resize:"vertical" }} value={e.description}
                          onChange={ev=>setExtras(prev=>prev.map((x,j)=>j===i?{...x,description:ev.target.value}:x))}/>
                      </div>
                      <div style={{ marginBottom:8 }}>
                        <label style={{ fontSize:12, fontWeight:600, color:"#1f5f93", marginBottom:3, display:"block" }}>Image (optionnel, remplace l'emoji)</label>
                        <div style={{ display:"flex", alignItems:"center", gap:10 }}>
                          {e.image ? (
                            <img src={e.image} alt="" style={{ width:44, height:44, borderRadius:3, objectFit:"cover" }} />
                          ) : (
                            <div style={{ width:44, height:44, borderRadius:3, background:"#fff", border:"1px dashed #d5dde3", display:"flex", alignItems:"center", justifyContent:"center", fontSize:20 }}>{e.emoji}</div>
                          )}
                          <button onClick={()=>setChoixImageExtraId(choixImageExtraId===e.id?null:e.id)} style={{ padding:"7px 12px", borderRadius:3, background:"#e9f1f7", color:"#1f5f93", border:"1px solid #2f7fb8", fontWeight:600, fontSize:12, cursor:"pointer" }}>
                            🖼️ Choisir dans la banque
                          </button>
                          {e.image && (
                            <button onClick={()=>setExtras(prev=>prev.map((x,j)=>j===i?{...x,image:null}:x))} style={{ padding:"7px 12px", borderRadius:3, background:"transparent", color:"#b5382c", border:"1px solid #b5382c", fontWeight:600, fontSize:12, cursor:"pointer" }}>
                            Retirer
                          </button>
                          )}
                        </div>
                        {choixImageExtraId === e.id && (
                          <div style={{ display:"flex", flexWrap:"wrap", gap:8, marginTop:10, background:"#fff", borderRadius:3, padding:10, border:"1px solid #dfe4e8" }}>
                            {banqueImages.length === 0 && <div style={{ fontSize:12, color:"#7f8b94" }}>Banque vide — ajoute des images dans la carte ci-dessus.</div>}
                            {banqueImages.map(img => (
                              <img key={img.id} src={img.url} alt={img.nom} title={img.nom} onClick={()=>{ setExtras(prev=>prev.map((x,j)=>j===i?{...x,image:img.url}:x)); setChoixImageExtraId(null); }}
                                style={{ width:52, height:52, borderRadius:3, objectFit:"cover", cursor:"pointer", border: e.image===img.url ? "1px solid #1f5f93" : "1px solid #ddd" }} />
                            ))}
                          </div>
                        )}
                      </div>
                      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:8, marginBottom:10 }}>
                        <div>
                          <label style={{ fontSize:12, fontWeight:600, color:"#1f5f93", marginBottom:3, display:"block" }}>Tarif (€)</label>
                          <input type="number" min={0} style={{ width:"100%", padding:"8px", borderRadius:3, fontSize:13, border:"1px solid #d5dde3", boxSizing:"border-box" }} value={e.tarif}
                            onChange={ev=>setExtras(prev=>prev.map((x,j)=>j===i?{...x,tarif:+ev.target.value}:x))}/>
                        </div>
                        <div>
                          <label style={{ fontSize:12, fontWeight:600, color:"#1f5f93", marginBottom:3, display:"block" }}>Type</label>
                          <select style={{ width:"100%", padding:"8px", borderRadius:3, fontSize:13, border:"1px solid #d5dde3", boxSizing:"border-box" }} value={e.type}
                            onChange={ev=>setExtras(prev=>prev.map((x,j)=>j===i?{...x,type:ev.target.value}:x))}>
                            <option value="forfait">Forfait location</option>
                            <option value="personne">Par personne</option>
                          </select>
                        </div>
                      </div>
                      <div style={{ display:"flex", gap:8 }}>
                        <button onClick={()=>setExtraEnEdition(null)} style={{ flex:1, padding:"8px", borderRadius:3, background:"#2270ab", color:"#fff", border:"none", fontWeight:700, fontSize:13, cursor:"pointer" }}>✓ Valider</button>
                        <button onClick={()=>{ if (window.confirm(`Supprimer définitivement l'extra "${e.nom}" ? Cette action est immédiate et irréversible.`)) { supprimerExtra(e.id); setExtras(prev=>prev.filter((_,j)=>j!==i)); setExtraEnEdition(null); } }} style={{ padding:"8px 14px", borderRadius:3, background:"#faeeec", color:"#b5382c", border:"1px solid #b5382c", fontWeight:700, fontSize:13, cursor:"pointer" }}>🗑 Supprimer</button>
                      </div>
                    </div>
                  ) : (
                    /* Mode affichage */
                    <div style={{ display:"flex", alignItems:"center", gap:10 }}>
                      {e.image ? <img src={e.image} alt="" style={{ width:36, height:36, borderRadius:3, objectFit:"cover", flexShrink:0 }} /> : <div style={{ fontSize:26, flexShrink:0 }}>{e.emoji}</div>}
                      <div style={{ flex:1 }}>
                        <div style={{ fontWeight:700, fontSize:14, color:"#0d1a24" }}>{e.nom}</div>
                        <div style={{ fontSize:11, color:"#4c5b66", marginTop:1 }}>
                          {e.type==="personne"?`${e.tarif} €/pers`:`${e.tarif} € forfait`}
                        </div>
                        <div style={{ fontSize:11, color:"#6b7780", marginTop:1, fontStyle:"italic" }}>{e.description}</div>
                      </div>
                      <div style={{ display:"flex", flexDirection:"column", gap:6, alignItems:"center" }}>
                        {/* Toggle actif */}
                        <div onClick={()=>setExtras(prev=>prev.map((x,j)=>j===i?{...x,actif:!x.actif}:x))}
                          style={{ width:42, height:24, borderRadius:3, background:e.actif?"#2f7fb8":"#ddd", cursor:"pointer", position:"relative", transition:"background .2s", flexShrink:0 }}>
                          <div style={{ position:"absolute", top:3, left:e.actif?21:3, width:18, height:18, borderRadius:"50%", background:"#fff", transition:"left .2s", boxShadow:"0 1px 3px rgba(0,0,0,.2)" }}/>
                        </div>
                        {/* Modifier */}
                        <button onClick={()=>setExtraEnEdition(e.id)} style={{ width:30, height:30, borderRadius:3, border:"1px solid #1f5f93", background:"#eef3f7", color:"#1f5f93", cursor:"pointer", fontSize:14, fontWeight:700 }}>✏️</button>
                        {/* Supprimer direct */}
                        <button onClick={()=>{ if (window.confirm(`Supprimer définitivement l'extra "${e.nom}" ? Cette action est immédiate et irréversible. Pour le désactiver temporairement sans le perdre, utilise plutôt l'interrupteur à gauche.`)) { supprimerExtra(e.id); setExtras(prev=>prev.filter((_,j)=>j!==i)); } }} style={{ width:30, height:30, borderRadius:3, border:"none", background:"#faeeec", color:"#b5382c", cursor:"pointer", fontSize:14 }}aria-label={`Supprimer l'extra ${e.nom}`}>🗑</button>
                      </div>
                    </div>
                  )}
                  <div style={{ fontSize:10, color:e.actif?"#2f7fb8":"#6b7780", fontWeight:600, marginTop:6 }}>
                    {e.actif?"✓ Visible":"✗ Masqué"}
                  </div>
                </div>
              ))}

              {/* Formulaire ajout */}
              {ajoutExtraMode ? (
                <div style={{ background:"#fff", borderRadius:3, padding:"14px", border:"1px solid #2f7fb8", marginTop:8 }}>
                  <div style={{ fontWeight:700, color:"#1f5f93", fontSize:14, marginBottom:12 }}>Nouvel extra</div>
                  <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:8, marginBottom:8 }}>
                    <div>
                      <label style={{ fontSize:12, fontWeight:600, color:"#1f5f93", marginBottom:3, display:"block" }}>Emoji</label>
                      <div style={{ display:"flex", gap:6 }}>
                        <input style={{ flex:1, padding:"8px", borderRadius:3, fontSize:18, border:"1px solid #d5dde3", textAlign:"center", boxSizing:"border-box" }} value={nouvelExtra.emoji}
                          onChange={e=>setNouvelExtra(p=>({...p,emoji:e.target.value}))} maxLength={2}/>
                        <button type="button" onClick={()=>setChoixEmojiExtraId(choixEmojiExtraId==="__nouveau__"?null:"__nouveau__")} style={{ padding:"0 10px", borderRadius:3, border:"1px solid #d5dde3", background:"#f4f8fb", cursor:"pointer", fontSize:14 }}>😀</button>
                      </div>
                      {choixEmojiExtraId === "__nouveau__" && <SelecteurEmoji onChoisir={em=>{ setNouvelExtra(p=>({...p,emoji:em})); setChoixEmojiExtraId(null); }} />}
                    </div>
                    <div>
                      <label style={{ fontSize:12, fontWeight:600, color:"#1f5f93", marginBottom:3, display:"block" }}>Nom</label>
                      <input style={{ width:"100%", padding:"8px", borderRadius:3, fontSize:13, border:"1px solid #d5dde3", boxSizing:"border-box" }} value={nouvelExtra.nom} placeholder="Ex: Pétanque"
                        onChange={e=>setNouvelExtra(p=>({...p,nom:e.target.value}))}/>
                    </div>
                  </div>
                  <div style={{ marginBottom:8 }}>
                    <label style={{ fontSize:12, fontWeight:600, color:"#1f5f93", marginBottom:3, display:"block" }}>Description</label>
                    <textarea style={{ width:"100%", padding:"8px", borderRadius:3, fontSize:12, border:"1px solid #d5dde3", boxSizing:"border-box", height:55, resize:"vertical" }} value={nouvelExtra.description}
                      placeholder="Ce qui est inclus..." onChange={e=>setNouvelExtra(p=>({...p,description:e.target.value}))}/>
                  </div>
                  <div style={{ marginBottom:8 }}>
                    <label style={{ fontSize:12, fontWeight:600, color:"#1f5f93", marginBottom:3, display:"block" }}>Image (optionnel, remplace l'emoji)</label>
                    <div style={{ display:"flex", alignItems:"center", gap:10 }}>
                      {nouvelExtra.image ? (
                        <img src={nouvelExtra.image} alt="" style={{ width:44, height:44, borderRadius:3, objectFit:"cover" }} />
                      ) : (
                        <div style={{ width:44, height:44, borderRadius:3, background:"#f9f9f9", border:"1px dashed #d5dde3", display:"flex", alignItems:"center", justifyContent:"center", fontSize:20 }}>{nouvelExtra.emoji}</div>
                      )}
                      <button onClick={()=>setChoixImageExtraId(choixImageExtraId==="__nouveau__"?null:"__nouveau__")} style={{ padding:"7px 12px", borderRadius:3, background:"#e9f1f7", color:"#1f5f93", border:"1px solid #2f7fb8", fontWeight:600, fontSize:12, cursor:"pointer" }}>
                        🖼️ Choisir dans la banque
                      </button>
                      {nouvelExtra.image && (
                        <button onClick={()=>setNouvelExtra(p=>({...p,image:null}))} style={{ padding:"7px 12px", borderRadius:3, background:"transparent", color:"#b5382c", border:"1px solid #b5382c", fontWeight:600, fontSize:12, cursor:"pointer" }}>Retirer</button>
                      )}
                    </div>
                    {choixImageExtraId === "__nouveau__" && (
                      <div style={{ display:"flex", flexWrap:"wrap", gap:8, marginTop:10, background:"#f9f9f9", borderRadius:3, padding:10, border:"1px solid #dfe4e8" }}>
                        {banqueImages.length === 0 && <div style={{ fontSize:12, color:"#7f8b94" }}>Banque vide — ajoute des images dans la carte ci-dessus.</div>}
                        {banqueImages.map(img => (
                          <img key={img.id} src={img.url} alt={img.nom} title={img.nom} onClick={()=>{ setNouvelExtra(p=>({...p,image:img.url})); setChoixImageExtraId(null); }}
                            style={{ width:52, height:52, borderRadius:3, objectFit:"cover", cursor:"pointer", border: nouvelExtra.image===img.url ? "1px solid #1f5f93" : "1px solid #ddd" }} />
                        ))}
                      </div>
                    )}
                  </div>
                  <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:8, marginBottom:10 }}>
                    <div>
                      <label style={{ fontSize:12, fontWeight:600, color:"#1f5f93", marginBottom:3, display:"block" }}>Tarif (€)</label>
                      <input type="number" min={0} style={{ width:"100%", padding:"8px", borderRadius:3, fontSize:13, border:"1px solid #d5dde3", boxSizing:"border-box" }} value={nouvelExtra.tarif}
                        onChange={e=>setNouvelExtra(p=>({...p,tarif:+e.target.value}))}/>
                    </div>
                    <div>
                      <label style={{ fontSize:12, fontWeight:600, color:"#1f5f93", marginBottom:3, display:"block" }}>Type</label>
                      <select style={{ width:"100%", padding:"8px", borderRadius:3, fontSize:13, border:"1px solid #d5dde3", boxSizing:"border-box" }} value={nouvelExtra.type}
                        onChange={e=>setNouvelExtra(p=>({...p,type:e.target.value}))}>
                        <option value="forfait">Forfait location</option>
                        <option value="personne">Par personne</option>
                      </select>
                    </div>
                  </div>
                  <div style={{ display:"flex", gap:8 }}>
                    <button style={{ flex:1, padding:"9px", borderRadius:3, background:"#2270ab", color:"#fff", border:"none", fontWeight:700, fontSize:14, cursor:"pointer" }} onClick={()=>{
                      if(!nouvelExtra.nom) return;
                      setExtras(prev=>[...prev,{...nouvelExtra,id:"e"+Date.now()}]);
                      setNouvelExtra({nom:"",description:"",tarif:0,type:"forfait",emoji:"✨",image:null,actif:true});
                      setAjoutExtraMode(false);
                    }}>Ajouter</button>
                    <button style={{ padding:"9px 16px", borderRadius:3, background:"transparent", color:"#1f5f93", border:"1px solid #1f5f93", fontWeight:700, fontSize:14, cursor:"pointer" }} onClick={()=>setAjoutExtraMode(false)}>Annuler</button>
                  </div>
                </div>
              ) : (
                <button style={{ width:"100%", padding:"11px", borderRadius:3, background:"#2f7fb8", color:"#fff", border:"none", fontWeight:700, fontSize:14, cursor:"pointer", marginTop:8 }} onClick={()=>setAjoutExtraMode(true)}>
                  ➕ Ajouter un extra
                </button>
              )}
            </div>
          )}

                    {ongletPropri === "inventaire" && (
            <div style={card}>
              <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:6 }}><div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 18, color: "#0d1a24", fontWeight: 400 }}>🛋️ État des lieux</div><span style={{ fontSize:11, color:"#2f7d56", background:"#eaf4ee", borderRadius:3, padding:"3px 10px", fontWeight:600 }}>✓ Enregistrement automatique</span></div>
              <div style={{ fontSize: 13, color: "#4c5b66", marginBottom: 14, lineHeight: 1.5 }}>
                Photographiez chaque élément en bon état. Ces photos serviront de <strong>référence</strong> lors des états des lieux d'entrée et de sortie des locataires. Vous pouvez ajouter ou retirer des éléments selon votre mobilier.
              </div>
              {elementsEdl.map(item => (
                <div key={item} style={{ borderBottom: "1px solid #eef3f7", paddingBottom: 10, marginBottom: 10 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                    <div style={{ flex: 1 }}>
                      <PhotoUploader label={item} photos={inventaire[item] || []} onChange={photos => setInventaire(prev => ({ ...prev, [item]: photos }))} />
                    </div>
                    <button onClick={() => {
                      setElementsEdl(prev => prev.filter(e => e !== item));
                      setInventaire(prev => { const n = { ...prev }; delete n[item]; return n; });
                      supprimerInventaireItem(item);
                    }} style={{ marginLeft: 8, width: 28, height: 28, borderRadius: 3, border: "none", background: "#faeeec", color: "#b5382c", cursor: "pointer", fontSize: 13, flexShrink: 0 }} title="Retirer cet élément"aria-label={`Retirer ${item} de l'état des lieux`}>🗑</button>
                  </div>
                </div>
              ))}

              {/* Ajout d'un nouvel élément */}
              <div style={{ display: "flex", gap: 8, marginTop: 10, background: "#f4f8fb", borderRadius: 3, padding: "10px", border: "1px dashed #2f7fb8" }}>
                <input value={nouvelElementEdl} onChange={e => setNouvelElementEdl(e.target.value)}
                  onKeyDown={e => e.key === "Enter" && nouvelElementEdl.trim() && (setElementsEdl(prev => [...prev, nouvelElementEdl.trim()]), setNouvelElementEdl(""))}
                  placeholder="Ex: Plongeoir, Coussin de sol..." style={{ flex: 1, padding: "8px 10px", borderRadius: 3, fontSize: 13, border: "1px solid #d5dde3", boxSizing: "border-box" }} />
                <button onClick={() => { if (nouvelElementEdl.trim()) { setElementsEdl(prev => [...prev, nouvelElementEdl.trim()]); setNouvelElementEdl(""); } }}
                  style={{ padding: "8px 16px", borderRadius: 3, background: "#2270ab", color: "#fff", border: "none", fontWeight: 700, fontSize: 13, cursor: "pointer", flexShrink: 0 }}>+ Ajouter</button>
              </div>

              <div style={{ background: "#e9f1f7", borderRadius: 3, padding: "8px 12px", fontSize: 13, color: "#1f5f93", fontWeight: 600, marginTop: 12 }}>✓ {Object.values(inventaire).flat().length} photos enregistrées sur {elementsEdl.length} élément{elementsEdl.length > 1 ? "s" : ""}</div>
            </div>
          )}

          {ongletPropri === "reservations" && (() => {
            // ── Répartition des réservations par catégorie, façon Swimmy ──
            const aujourdhui = today();
            const categorie = r => {
              const st = r.statut || "acceptee"; // anciennes résas sans statut = acceptées
              if (st === "en_attente") return "attente";
              if (st === "refusee" || st === "annulee") return "autres";
              return r.date >= aujourdhui ? "avenir" : "passees";
            };
            const parCategorie = { attente: [], avenir: [], passees: [], autres: [] };
            reservations.forEach(r => parCategorie[categorie(r)].push(r));

            const onglets = [
              ["attente", "En attente", parCategorie.attente.length],
              ["avenir", "À venir", parCategorie.avenir.length],
              ["passees", "Passées", parCategorie.passees.length],
              ["autres", "Autres", parCategorie.autres.length],
            ];

            // Les passées et les annulées se lisent de la plus récente à la plus
            // ancienne ; les demandes en attente et les venues à venir dans l'ordre
            // chronologique, pour traiter d'abord ce qui arrive le plus tôt.
            const ordreDecroissant = filtreResas === "passees" || filtreResas === "autres";
            const liste = [...parCategorie[filtreResas]].sort((a, b) => {
              const cmpDate = a.date.localeCompare(b.date);
              if (cmpDate !== 0) return ordreDecroissant ? -cmpDate : cmpDate;
              return (a.heureDebut || 0) - (b.heureDebut || 0);
            });

            // Regroupement par date : une seule barre d'en-tête par journée
            const groupes = [];
            liste.forEach(r => {
              const dernier = groupes[groupes.length - 1];
              if (dernier && dernier[0] === r.date) dernier[1].push(r);
              else groupes.push([r.date, [r]]);
            });

            const dateLongue = iso => {
              const [a, m, j] = iso.split("-");
              return new Date(+a, +m - 1, +j).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
            };
            const messageVide = {
              attente: "Aucune demande en attente. 🎉",
              avenir: "Aucune réservation à venir pour le moment.",
              passees: "Aucune réservation passée.",
              autres: "Aucune réservation refusée ou annulée.",
            }[filtreResas];

            return (
            <div style={card}>
              <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 18, color: "#0d1a24", marginBottom: 12, fontWeight: 400 }}>📋 Réservations</div>

              {/* Filtres par catégorie, avec le nombre de réservations concernées */}
              <div role="tablist" aria-label="Filtrer les réservations" style={{ display: "flex", flexWrap: "wrap", gap: 7, marginBottom: 16 }}>
                {onglets.map(([cle, libelle, nombre]) => {
                  const actif = filtreResas === cle;
                  const alerte = cle === "attente" && nombre > 0;
                  return (
                    <button key={cle} role="tab" aria-selected={actif} onClick={() => setFiltreResas(cle)}
                      style={{ padding: "7px 15px", borderRadius: 3, fontSize: 13, fontWeight: 700, cursor: "pointer",
                        border: `1px solid ${actif ? "#1f5f93" : alerte ? "#e2b55c" : "#d5dde3"}`,
                        background: actif ? "#2270ab" : alerte ? "#fbf5ea" : "#fff",
                        color: actif ? "#fff" : alerte ? "#77500f" : "#1f5f93" }}>
                      {alerte && !actif ? "🔔 " : ""}{libelle}
                      <span style={{ marginLeft: 6, fontSize: 11, opacity: actif ? 0.85 : 0.7 }}>({nombre})</span>
                    </button>
                  );
                })}
              </div>

              {groupes.length === 0 ? (
                <div style={{ color: "#4c5b66", fontSize: 14, textAlign: "center", padding: "24px 0" }}>{messageVide}</div>
              ) : groupes.map(([dateGroupe, resasDuJour]) => (
                <div key={dateGroupe} style={{ marginBottom: 18 }}>
                  {/* Barre de date façon Swimmy */}
                  <div style={{ background: "#2270ab", color: "#fff", borderRadius: 3, padding: "8px 14px", fontWeight: 800, fontSize: 14, marginBottom: 10 }}>
                    {dateLongue(dateGroupe)}
                  </div>
                  {resasDuJour.map(r => {
                const noteP = notesLocataires[r.ref];
                const sessionPassee = sessionTerminee(r);
                const statut = r.statut || "acceptee"; // anciennes résas sans statut = acceptées par défaut
                const badgeStatut = {
                  en_attente: { bg:"#fbf5ea", color:"#77500f", border:"#e2b55c", label:"⏳ En attente" },
                  acceptee: { bg:"#e9f1f7", color:"#1f5f93", border:"#2f7fb8", label:"✓ Acceptée" },
                  refusee: { bg:"#faeeec", color:"#a8322a", border:"#b5382c", label:"✗ Refusée" },
                  annulee: { bg:"#f5f5f5", color:"#5c6a75", border:"#ccc", label:"🚫 Annulée" },
                }[statut];
                return (
                  <div key={r.ref} style={{ background: statut==="en_attente" ? "#fffdf5" : "#f4f8fb", borderRadius: 3, padding: "12px 14px", marginBottom: 12, border: statut==="en_attente" ? "1px solid #e2b55c" : "1px solid #d5dde3" }}>
                    <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start" }}>
                      <div style={{ fontWeight: 700, color: "#1f5f93", fontSize: 13 }}>{r.ref}</div>
                      <div style={{ display:"flex", gap:4, flexWrap:"wrap", justifyContent:"flex-end" }}>
                        {/* Badge paiement */}
                        {r.verificationCanal === "email" && (
                          <span title="Le code a été envoyé par email : le numéro de téléphone n'a pas été confirmé joignable." style={{ fontSize:11, fontWeight:700, padding:"3px 9px", borderRadius:3, background:"#fbf5ea", color:"#77500f", border:"1px solid #e2b55c" }}>
                            📧 Tél. non vérifié
                          </span>
                        )}
                        {r.note && (
                          <span title={r.commentaire || ""} style={{ fontSize:11, fontWeight:700, padding:"3px 9px", borderRadius:3, background:"#fbf5ea", color:"#77500f", border:"1px solid #e2b55c" }}>
                            {"⭐".repeat(r.note)} avis client
                          </span>
                        )}
                        {r.commentaire && (
                          <div style={{ width:"100%", fontSize:12, color:"#4c5b66", fontStyle:"italic", background:"#faf7f1", borderRadius:3, padding:"6px 10px", marginTop:4 }}>
                            💬 « {r.commentaire} »
                          </div>
                        )}
                        {r.paiement?.rembourse && (
                          <span style={{ fontSize:11, fontWeight:700, padding:"3px 9px", borderRadius:3, background:"#f0e6ff", color:"#6b3fa0", border:"1px solid #b088e0" }} title={r.paiement.dateRemboursement ? new Date(r.paiement.dateRemboursement).toLocaleDateString("fr-FR") : ""}>
                            ↩️ Remboursée {formatEur(r.paiement.montantRembourseStripe)}
                          </span>
                        )}
                        {r.paiement && (
                          r.paiement.statut === "paye"
                            ? <span style={{ fontSize:11, fontWeight:700, padding:"3px 9px", borderRadius:3, background:"#e9f1f7", color:"#1f5f93", border:"1px solid #2f7fb8" }}>💳 Payée</span>
                          : (r.paiement.url && statut === "acceptee")
                            ? <span style={{ fontSize:11, fontWeight:700, padding:"3px 9px", borderRadius:3, background:"#fbf5ea", color:"#77500f", border:"1px solid #e2b55c" }}>💳 Lien envoyé, non payée</span>
                          : null
                        )}
                        <span style={{ fontSize:11, fontWeight:700, padding:"3px 9px", borderRadius:3, background:badgeStatut.bg, color:badgeStatut.color, border:`1px solid ${badgeStatut.border}` }}>
                          {badgeStatut.label}
                        </span>
                      </div>
                    </div>
                    <div style={{ fontSize: 13, color: "#0d1a24", marginTop: 2 }}>{r.prenom} {r.nom} · {r.email}</div>
                    {comptes[r.email]?.ville && <div style={{ fontSize: 11, color: "#4c5b66" }}>📍 {comptes[r.email]?.codePostal} {comptes[r.email]?.ville}</div>}
                    <div style={{ fontSize: 12, color: "#4c5b66" }}>{r.date} · {padH(r.heureDebut ?? parseInt(r.heureDebut))} → {padH(r.heureFin ?? parseInt(r.heureFin))}</div>
                    <div style={{ fontSize: 12, color: "#4c5b66" }}>{r.adultes} adulte{r.adultes > 1 ? "s" : ""}{r.enfants12 > 0 ? ` + ${r.enfants12} enfant` : ""} · {formatEur(r.prix)}</div>
                    {r.demandeISO && <div style={{ fontSize: 11, color: "#aabbc0", marginTop: 2 }}>
                      🕐 Demande reçue le {new Date(r.demandeISO).toLocaleDateString("fr-FR")} à {new Date(r.demandeISO).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}
                    </div>}
                    {/* ── État des lieux de sortie signé : récap + validation par la propriétaire ── */}
                    {r.edlSortie && !r.edlValideProprio && (
                      <div style={{ marginTop: 10, background: "#fbf5ea", border: "1px solid #e2b55c", borderRadius: 3, padding: "12px 14px" }}>
                        <div style={{ fontWeight: 700, color: "#77500f", fontSize: 13, marginBottom: 8 }}>📋 État des lieux de sortie à valider</div>
                        {(() => {
                          const anomalies = Object.entries(r.edlSortie.reponses || {}).filter(([, rep]) => !rep.present || !rep.fonctionnel);
                          return anomalies.length > 0 ? (
                            <div style={{ marginBottom: 8 }}>
                              {anomalies.map(([item, rep]) => (
                                <div key={item} style={{ fontSize: 12, color: "#a8322a", background: "#faeeec", borderRadius: 3, padding: "5px 9px", marginBottom: 4 }}>
                                  ⚠️ {item} : {!rep.present ? "absent" : "présent"}{!rep.fonctionnel ? ", non fonctionnel" : ""}
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div style={{ fontSize: 12, color: "#2f7d56", marginBottom: 8 }}>✅ Tous les éléments indiqués présents et fonctionnels.</div>
                          );
                        })()}
                        {r.edlSortie.commentaire && <div style={{ fontSize: 12, color: "#4c5b66", fontStyle: "italic", marginBottom: 8 }}>💬 « {r.edlSortie.commentaire} »</div>}
                        {r.descriptionCasse && <div style={{ fontSize: 12, color: "#a8322a", marginBottom: 8 }}><strong>Dégât signalé :</strong> {r.descriptionCasse}</div>}
                        {r.edlSortie.signature && (
                          <div style={{ marginBottom: 8 }}>
                            <div style={{ fontSize: 11, color: "#4c5b66", marginBottom: 3 }}>Signature du locataire :</div>
                            <img src={r.edlSortie.signature} alt="Signature" style={{ height: 50, background: "#fff", borderRadius: 3, border: "1px solid #dfe4e8", padding: 4 }} />
                          </div>
                        )}
                        <button onClick={() => {
                          // Validation après le tour de la piscine — action explicite de la propriétaire
                          setReservations(prev => {
                            const next = prev.map(x => x.ref === r.ref ? { ...x, edlValideProprio: true, edlValideDate: new Date().toISOString() } : x);
                            const updated = next.find(x => x.ref === r.ref);
                            if (updated) sauvegarderReservation(updated);
                            return next;
                          });
                        }} style={{ width: "100%", padding: "9px", borderRadius: 3, background: "#2f7d56", color: "#fff", border: "none", fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
                          ✓ J'ai fait le tour, je valide l'état des lieux
                        </button>
                        <button onClick={() => imprimerEtatDesLieux(r)} style={{ width: "100%", marginTop: 6, padding: "8px", borderRadius: 3, background: "#fff", color: "#1f5f93", border: "1px solid #1f5f93", fontWeight: 700, fontSize: 12, cursor: "pointer" }}>
                          📄 Récapitulatif PDF
                        </button>
                      </div>
                    )}
                    {r.edlValideProprio && (
                      <div style={{ marginTop: 8 }}>
                        <div style={{ fontSize: 12, color: "#2f7d56", background: "#eaf4ee", borderRadius: 3, padding: "6px 10px" }}>
                          ✅ État des lieux validé{r.edlValideDate ? ` le ${new Date(r.edlValideDate).toLocaleDateString("fr-FR")}` : ""}
                        </div>
                        <button onClick={() => imprimerEtatDesLieux(r)} style={{ width: "100%", marginTop: 6, padding: "8px", borderRadius: 3, background: "#fff", color: "#1f5f93", border: "1px solid #1f5f93", fontWeight: 700, fontSize: 12, cursor: "pointer" }}>
                          📄 Récapitulatif PDF
                        </button>
                      </div>
                    )}
                    {r.note && <div style={{ fontSize: 12, color: "#8a5d10", marginTop: 4 }}>💬 {"⭐".repeat(r.note)}{r.commentaire && ` — "${r.commentaire}"`}</div>}
                    {r.photosCasse && r.photosCasse.length > 0 && <div style={{ marginTop: 5, background: "#faeeec", borderRadius: 3, padding: "5px 10px", fontSize: 12, color: "#b5382c" }}>⚠️ Casse : {r.descriptionCasse || "sans description"}</div>}

                    {/* Boutons accepter / refuser pour les demandes en attente */}
                    {statut === "en_attente" && (
                      refusEnCoursRef === r.ref ? (
                        <div style={{ marginTop:10, background:"#fff", borderRadius:3, padding:"12px", border:"1px solid #b5382c" }}>
                          <div style={{ fontWeight:700, color:"#a8322a", fontSize:13, marginBottom:8 }}>Motif du refus (optionnel)</div>
                          <textarea value={motifRefusVal} onChange={e=>setMotifRefusVal(e.target.value)} placeholder="Ex: créneau finalement indisponible..."
                            style={{ ...inp, height:60, resize:"vertical", fontSize:12, marginBottom:8 }}/>
                          <div style={{ display:"flex", gap:8 }}>
                            <button style={{ flex:1, padding:"9px", borderRadius:3, background:"#b5382c", color:"#fff", border:"none", fontWeight:700, fontSize:13, cursor:"pointer" }}
                              onClick={() => { refuserReservation(r.ref, motifRefusVal); setRefusEnCoursRef(null); setMotifRefusVal(""); }}>
                              Confirmer le refus
                            </button>
                            <button style={{ ...btnS, marginTop:0, fontSize:13, padding:"9px" }} onClick={() => { setRefusEnCoursRef(null); setMotifRefusVal(""); }}>Annuler</button>
                          </div>
                        </div>
                      ) : (
                        <div style={{ display:"flex", gap:8, marginTop:10 }}>
                          <button style={{ flex:1, padding:"10px", borderRadius:3, background:"#2f7fb8", color:"#fff", border:"none", fontWeight:700, fontSize:13, cursor:"pointer" }}
                            onClick={() => accepterReservation(r.ref)}>
                            ✓ Accepter
                          </button>
                          <button style={{ flex:1, padding:"10px", borderRadius:3, background:"#fff", color:"#b5382c", border:"1px solid #b5382c", fontWeight:700, fontSize:13, cursor:"pointer" }}
                            onClick={() => setRefusEnCoursRef(r.ref)}>
                            ✗ Refuser
                          </button>
                        </div>
                      )
                    )}

                    {/* Annulation d'une réservation déjà acceptée — avec règles selon délai */}
                    {statut === "acceptee" && !sessionPassee && (() => {
                      const pen = calculerPenalite(r);
                      return annulEnCoursRef === r.ref ? (
                        <div style={{ marginTop:10, background:"#fff", borderRadius:3, padding:"12px", border:"1px solid #b5382c" }}>
                          <div style={{ fontWeight:700, color:"#a8322a", fontSize:13, marginBottom:6 }}>Annulation propriétaire</div>
                          {/* Règles de pénalité si le locataire a demandé l'annulation */}
                          <div style={{ background:"#faeeec", borderRadius:3, padding:"8px 10px", marginBottom:10, fontSize:12, color:"#a8322a", lineHeight:1.6 }}>
                            <strong>Si annulation à votre initiative :</strong> remboursement intégral au locataire (aucune pénalité).<br/>
                            <strong>Si annulation demandée par le locataire :</strong> {pen.impossible ? "Session déjà commencée." : pen.label}.
                            {!pen.impossible && pen.taux > 0 && <> Retenu : <strong>{formatEur(pen.retenu)}</strong> · Remboursé : <strong>{formatEur(pen.rembourse)}</strong></>}
                          </div>
                          <label style={{ display:"flex", alignItems:"center", gap:8, marginBottom:8, cursor:"pointer" }}>
                            <input type="checkbox" checked={annulationParLocataireVal} onChange={e=>setAnnulationParLocataireVal(e.target.checked)} style={{ accentColor:"#2270ab" }}/>
                            <span style={{ fontSize:12, color:"#0d1a24" }}>Le locataire m'a demandé d'annuler (pénalités ci-dessus s'appliquent)</span>
                          </label>
                          <textarea value={motifAnnulVal} onChange={e=>setMotifAnnulVal(e.target.value)} placeholder="Ex: force majeure, indisponibilité imprévue..."
                            style={{ ...inp, height:60, resize:"vertical", fontSize:12, marginBottom:8 }}/>
                          <div style={{ display:"flex", gap:8 }}>
                            <button style={{ flex:1, padding:"9px", borderRadius:3, background:"#b5382c", color:"#fff", border:"none", fontWeight:700, fontSize:13, cursor:"pointer" }}
                              onClick={async () => {
                                const montantRemb = annulationParLocataireVal && !pen.impossible ? pen.rembourse : montantEncaisse(r);
                                const montantRet = annulationParLocataireVal && !pen.impossible ? pen.retenu : 0;
                                let updated = { ...r, statut:"annulee", motifAnnulation: motifAnnulVal||"", annulationParLocataire: annulationParLocataireVal, montantRetenu: montantRet, montantRembourse: montantRemb, penaliteTaux: annulationParLocataireVal && !pen.impossible ? pen.taux : 0 };
                                setReservations(prev => prev.map(x => x.ref===r.ref?updated:x));
                                await sauvegarderReservation(updated); // avant le remboursement, qui relit la réservation
                                // Remboursement automatique Stripe si déjà payée
                                if (r.paiement?.statut === "paye" && montantRemb > 0) {
                                  try {
                                    const rep = await fetch('/api/paiement', {
                                      method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
                                      body: JSON.stringify({ action: 'rembourser', ref: r.ref, montant: montantRemb }),
                                    });
                                    if (rep.ok) {
                                      const d = await rep.json();
                                      updated = { ...updated, paiement: { ...updated.paiement, rembourse: true, montantRembourseStripe: d.montantRembourse } };
                                      setReservations(prev => prev.map(x => x.ref===r.ref?updated:x));
                                    } else {
                                      const err = await rep.json().catch(()=>({}));
                                      console.error('Remboursement automatique échoué:', err);
                                      alert(`Le remboursement automatique a échoué (${err.error || "erreur inconnue"}). À faire manuellement depuis Stripe.`);
                                    }
                                  } catch (e) {
                                    console.error('Erreur réseau remboursement:', e);
                                    alert("Erreur réseau lors du remboursement. À faire manuellement depuis Stripe si besoin.");
                                  }
                                }
                                envoyerEmailAnnulation(updated);
                                setAnnulEnCoursRef(null); setMotifAnnulVal(""); setAnnulationParLocataireVal(false);
                              }}>
                              Confirmer l'annulation
                            </button>
                            <button style={{ ...btnS, marginTop:0, fontSize:13, padding:"9px" }} onClick={() => { setAnnulEnCoursRef(null); setMotifAnnulVal(""); setAnnulationParLocataireVal(false); }}>Annuler</button>
                          </div>
                        </div>
                      ) : (
                        <button style={{ marginTop:10, width:"100%", padding:"9px", borderRadius:3, background:"#fff", color:"#b5382c", border:"1px solid #b5382c", fontWeight:700, fontSize:13, cursor:"pointer" }}
                          onClick={() => setAnnulEnCoursRef(r.ref)}>
                          🚫 Annuler cette réservation
                        </button>
                      )
                    })()}

                    {/* Remboursement commercial après la location */}
                    {sessionPassee && statut === "acceptee" && (
                      rembRef === r.ref ? (
                        <div style={{ marginTop:10, background:"#f4f8fb", borderRadius:3, padding:"12px", border:"1px solid #2f7fb8" }}>
                          <div style={{ fontWeight:700, color:"#1f5f93", fontSize:13, marginBottom:6 }}>💸 Remboursement commercial</div>
                          <div style={{ fontSize:12, color:"#4c5b66", marginBottom:10, lineHeight:1.6 }}>
                            Total payé : <strong>{formatEur(r.totalGeneral||r.prix)}</strong><br/>
                            Frais de gestion : <strong>25%</strong> du montant remboursé<br/>
                            {rembMontant && parseFloat(rembMontant) > 0 && (
                              <>Net versé au locataire : <strong style={{ color:"#1f5f93" }}>{formatEur(parseFloat(rembMontant)*0.75)}</strong> (frais : {formatEur(parseFloat(rembMontant)*0.25)})</>
                            )}
                          </div>
                          <label style={{ fontSize:12, color:"#4c5b66", marginBottom:4, display:"block" }}>Montant à rembourser (avant frais)</label>
                          <input type="number" min="0" max={r.totalGeneral||r.prix} value={rembMontant} onChange={e=>setRembMontant(e.target.value)}
                            style={{ ...inp, marginBottom:10 }} placeholder="Ex: 20"/>
                          <div style={{ display:"flex", gap:8 }}>
                            <button onClick={()=>appliquerRemboursement(r.ref)}
                              style={{ flex:1, padding:"9px", borderRadius:3, background:"#2270ab", color:"#fff", border:"none", fontWeight:700, fontSize:13, cursor:"pointer" }}>
                              ✓ Valider le remboursement
                            </button>
                            <button onClick={()=>{ setRembRef(null); setRembMontant(""); }}
                              style={{ ...btnS, marginTop:0, fontSize:13, padding:"9px" }}>Annuler</button>
                          </div>
                        </div>
                      ) : !r.remboursementCommercial ? (
                        <button onClick={()=>{ setRembRef(r.ref); setRembMontant(""); }}
                          style={{ marginTop:10, width:"100%", padding:"9px", borderRadius:3, background:"none", border:"1px solid #2f7fb8", color:"#1f5f93", fontSize:12, fontWeight:600, cursor:"pointer" }}>
                          💸 Effectuer un remboursement commercial
                        </button>
                      ) : (
                        <div style={{ marginTop:10, background:"#e9f1f7", borderRadius:3, padding:"8px 12px", fontSize:12, color:"#1f5f93" }}>
                          ✅ Remboursement de {formatEur(r.remboursementCommercial.montantDemande)} effectué
                          (net versé : {formatEur(r.remboursementCommercial.netRembourse)} · frais : {formatEur(r.remboursementCommercial.fraisGestion)})
                        </div>
                      )
                    )}
                    {noteP ? (
                      <div style={{ marginTop: 8, background: "#e9f1f7", borderRadius: 3, padding: "7px 10px" }}>
                        <div style={{ fontSize: 12, fontWeight: 700, color: "#1f5f93" }}>Votre note : {"⭐".repeat(noteP.note)}{noteP.note >= 4 ? <span style={{ color: "#2f7fb8", marginLeft: 6 }}>✓ Code accordé</span> : <span style={{ color: "#b5382c", marginLeft: 6 }}>✗ Code refusé</span>}</div>
                        {noteP.commentaire && <div style={{ fontSize: 11, color: "#4c5b66" }}>"{noteP.commentaire}"</div>}
                      </div>
                    ) : sessionPassee && statut === "acceptee" && (
                      noteEnCoursRef === r.ref ? (
                        <div style={{ marginTop: 10, background: "#f4f8fb", borderRadius: 3, padding: "12px", border: "1px solid #d5dde3" }}>
                          <div style={{ fontWeight: 700, color: "#1f5f93", fontSize: 13, marginBottom: 8 }}>⭐ Notez ce locataire</div>
                          <Stars value={noteProprioVal} onChange={setNoteProprioVal} />
                          {noteProprioVal > 0 && <div style={{ marginTop: 6, padding: "5px 10px", borderRadius: 3, fontSize: 12, fontWeight: 600, background: noteProprioVal >= 4 ? "#e9f1f7" : "#faeeec", color: noteProprioVal >= 4 ? "#1f5f93" : "#b5382c", border: `1px solid ${noteProprioVal >= 4 ? "#2f7fb8" : "#b5382c"}`, marginBottom: 8, textAlign: "center" }}>{noteProprioVal >= 4 ? `✓ Code promo accordé (${noteProprioVal === 5 ? "-10%" : "-5%"})` : "✗ Pas de code promo"}</div>}
                          <textarea value={commentaireProprioVal} onChange={e => setCommentaireProprioVal(e.target.value)} placeholder="Commentaire..." style={{ ...inp, height: 60, resize: "vertical", fontSize: 12, marginBottom: 8 }} />
                          <div style={{ display: "flex", gap: 8 }}>
                            <button style={{ ...btnP, marginTop: 0, fontSize: 13, padding: "9px" }} onClick={() => soumettreNoteLocataire(r.ref)}>Valider</button>
                            <button style={{ ...btnS, marginTop: 0, fontSize: 13, padding: "9px" }} onClick={() => { setNoteEnCoursRef(null); setNoteProprioVal(0); setCommentaireProprioVal(""); }}>Annuler</button>
                          </div>
                        </div>
                      ) : (
                        <button style={{ marginTop: 10, width: "100%", padding: "8px", borderRadius: 3, background: "#2270ab", color: "#fff", border: "none", fontSize: 13, fontWeight: 600, cursor: "pointer" }} onClick={() => { setNoteEnCoursRef(r.ref); setNoteProprioVal(0); setCommentaireProprioVal(""); }}>⭐ Noter ce locataire</button>
                      )
                    )}
                    {/* Facture côté proprio — même contenu que le locataire */}
                    {estPayee(r) && (
                      <button onClick={() => imprimerFactureA4(r, extras)}
                        style={{ marginTop: 8, width: "100%", padding: "7px", borderRadius: 3, background: "#f4f8fb", color: "#1f5f93", border: "1px solid #1f5f93", fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
                        🧾 Voir / Imprimer la facture
                      </button>
                    )}
                    <div style={{ fontSize: 11, color: "#6b7780", marginTop: 5 }}>🔒 Tampon : {padH(parseFloat(r.heureDebut) - TAMPON)} – {padH(parseFloat(r.heureFin) + TAMPON)}</div>
                  </div>
                );
                  })}
                </div>
              ))}
            </div>
            );
          })()}

          {ongletPropri === "stats" && <StatsAvancees reservations={reservations} comptes={comptes} extras={extras} />}


                    <button style={btnS} onClick={() => setMode("accueil")}>← Accueil</button>
          <button style={{ background:"transparent", color:"#b5382c", border:"1px solid #b5382c", borderRadius:3, padding:"11px 24px", fontSize:14, fontWeight:600, cursor:"pointer", width:"100%", marginTop:8 }}
            onClick={() => { if (adminConnecte) deconnecterAdmin(); if (proprioConnecte) deconnecterProprio(); }}>🔓 Se déconnecter</button>
          <PiedDePageLegal origine="proprio" />
        </div>
      </div>
    );
  }

  // ── ÉTAPE 1 : Calendrier + horaires ──────────────────────────────────────
  if (mode === "locataire" && step === 1) return (
    <div style={{ fontFamily: "Figtree,sans-serif", background: "#faf7f1", minHeight: "100vh" }}>
      <Header showSteps={true} />
      <div style={{ padding:"28px 20px 48px", maxWidth:760, margin:"0 auto" }}>
        {/* Infos locataire */}
        <div style={card}>
          <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 24, color: "#0d1a24", marginBottom: 14, fontWeight: 400 }}>Votre réservation</div>
          {!compteConnecte && (
            <div style={{ background: "#eef3f7", borderRadius: 3, padding: "10px 12px", marginBottom: 12, fontSize: 15, color: "#1f5f93" }}>
              Déjà un compte ? <a href="#" onClick={e => { e.preventDefault(); setAuthMode("login"); setMode("auth"); }} style={{ color: "#1f5f93", fontWeight: 700 }}>Connectez-vous</a> pour retrouver vos réservations facilement.
            </div>
          )}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 10 }}>
            <div><label style={lbl}>Prénom *</label><input style={{ ...inp, border: erreurs.prenom ? "1px solid #b5382c" : "1px solid #d5dde3" }} value={form.prenom} onChange={e => setF("prenom", e.target.value)} />{erreurs.prenom && <div style={{ color: "#b5382c", fontSize: 13 }}>{erreurs.prenom}</div>}</div>
            <div><label style={lbl}>Nom *</label><input style={{ ...inp, border: erreurs.nom ? "1px solid #b5382c" : "1px solid #d5dde3" }} value={form.nom} onChange={e => setF("nom", e.target.value)} />{erreurs.nom && <div style={{ color: "#b5382c", fontSize: 13 }}>{erreurs.nom}</div>}</div>
          </div>
          <div style={{ marginBottom: 10 }}>
            <label style={lbl}>Email *</label>
            <input style={{ ...inp, border: erreurs.email ? "1px solid #b5382c" : "1px solid #d5dde3" }} type="email" value={form.email}
              onChange={e => {
                setF("email", e.target.value);
                emailVerifie.current = "";
                setEmailExistant(false);
                setLoginInlineMode(false);
                setLoginInlineMdp("");
                setLoginInlineErreur("");
              }}
              onBlur={async e => {
                // Détecter si l'email correspond à un compte existant
                const val = e.target.value.trim().toLowerCase();
                if (compteConnecte || emailVerifie.current === val) return;
                emailVerifie.current = val;
                const existe = await compteExiste(val);
                if (emailVerifie.current === val && existe) { setEmailExistant(true); setLoginInlineMode(true); }
              }} />
            {erreurs.email && <div style={{ color: "#b5382c", fontSize: 13 }}>{erreurs.email}</div>}
          </div>
          <div style={{ marginBottom: 10 }}>
            <label style={lbl}>Téléphone *</label>
            <input style={inp} type="tel" value={form.telephone} onChange={e => setF("telephone", e.target.value)} />
            {erreurs.telephone && <div style={{ color: "#b5382c", fontSize: 13 }}>{erreurs.telephone}</div>}
          </div>

          {/* Bloc compte : connexion ou création selon si l'email existe déjà */}
          {!compteConnecte && form.email.includes("@") && (
            emailExistant ? (
              /* Email déjà connu → proposer la connexion */
              <div style={{ background: "#fbf5ea", border: "1px solid #e2b55c", borderRadius: 3, padding: "14px 16px", marginBottom: 10 }}>
                <div style={{ fontWeight: 700, color: "#77500f", fontSize: 16, marginBottom: 6 }}>Compte existant détecté</div>
                <div style={{ fontSize: 15, color: "#4c5b66", marginBottom: 10 }}>
                  Un compte existe déjà pour <strong>{form.email}</strong>. Entrez votre mot de passe pour continuer.
                </div>
                <label style={lbl}>Mot de passe</label>
                <input type="password" value={loginInlineMdp} onChange={e => { setLoginInlineMdp(e.target.value); setLoginInlineErreur(""); }}
                  style={{ ...inp, border: erreurs.mdp ? "1px solid #b5382c" : "1px solid #d5dde3", marginBottom: 6 }}
                  placeholder="Votre mot de passe" />
                {erreurs.mdp && <div style={{ color: "#b5382c", fontSize: 14 }}>{erreurs.mdp}</div>}
                <button onClick={e => { e.preventDefault(); setResetEmail(form.email); ouvrirReset("locataire"); }}
                  style={{ background: "none", border: "none", color: "#4c5b66", fontSize: 14, cursor: "pointer", textDecoration: "underline", padding: 0, marginTop: 4 }}>
                  Mot de passe oublié ?
                </button>
              </div>
            ) : (
              /* Nouvel email → créer le compte */
              <div style={{ background: "#f4f8fb", border: "1px solid #2f7fb8", borderRadius: 3, padding: "14px 16px", marginBottom: 10 }}>
                <div style={{ fontWeight: 700, color: "#1f5f93", fontSize: 16, marginBottom: 4 }}>Création de votre compte</div>
                <div style={{ fontSize: 14, color: "#4c5b66", marginBottom: 12 }}>
                  Un compte sera créé automatiquement pour retrouver vos réservations.
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 8 }}>
                  <div>
                    <label style={lbl}>Adresse *</label>
                    <input style={{ ...inp, border: erreurs.adresse ? "1px solid #b5382c" : "1px solid #d5dde3" }} value={form.adresse || ""} onChange={e => setF("adresse", e.target.value)} placeholder="Rue, numéro" />
                    {erreurs.adresse && <div style={{ color: "#b5382c", fontSize: 13 }}>{erreurs.adresse}</div>}
                  </div>
                  <div>
                    <label style={lbl}>Code postal *</label>
                    <input style={{ ...inp, border: erreurs.codePostal ? "1px solid #b5382c" : "1px solid #d5dde3" }} maxLength={5} value={form.codePostal || ""} onChange={e => setF("codePostal", e.target.value)} />
                    {erreurs.codePostal && <div style={{ color: "#b5382c", fontSize: 13 }}>{erreurs.codePostal}</div>}
                  </div>
                </div>
                <div style={{ marginBottom: 10 }}>
                  <label style={lbl}>Ville *</label>
                  <input style={{ ...inp, border: erreurs.ville ? "1px solid #b5382c" : "1px solid #d5dde3" }} value={form.ville || ""} onChange={e => setF("ville", e.target.value)} />
                  {erreurs.ville && <div style={{ color: "#b5382c", fontSize: 13 }}>{erreurs.ville}</div>}
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <div>
                    <label style={{ ...lbl, whiteSpace: "nowrap" }}>Mot de passe *</label>
                    <input type="password" value={formMdp.motdepasse} onChange={e => setFormMdp(p => ({ ...p, motdepasse: e.target.value }))}
                      style={{ ...inp, border: erreurs.mdp ? "1px solid #b5382c" : "1px solid #d5dde3" }} placeholder="8 caractères min." />
                    {erreurs.mdp && <div style={{ color: "#b5382c", fontSize: 13 }}>{erreurs.mdp}</div>}
                  </div>
                  <div>
                    <label style={lbl}>Confirmer *</label>
                    <input type="password" value={formMdp.motdepasse2} onChange={e => setFormMdp(p => ({ ...p, motdepasse2: e.target.value }))}
                      style={{ ...inp, border: erreurs.mdp2 ? "1px solid #b5382c" : "1px solid #d5dde3" }} placeholder="••••••••" />
                    {erreurs.mdp2 && <div style={{ color: "#b5382c", fontSize: 13 }}>{erreurs.mdp2}</div>}
                  </div>
                </div>
              </div>
            )
          )}

          {compteConnecte && (
            <div style={{ background: "#e9f1f7", borderRadius: 3, padding: "10px 12px", marginBottom: 10, fontSize: 15, color: "#1f5f93", display: "flex", alignItems: "center", gap: 8 }}>
              Connecté en tant que <strong>{comptes[compteConnecte]?.prenom} {comptes[compteConnecte]?.nom}</strong>
            </div>
          )}
        </div>

        {/* Calendrier */}
        <div style={card}>
          <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 24, color: "#0d1a24", marginBottom: 14, fontWeight: 400 }}>Choisissez votre date</div>
          <CalendrierDisponibilites
            disponibilites={disponibilites} reservations={reservations}
            selectedDate={form.date}
            onSelectDate={d => { setF("date", d); setF("creneaux", []); }}
          />
          {erreurs.date && <div style={{ color: "#b5382c", fontSize: 14, marginTop: 6 }}>{erreurs.date}</div>}
        </div>

        {/* Grille horaire */}
        {form.date && (
          <div style={card}>
            <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 24, color: "#0d1a24", marginBottom: 14, fontWeight: 400 }}>Choisissez vos horaires</div>
            <SelecteurHoraire
              disponibilites={disponibilites} reservations={reservations} date={form.date}
              creneaux={form.creneaux}
              onToggle={c => setF("creneaux", c)}
            />
            {erreurs.creneaux && <div style={{ color: "#b5382c", fontSize: 14, marginTop: 6, padding:"6px 10px", background:"#faeeec", borderRadius:3 }}>{erreurs.creneaux}</div>}
          </div>
        )}

        {/* Participants */}
        <div style={card}>
          <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 22, color: "#0d1a24", marginBottom: 12, fontWeight: 400 }}>Participants</div>
          {[{ key: "adultes", label: "Adultes", sousLabel: "12 ans et plus", tarif: `${TARIF_BASE} €/pers/h`, badge: null, min: 1 }, { key: "enfants12", label: "Enfants", sousLabel: "de 3 à 11 ans", tarif: `${TARIF_BASE * .5} €/pers/h`, badge: "-50%", min: 0 }, { key: "moins3", label: "Bébés", sousLabel: "moins de 3 ans", tarif: null, badge: "Gratuit", min: 0 }].map(({ key, label, sousLabel, tarif, badge, min }) => (
            <div key={key} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                  <span style={{ fontWeight: 700, fontSize: 16, color: "#0d1a24" }}>{label}</span>
                  {/* Badge vert façon Swimmy pour les tarifs réduits/gratuits */}
                  {badge && <span style={{ background: "#2f7d56", color: "#fff", fontSize: 13, fontWeight: 800, borderRadius: 3, padding: "2px 9px" }}>{badge}</span>}
                </div>
                <div style={{ fontSize: 14, color: "#4c5b66" }}>{sousLabel}{tarif ? ` · ${tarif}` : ""}</div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
                <button onClick={() => setF(key, Math.max(min, form[key] - 1))} style={{ width: 32, height: 32, borderRadius: "50%", border: "1px solid #9fb0bd", background: "#fff", color: "#1f5f93", fontSize: 21, fontWeight: 700, cursor: "pointer" }}>−</button>
                <span style={{ fontWeight: 800, fontSize: 21, minWidth: 18, textAlign: "center" }}>{form[key]}</span>
                <button onClick={() => setF(key, form[key] + 1)} style={{ width: 32, height: 32, borderRadius: "50%", border: "1px solid #1f5f93", background: "#fff", color: "#1f5f93", fontSize: 21, fontWeight: 700, cursor: "pointer" }}>+</button>
              </div>
            </div>
          ))}
        </div>

        {/* Formules de groupe spéciales */}
        <div style={card}>
          <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 22, color: "#0d1a24", marginBottom: 4, fontWeight: 400 }}>Formule groupe (optionnel)</div>
          <div style={{ fontSize: 14, color: "#4c5b66", marginBottom: 12, lineHeight: 1.5 }}>
            Tarif forfaitaire pour une session de 3h, appliqué automatiquement dès qu'il est plus avantageux. Non cumulable avec les remises fidélité, mais l'extra "Zéro vis-à-vis" reste offert.
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div onClick={() => setF("formuleGroupe", form.formuleGroupe === "groupe10" ? null : "groupe10")}
              style={{ padding: "12px 14px", borderRadius: 3, cursor: "pointer", border: montants.formuleGroupe === "groupe10" ? "1px solid #1f5f93" : "1px solid #dfe4e8", background: montants.formuleGroupe === "groupe10" ? "#f4f8fb" : "#fff", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 15, color: "#0d1a24" }}>Groupe 10 personnes max</div>
                <div style={{ fontSize: 13, color: "#4c5b66" }}>3h · soit 5€/pers/h</div>
              </div>
              <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 24, fontWeight: 400, color: "#0d1a24" }}>150 €</div>
            </div>
            <div onClick={() => setF("formuleGroupe", form.formuleGroupe === "groupe5" ? null : "groupe5")}
              style={{ padding: "12px 14px", borderRadius: 3, cursor: "pointer", border: montants.formuleGroupe === "groupe5" ? "1px solid #1f5f93" : "1px solid #dfe4e8", background: montants.formuleGroupe === "groupe5" ? "#f4f8fb" : "#fff", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 15, color: "#0d1a24" }}>Groupe 5 adultes max</div>
                <div style={{ fontSize: 13, color: "#4c5b66" }}>3h · soit 5€/pers/h</div>
              </div>
              <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 24, fontWeight: 400, color: "#0d1a24" }}>75 €</div>
            </div>
          </div>
          {form.formuleGroupe && (
            <div style={{ marginTop: 10, background: "#fbf5ea", borderRadius: 3, padding: "9px 12px", fontSize: 14, color: "#77500f", lineHeight: 1.5 }}>
              Cette formule nécessite une session de <strong>3h pile</strong> et {form.formuleGroupe === "groupe10" ? "10 personnes maximum (adultes + enfants)" : "5 adultes maximum, sans enfant"}.
            </div>
          )}
          {erreurs.formuleGroupe && <div style={{ color: "#b5382c", fontSize: 14, marginTop: 8, padding: "6px 10px", background: "#faeeec", borderRadius: 3 }}>{erreurs.formuleGroupe}</div>}
        </div>
        {form.creneaux.length > 0 && (
          <div style={{ background: "#2270ab", borderRadius: 3, padding: "13px 16px", marginBottom: 12, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <div style={{ color: "#dceaf4", fontSize: 14 }}>{padH(heureDebut)} → {padH(heureFin)} ({formatDuree(nbSlots)})</div>
              {montants.formuleGroupe ? (
                <div style={{ color: "#dceaf4", fontSize: 13 }}>{FORMULES_GROUPE[montants.formuleGroupe].label}</div>
              ) : (
                <div style={{ color: "#dceaf4", fontSize: 13 }}>{form.adultes} adulte{form.adultes > 1 ? "s" : ""}{form.enfants12 > 0 ? ` + ${form.enfants12} enfant` : ""}</div>
              )}
              {!montants.formuleGroupe && form.creneaux.some(h => h >= 20) && <div style={{ color: "#ffe0a3", fontSize: 13 }}>Majoration soirée incluse (+1€/pers/h après 20h)</div>}
              {remiseTranches > 0 && <div style={{ color: "#ffe0a3", fontSize: 13, fontWeight: 700 }}>Remise fidélité -{remiseTranches}% offerte !</div>}
              {remise > 0 && <div style={{ color: "#ffe0a3", fontSize: 13, fontWeight: 700 }}>Code promo -{remise}% ✓</div>}
            </div>
            <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 24, fontWeight: 400, color: "#fff" }}>{formatEur(prixFinal)}</div>
          </div>
        )}
        <button style={btnP} onClick={async () => { if (await validerEtape1()) setStep(2); }}>Continuer →</button>
        <button style={btnS} onClick={() => setMode("accueil")}>← Accueil</button>
        <PiedDePageLegal origine="locataire" />
      </div>
    </div>
  );

  // ── ÉTAPE 2 : Règlement ───────────────────────────────────────────────────
  if (mode === "locataire" && step === 2) return (
    <div style={{ fontFamily: "Figtree,sans-serif", background: "#faf7f1", minHeight: "100vh" }}>
      <Header showSteps={true} />
      <div style={{ padding:"28px 20px 48px", maxWidth:760, margin:"0 auto" }}>
        <div style={card}>
          <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 24, color: "#0d1a24", marginBottom: 12, fontWeight: 400 }}>Règlement intérieur</div>
          <div style={{ background: "#f4f8fb", borderRadius: 3, padding: "12px 14px", fontSize: 15, color: "#0d1a24", lineHeight: 1.7, maxHeight: 280, overflowY: "auto", border: "1px solid #d5dde3", whiteSpace: "pre-line" }}>{REGLEMENT}</div>
          <label style={{ display: "flex", alignItems: "flex-start", gap: 12, marginTop: 16, cursor: "pointer" }}>
            <input type="checkbox" checked={form.reglementAccepte} onChange={e => setF("reglementAccepte", e.target.checked)} style={{ marginTop: 2, width: 18, height: 18, accentColor: "#2270ab" }} />
            <span style={{ fontSize: 16, color: "#0d1a24", lineHeight: 1.5 }}>J'ai lu et j'accepte le règlement intérieur.</span>
          </label>
        </div>
        <button style={{ ...btnP, opacity: form.reglementAccepte ? 1 : .5 }} onClick={() => form.reglementAccepte && setStep(3)}>Accepter et continuer →</button>
        <button style={btnS} onClick={() => setStep(1)}>← Retour</button>
        <PiedDePageLegal origine="locataire" />
      </div>
    </div>
  );

  // ── ÉTAPE 3 : Extras ─────────────────────────────────────────────────────────
  if (mode === "locataire" && step === 3) return (
    <div style={{ fontFamily:"Figtree,sans-serif", background:"#faf7f1", minHeight:"100vh" }}>
      <Header showSteps={true}/>
      <div style={{ padding:"28px 20px 48px", maxWidth:760, margin:"0 auto" }}>
        <div style={card}>
          <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:24, color:"#0d1a24", marginBottom:6, fontWeight:400 }}>Options & extras</div>
          <div style={{ fontSize:15, color:"#4c5b66", marginBottom:16, lineHeight:1.5 }}>
            Personnalisez votre session. Les tarifs sont calculés selon la quantité choisie.
          </div>

          {extras.filter(e => e.actif).map(e => {
            const qte = extrasChoisis[e.id] || 0;
            const offert = e.id === "e1" && zeroVisAVisOffert;
            const montant = offert ? 0 : (e.type === "personne"
              ? e.tarif * qte
              : e.tarif * (qte > 0 ? 1 : 0));
            const sel = qte > 0;
            return (
              <div key={e.id} style={{ borderRadius:3, marginBottom:12, border: offert ? "1px solid #2f7fb8" : sel ? "1px solid #1f5f93" : "1px solid #dfe4e8", background: offert ? "#f4f8fb" : sel ? "#f4f8fb" : "#fff", overflow:"hidden" }}>
                {/* En-tête */}
                <div style={{ display:"flex", alignItems:"flex-start", gap:12, padding:"14px 14px 10px" }}>
                  {e.image ? <img src={e.image} alt="" style={{ width:38, height:38, borderRadius:3, objectFit:"cover", flexShrink:0 }} /> : null}
                  <div style={{ flex:1 }}>
                    <div style={{ fontWeight:700, fontSize:16, color:"#0d1a24", display:"flex", alignItems:"center", gap:6, flexWrap:"wrap" }}>
                      {e.nom}
                      {offert && <span style={{ background:"#2f7fb8", color:"#fff", fontSize:10, fontWeight:700, borderRadius:3, padding:"2px 8px" }}>OFFERT</span>}
                    </div>
                    <div style={{ fontSize:14, color:"#4c5b66", marginTop:2, lineHeight:1.4 }}>{e.description}</div>
                    <div style={{ fontSize:14, color:"#2f7fb8", fontWeight:600, marginTop:4 }}>
                      {offert
                        ? <><span style={{ textDecoration:"line-through", color:"#7f8b94" }}>{e.tarif} €</span> Offert dès 30 € de réservation !</>
                        : (e.type === "personne" ? `${e.tarif} € / personne` : `${e.tarif} € forfait`)}
                    </div>
                  </div>
                </div>
                {/* Compteur */}
                <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", padding:"10px 14px", borderTop:"1px solid #eef3f7", background: sel ? "#e9f1f7" : "#f9f9f9" }}>
                  {e.type === "personne" ? (
                    /* Compteur quantité */
                    <div style={{ display:"flex", alignItems:"center", gap:14 }}>
                      <button onClick={() => setExtrasChoisis(prev => ({ ...prev, [e.id]: Math.max(0, (prev[e.id]||0) - 1) }))}
                        style={{ width:32, height:32, borderRadius:"50%", border:"1px solid #1f5f93", background:"#fff", color:"#1f5f93", fontSize:22, fontWeight:700, cursor:"pointer" }}>−</button>
                      <span style={{ fontWeight:700, fontSize:22, minWidth:24, textAlign:"center", color:"#0d1a24" }}>{qte}</span>
                      <button onClick={() => setExtrasChoisis(prev => ({ ...prev, [e.id]: (prev[e.id]||0) + 1 }))}
                        style={{ width:32, height:32, borderRadius:"50%", border:"none", background:"#2270ab", color:"#fff", fontSize:22, fontWeight:700, cursor:"pointer" }}>+</button>
                      <span style={{ fontSize:14, color:"#4c5b66" }}>personne{qte > 1 ? "s" : ""}</span>
                    </div>
                  ) : (
                    /* Toggle forfait */
                    <div style={{ display:"flex", alignItems:"center", gap:10 }}>
                      <div onClick={() => setExtrasChoisis(prev => ({ ...prev, [e.id]: prev[e.id] ? 0 : 1 }))}
                        style={{ width:46, height:26, borderRadius:13, background:sel?"#2270ab":"#ddd", cursor:"pointer", position:"relative", transition:"background .2s" }}>
                        <div style={{ position:"absolute", top:3, left:sel?23:3, width:20, height:20, borderRadius:"50%", background:"#fff", transition:"left .2s", boxShadow:"0 1px 3px rgba(0,0,0,.2)" }}/>
                      </div>
                      <span style={{ fontSize:15, color:"#0d1a24", fontWeight:600 }}>{sel ? "Inclus" : "Non inclus"}</span>
                    </div>
                  )}
                  {/* Coût calculé */}
                  <div style={{ textAlign:"right" }}>
                    {sel ? (
                      offert
                        ? <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:16, fontWeight:400, color:"#2f7fb8" }}>Gratuit </div>
                        : <div style={{ fontFamily:"'Tenor Sans','Gill Sans',sans-serif", fontSize:22, fontWeight:400, color:"#0d1a24" }}>{formatEur(montant)}</div>
                    ) : (
                      <div style={{ fontSize:15, color:"#7f8b94" }}>0,00 €</div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {extras.filter(e => e.actif).length === 0 && (
            <div style={{ color:"#4c5b66", fontSize:15, textAlign:"center", padding:"16px 0" }}>Aucun extra disponible.</div>
          )}

          {montantZeroVisAVisOffert > 0 && (
            <div style={{ background:"#e9f1f7", border:"1px solid #2f7fb8", borderRadius:3, padding:"10px 14px", marginTop:8, textAlign:"center", fontSize:15, color:"#1f5f93", fontWeight:700 }}>
              Vous économisez {formatEur(montantZeroVisAVisOffert)} grâce à l'offre "Zéro vis-à-vis" !
            </div>
          )}
          {totalExtras > 0 && (
            <div style={{ background:"#2270ab", borderRadius:3, padding:"12px 16px", marginTop:8, display:"flex", justifyContent:"space-between", alignItems:"center" }}>
              <span style={{ fontSize:16, fontWeight:700, color:"#fff" }}>Total extras</span>
              <span style={{ fontSize:20, fontWeight:400, color:"#fff", fontFamily:"'Tenor Sans','Gill Sans',sans-serif" }}>{formatEur(totalExtras)}</span>
            </div>
          )}
        </div>
        <button style={btnP} onClick={() => setStep(4)}>Continuer →</button>
        <button style={btnS} onClick={() => setStep(2)}>← Retour</button>
        <PiedDePageLegal origine="locataire" />
      </div>
    </div>
  );

  // ── ÉTAPE 4 : Paiement ────────────────────────────────────────────────────
  if (mode === "locataire" && step === 4) return (
    <div style={{ fontFamily: "Figtree,sans-serif", background: "#faf7f1", minHeight: "100vh" }}>
      <Header showSteps={true} />
      <div style={{ padding:"28px 20px 48px", maxWidth:760, margin:"0 auto" }}>
        <div style={card}>
          <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 24, color: "#0d1a24", marginBottom: 12, fontWeight: 400 }}>Récapitulatif & Paiement</div>
          <div style={{ background: "#f4f8fb", borderRadius: 3, padding: "12px 14px", marginBottom: 12, border: "1px solid #d5dde3" }}>
            {[["Locataire", `${form.prenom} ${form.nom}`], ["Date", form.date], ["Créneau", `${padH(heureDebut)} → ${padH(heureFin)} (${formatDuree(nbSlots)})`], ["Participants", `${form.adultes} adulte${form.adultes > 1 ? "s" : ""}${form.enfants12 > 0 ? ` + ${form.enfants12} enfant` : ""}${form.moins3 > 0 ? ` + ${form.moins3} bébé` : ""}`]].map(([k, v]) => (
              <div key={k} style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
                <span style={{ color: "#4c5b66", fontSize: 15 }}>{k}</span><span style={{ fontWeight: 600, fontSize: 15 }}>{v}</span>
              </div>
            ))}
            <div style={{ height: 1, background: "#d5dde3", margin: "8px 0" }} />
            {remiseTranches > 0 && <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}><span style={{ color: "#1f5f93", fontSize: 15, fontWeight: 700 }}>Remise fidélité -{remiseTranches}%</span><span style={{ color: "#1f5f93", fontSize: 15, fontWeight: 700 }}>offerte</span></div>}
            {remise > 0 && <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}><span style={{ color: "#2f7fb8", fontSize: 15, fontWeight: 600 }}>Code promo -{remise}%</span><span style={{ color: "#2f7fb8", fontSize: 15, fontWeight: 600 }}>-{formatEur((prix * remise) / 100)}</span></div>}
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span style={{ fontWeight: 700, fontSize: 15, color: "#1f5f93" }}>Total</span>
              <div style={{ textAlign: "right" }}>
                {remiseTotalePct > 0 && <div style={{ fontSize: 14, color: "#6b7780", textDecoration: "line-through" }}>{formatEur(prix)}</div>}
                <span style={{ fontWeight: 700, fontSize: 24, color: "#1f5f93" }}>{formatEur(prixFinal)}</span>
              </div>
            </div>
          </div>
          {/* Code promo */}
          <div style={{ background: "#fbf5ea", borderRadius: 3, padding: "12px 14px", marginBottom: 12, border: "1px solid #ead9b6" }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: "#1f5f93", marginBottom: 8 }}>Vous avez un code promo ?</div>
            {codePromoStatut === "ok" ? (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", background: "#e9f1f7", borderRadius: 3, padding: "8px 12px", border: "1px solid #2f7fb8" }}>
                <div><span style={{ fontWeight: 700, color: "#1f5f93", fontFamily: "monospace", fontSize: 16 }}>{codePromoSaisi.toUpperCase()}</span><span style={{ color: "#2f7fb8", fontWeight: 600, fontSize: 15, marginLeft: 8 }}>✓ -{remise}% appliqué</span></div>
                <button onClick={annulerCode} style={{ background: "none", border: "none", color: "#b5382c", cursor: "pointer", fontSize: 22, fontWeight: 700 }}>×</button>
              </div>
            ) : (
              <>
                <div style={{ display: "flex", gap: 8 }}>
                  <input value={codePromoSaisi} onChange={e => { setCodePromoSaisi(e.target.value.toUpperCase()); setCodePromoStatut(null); }} placeholder="PISCINE-XXXXX" style={{ ...inp, flex: 1, fontSize: 16, fontFamily: "monospace", border: codePromoStatut && codePromoStatut !== "ok" ? "1px solid #b5382c" : "1px solid #d5dde3" }} />
                  <button onClick={verifierCode} style={{ padding: "10px 14px", borderRadius: 3, background: "#2270ab", color: "#fff", border: "none", fontWeight: 700, fontSize: 15, cursor: "pointer", flexShrink: 0 }}>Appliquer</button>
                </div>
                {codePromoStatut === "invalide" && <div style={{ color: "#b5382c", fontSize: 14, marginTop: 5 }}>Code invalide.</div>}
                {codePromoStatut === "utilise" && <div style={{ color: "#b5382c", fontSize: 14, marginTop: 5 }}>Ce code a déjà été utilisé.</div>}
                {codePromoStatut === "expire" && <div style={{ color: "#b5382c", fontSize: 14, marginTop: 5 }}>Ce code est expiré.</div>}
                {codePromoStatut === "erreur" && <div style={{ color: "#b5382c", fontSize: 14, marginTop: 5 }}>Vérification impossible pour le moment. Réessayez plus tard.</div>}
              </>
            )}
          </div>
          {/* Récap extras */}
          {Object.values(extrasChoisis).some(q => q > 0) && (
            <div style={{ background: "#f4f8fb", borderRadius: 3, padding: "12px 14px", marginBottom: 12, border: "1px solid #d5dde3" }}>
              <div style={{ fontWeight: 700, color: "#1f5f93", fontSize: 15, marginBottom: 8 }}>Extras sélectionnés</div>
              {extras.filter(e => extrasChoisis[e.id] > 0).map(e => {
                const qte = extrasChoisis[e.id] || 0;
                const nb = e.type === "personne" ? qte : 1;
                const offert = e.id === "e1" && zeroVisAVisOffert;
                return (
                  <div key={e.id} style={{ display: "flex", justifyContent: "space-between", fontSize: 15, marginBottom: 4 }}>
                    <span style={{ color: "#0d1a24" }}>{e.emoji} {e.nom}{e.type === "personne" ? ` ×${qte} pers.` : " (forfait)"}</span>
                    <span style={{ fontWeight: 600, color: offert ? "#2f7fb8" : "#1f5f93" }}>{offert ? "Gratuit " : formatEur(e.tarif * nb)}</span>
                  </div>
                );
              })}
              <div style={{ height: 1, background: "#d5dde3", margin: "8px 0" }} />
              <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, color: "#1f5f93" }}>
                <span>Total extras</span><span>{formatEur(totalExtras)}</span>
              </div>
            </div>
          )}

          {/* Total général */}
          <div style={{ background: "#2270ab", borderRadius: 3, padding: "12px 16px", marginBottom: 14, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ color: "#fff", fontWeight: 700, fontSize: 15 }}>Total général</span>
            <span style={{ color: "#fff", fontWeight: 400, fontSize: 22, fontFamily: "'Tenor Sans','Gill Sans',sans-serif" }}>{formatEur(totalGeneral)}</span>
          </div>

          {/* Mode de paiement */}
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: "#1f5f93", marginBottom: 10 }}>Mode de paiement</div>
            <div style={{ display: "flex", gap: 10 }}>
              {[
                { val: "cb", emoji: "", label: "Carte bancaire", desc: "Paiement en ligne à l'acceptation" },
                { val: "especes", emoji: "", label: "Espèces", desc: "Acompte 20% en ligne, solde le jour J" },
              ].map(({ val, emoji, label, desc }) => (
                <div key={val} onClick={() => setModePaiement(val)}
                  style={{ flex: 1, padding: "12px 10px", borderRadius: 3, cursor: "pointer", textAlign: "center", border: modePaiement === val ? "1px solid #1f5f93" : "1px solid #dfe4e8", background: modePaiement === val ? "#f4f8fb" : "#fff", transition: "all .15s" }}>
                  <div style={{ fontSize: 26, marginBottom: 4 }}>{emoji}</div>
                  <div style={{ fontWeight: 700, fontSize: 15, color: "#0d1a24" }}>{label}</div>
                  <div style={{ fontSize: 13, color: "#4c5b66", marginTop: 3, lineHeight: 1.4 }}>{desc}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Détail selon mode */}
          {modePaiement === "especes" && (
            <div style={{ background: "#fbf5ea", borderRadius: 3, padding: "12px 14px", border: "1px solid #e2b55c", marginBottom: 12 }}>
              <div style={{ fontWeight: 700, color: "#77500f", fontSize: 15, marginBottom: 6 }}>Détail paiement espèces</div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 15, marginBottom: 4 }}>
                <span style={{ color: "#4c5b66" }}>Acompte à régler en ligne (20%)</span>
                <span style={{ fontWeight: 700, color: "#77500f" }}>{formatEur(acompte)}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 15 }}>
                <span style={{ color: "#4c5b66" }}>Reste à régler le jour J (espèces)</span>
                <span style={{ fontWeight: 700, color: "#0d1a24" }}>{formatEur(resteARegler)}</span>
              </div>
              <div style={{ fontSize: 13, color: "#77500f", marginTop: 8, lineHeight: 1.4 }}>
                Aucun débit maintenant. Si le propriétaire accepte votre demande, vous recevrez un lien de paiement sécurisé par email pour régler l'acompte.
              </div>
            </div>
          )}
          {modePaiement === "cb" && (
            <div style={{ background: "#e9f1f7", borderRadius: 3, padding: "10px 14px", marginBottom: 12, border: "1px solid #2f7fb8" }}>
              <div style={{ fontSize: 15, color: "#1f5f93" }}>✓ Aucun débit maintenant.</div>
              <div style={{ fontSize: 13, color: "#4c5b66", marginTop: 6, lineHeight: 1.4 }}>
                Si le propriétaire accepte votre demande, vous recevrez un lien de paiement sécurisé par email pour régler {formatEur(totalGeneral)}. Le créneau n'est garanti qu'une fois ce paiement effectué.
              </div>
            </div>
          )}

          <div style={{ border: "1px dashed #d5dde3", borderRadius: 3, padding: "12px", textAlign: "center", marginBottom: 16 }}>
            
            <div style={{ fontWeight: 600, color: "#1f5f93", marginBottom: 2 }}>Paiement uniquement après acceptation</div>
            <div style={{ fontSize: 14, color: "#4c5b66" }}>Aucune donnée bancaire n'est demandée à cette étape. Vous recevrez un lien de paiement sécurisé (Stripe) par email si le propriétaire accepte votre demande.</div>
          </div>

          {/* ── Vérification téléphone par SMS ── */}
          {modePaiement && (
            <div style={{ background: otpVerifie ? "#e9f1f7" : "#f4f8fb", border: `1px solid ${otpVerifie ? "#2f7fb8" : "#d5dde3"}`, borderRadius: 3, padding: "14px 16px", marginBottom: 14 }}>
              {otpVerifie ? (
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  
                  <div>
                    <div style={{ fontWeight: 700, color: "#1f5f93", fontSize: 16 }}>{otpCanal === "email" ? "Email vérifié" : "Téléphone vérifié"}</div>
                    <div style={{ fontSize: 14, color: "#4c5b66" }}>{otpCanal === "email" ? "Votre adresse email a été confirmée." : "Votre numéro a été confirmé."} Vous pouvez finaliser votre réservation.</div>
                  </div>
                </div>
              ) : (
                <>
                  <div style={{ fontWeight: 700, color: "#1f5f93", fontSize: 16, marginBottom: 6 }}>Vérification de votre téléphone</div>
                  <div style={{ fontSize: 14, color: "#4c5b66", marginBottom: 10 }}>
                    Pour confirmer votre réservation, nous devons vérifier votre numéro <strong>{form.telephone}</strong> par SMS.
                  </div>
                  {!otpEnvoye ? (
                    <>
                      <button
                        onClick={() => envoyerOTP("sms")}
                        disabled={otpEnCours}
                        style={{ width: "100%", padding: "11px", borderRadius: 3, background: "#2270ab", color: "#fff", border: "none", fontWeight: 700, fontSize: 16, cursor: otpEnCours ? "not-allowed" : "pointer", opacity: otpEnCours ? 0.7 : 1 }}>
                        {otpEnCours ? "Envoi en cours…" : "Recevoir mon code par SMS"}
                      </button>
                      {!SMS_OBLIGATOIRE && (
                        <button onClick={() => envoyerOTP("email")} disabled={otpEnCours}
                          style={{ width: "100%", marginTop: 8, background: "none", border: "none", color: "#1f5f93", fontSize: 14, cursor: "pointer", textDecoration: "underline" }}>
                          Je préfère recevoir le code par email
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      <div style={{ fontSize: 14, color: "#1f5f93", background: "#e9f1f7", borderRadius: 3, padding: "8px 12px", marginBottom: 10 }}>
                        {otpCanal === "email"
                          ? <>Un code à 6 chiffres a été envoyé par email à <strong>{form.email}</strong>. Valable 10 minutes — pensez à vérifier vos spams.</>
                          : <>Un code à 6 chiffres a été envoyé par SMS au <strong>{form.telephone}</strong>. Valable 10 minutes.</>}
                      </div>
                      <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          placeholder="Code à 6 chiffres"
                          value={otpSaisi}
                          onChange={e => { setOtpSaisi(e.target.value.replace(/\D/g,"")); setOtpErreur(""); }}
                          style={{ flex: 1, padding: "11px 14px", borderRadius: 3, border: otpErreur ? "1px solid #b5382c" : "1px solid #d5dde3", fontSize: 22, fontWeight: 700, letterSpacing: 6, textAlign: "center" }}
                        />
                        <button
                          onClick={validerOTP}
                          style={{ padding: "11px 18px", borderRadius: 3, background: "#2270ab", color: "#fff", border: "none", fontWeight: 700, fontSize: 16, cursor: "pointer" }}>
                          Valider
                        </button>
                      </div>
                      {otpErreur && <div style={{ fontSize: 14, color: "#b5382c", marginBottom: 6 }}>{otpErreur}</div>}
                      {/* Recours toujours visible : personne ne doit rester bloqué faute de SMS
                          (sauf si SMS_OBLIGATOIRE = true : on veut vraiment vérifier le numéro). */}
                      {otpCanal === "sms" && !SMS_OBLIGATOIRE && (
                        <div style={{ background: "#fbf5ea", border: "1px solid #e2b55c", borderRadius: 3, padding: "9px 11px", marginBottom: 8 }}>
                          <div style={{ fontSize: 14, color: "#77500f", marginBottom: 6 }}>Vous ne recevez pas le SMS ?</div>
                          <button onClick={() => envoyerOTP("email")} disabled={otpEnCours}
                            style={{ padding: "7px 14px", borderRadius: 3, background: "#fff", color: "#77500f", border: "1px solid #e2b55c", fontWeight: 700, fontSize: 14, cursor: "pointer" }}>
                            Recevoir le code par email
                          </button>
                        </div>
                      )}
                      <button onClick={() => envoyerOTP(otpCanal)} disabled={otpEnCours}
                        style={{ fontSize: 14, color: "#4c5b66", background: "none", border: "none", cursor: "pointer", padding: 0, textDecoration: "underline" }}>
                        Renvoyer le code {otpCanal === "email" ? "par email" : "par SMS"}
                      </button>
                    </>
                  )}
                </>
              )}
            </div>
          )}

          <button
            style={{ ...btnP, opacity: (modePaiement && otpVerifie) ? 1 : 0.4 }}
            onClick={async () => {
              if (!modePaiement || !otpVerifie || envoiEnCours.current) return;
              envoiEnCours.current = true; setEnvoiErreur("");
              try { await confirmerReservation(); } finally { envoiEnCours.current = false; }
            }}>
            ✓ Envoyer ma demande de réservation
          </button>
          {(envoiErreur || authErreur) && <div role="alert" style={{ color:"#b5382c", fontSize:15, marginTop:10, padding:"8px 10px", background:"#faeeec", borderRadius:3 }}>{envoiErreur || authErreur}</div>}
          <button style={btnS} onClick={() => setStep(3)}>← Retour</button>
        </div>
        <div style={{ textAlign:"center", fontSize:14, color:"#4c5b66", marginTop:8 }}>
          Aucun paiement maintenant — vous serez recontacté(e) après validation par le propriétaire.
        </div>
        <PiedDePageLegal origine="locataire" />
      </div>
    </div>
  );

  // ── PAGE ÉTAT DES LIEUX D'ENTRÉE (le jour J, depuis Mon compte ou la bannière) ──
  if (mode === "edlEntree") {
    // Garde-fou : l'état des lieux n'a de sens que sur une réservation réglée.
    // Protège contre un accès direct (état manipulé) même si les boutons qui y
    // mènent sont déjà masqués tant que ce n'est pas payé.
    if (!estPayee(reservation)) return (
      <div style={{ fontFamily: "Figtree,sans-serif", background: "#faf7f1", minHeight: "100vh", display: "flex", flexDirection: "column" }}>
        <Header showSteps={false} />
        <div style={{ padding: "28px 20px 48px", width: "100%", boxSizing: "border-box", maxWidth: 760, margin: "0 auto", flex: 1, display: "flex", flexDirection: "column" }}>
          <div style={{ ...card, textAlign: "center" }}>
            
            <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 24, color: "#0d1a24", fontWeight: 400, marginBottom: 8 }}>État des lieux indisponible</div>
            <div style={{ fontSize: 15, color: "#4c5b66", lineHeight: 1.6, marginBottom: 14 }}>
              L'état des lieux d'entrée n'est accessible qu'une fois la réservation réglée.
            </div>
            <button style={btnP} onClick={() => setMode(compteConnecte ? "compte" : "accueil")}>← Retour</button>
          </div>
          <PiedDePageLegal origine="accueil" sticky />
        </div>
      </div>
    );
    // Garde-fou temporel : l'entrée ne s'ouvre qu'à l'approche du début de session.
    if (!entreeAutorisee(reservation)) return (
      <div style={{ fontFamily: "Figtree,sans-serif", background: "#faf7f1", minHeight: "100vh", display: "flex", flexDirection: "column" }}>
        <Header showSteps={false} />
        <div style={{ padding: "28px 20px 48px", width: "100%", boxSizing: "border-box", maxWidth: 760, margin: "0 auto", flex: 1, display: "flex", flexDirection: "column" }}>
          <div style={{ ...card, textAlign: "center" }}>
            
            <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 24, color: "#0d1a24", fontWeight: 400, marginBottom: 8 }}>Pas encore l'heure</div>
            <div style={{ fontSize: 15, color: "#4c5b66", lineHeight: 1.6, marginBottom: 14 }}>
              L'état des lieux d'entrée s'ouvrira le jour de votre session,
              {reservation?.heureDebut != null && <> à partir de <strong>{padH(parseFloat(reservation.heureDebut) - MINUTES_AVANT_ENTREE / 60)}</strong> le <strong>{reservation.date}</strong></>}.
              <br />À bientôt au bord de l'eau ! 
            </div>
            <button style={btnP} onClick={() => setMode(compteConnecte ? "compte" : "accueil")}>← Retour</button>
          </div>
          <PiedDePageLegal origine="accueil" sticky />
        </div>
      </div>
    );
    return (
    <div style={{ fontFamily: "Figtree,sans-serif", background: "#faf7f1", minHeight: "100vh" }}>
      <Header showSteps={false} />
      <div style={{ padding:"28px 20px 48px", maxWidth:760, margin:"0 auto" }}>
        <div style={card}>
          <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 24, color: "#0d1a24", marginBottom: 6, fontWeight: 400 }}>État des lieux — Arrivée</div>
          <div style={{ fontSize: 15, color: "#4c5b66", marginBottom: 6 }}>Réservation {reservation?.ref}</div>
          <div style={{ fontSize: 15, color: "#4c5b66", marginBottom: 14, lineHeight: 1.5 }}>
            Pour chaque élément, vérifiez qu'il est bien <strong>présent</strong> et <strong>fonctionnel</strong> (les photos de référence de la propriétaire sont affichées). En cas de souci, décochez et précisez dans les commentaires.
          </div>
          {elementsEdlAvecExtras(elementsEdl, extras, reservation).map(item => {
            const rep = edlReponses[item] || { present: true, fonctionnel: true };
            const refPhotos = inventaire[item] || [];
            return (
              <div key={item} style={{ borderBottom: "1px solid #eef3f7", paddingBottom: 12, marginBottom: 12 }}>
                <div style={{ fontWeight: 700, fontSize: 16, color: "#0d1a24", marginBottom: 6 }}>{item}</div>
                {refPhotos.length > 0 && (
                  <div style={{ display: "flex", gap: 6, marginBottom: 8, flexWrap: "wrap" }}>
                    {refPhotos.map((p, i) => <img key={i} src={p.url || p.data || p} alt={`Photo de référence : ${item}`} style={{ width: 64, height: 64, objectFit: "cover", borderRadius: 3, border: "1px solid #e2b55c" }} />)}
                  </div>
                )}
                <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
                  {[["present", "Présent"], ["fonctionnel", "Fonctionnel"]].map(([cle, label]) => (
                    <div key={cle} style={{ display: "flex", alignItems: "center", gap: 7 }}>
                      <span style={{ fontSize: 15, color: "#4c5b66" }}>{label} :</span>
                      {[[true, "Oui"], [false, "Non"]].map(([val, txt]) => (
                        <button key={txt} type="button" onClick={() => setEdlReponses(prev => ({ ...prev, [item]: { ...rep, [cle]: val } }))}
                          style={{ padding: "5px 14px", borderRadius: 3, fontSize: 14, fontWeight: 700, cursor: "pointer", border: rep[cle] === val ? "1px solid " + (val ? "#2f7d56" : "#b5382c") : "1px solid #dfe4e8", background: rep[cle] === val ? (val ? "#eaf4ee" : "#faeeec") : "#fff", color: rep[cle] === val ? (val ? "#2f7d56" : "#a8322a") : "#5c6a75" }}>
                          {txt}
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: "#1f5f93", marginBottom: 5 }}>Commentaires libres (facultatif)</div>
            <textarea value={edlCommentaire} onChange={e => setEdlCommentaire(e.target.value)} rows={3}
              placeholder="Mobilier non listé, remarque sur l'état de quelque chose..."
              style={{ width: "100%", padding: "10px 12px", borderRadius: 3, border: "1px solid #d5dde3", fontSize: 15, fontFamily: "inherit", resize: "vertical", boxSizing: "border-box" }} />
          </div>
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: "#1f5f93", marginBottom: 5 }}>Votre signature</div>
            <ZoneSignature onChange={setEdlSignature} />
          </div>
          <button style={{ ...btnP, opacity: edlSignature ? 1 : 0.5 }} onClick={() => edlSignature && validerEdlEntree()}>✓ Valider et commencer la session</button>
          {!edlSignature && <div style={{ fontSize: 14, color: "#77500f", textAlign: "center", marginTop: 6 }}>La signature est requise pour valider.</div>}
          <button style={btnS} onClick={() => setMode(compteConnecte ? "compte" : "accueil")}>← Retour</button>
        </div>
      </div>
    </div>
  );
  }

  // ── ÉTAPE 6 : Confirmation / En attente ───────────────────────────────────
  if (mode === "locataire" && step === 5) {
    // Lire le statut le plus à jour (au cas où le propriétaire a déjà répondu très vite)
    const resaActuelle = reservations.find(r => r.ref === reservation?.ref) || reservation;
    const statut = resaActuelle?.statut || "en_attente";

    if (statut === "en_attente") return (
      <div style={{ fontFamily: "Figtree,sans-serif", background: "#faf7f1", minHeight: "100vh" }}>
        <Header showSteps={true} />
        <div style={{ padding:"28px 20px 48px", maxWidth:760, margin:"0 auto" }}>
          <div style={{ ...card, textAlign: "center" }}>
            
            <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 21, color: "#0d1a24", fontWeight: 400, marginBottom: 6 }}>Demande envoyée !</div>
            <div style={{ display: "inline-block", background: "#e2b55c", color: "#fff", borderRadius: 3, padding: "4px 13px", fontWeight: 700, fontSize: 16, marginBottom: 12 }}>{reservation?.ref}</div>
            <div style={{ fontSize: 15, color: "#4c5b66", marginBottom: 14, lineHeight: 1.7 }}>
              Votre demande de réservation est <strong>en attente de validation</strong> par le propriétaire.<br/>
              Vous recevrez un email à <strong>{form.email}</strong> dès qu'elle sera traitée.
            </div>
            <div style={{ background: "#fbf5ea", borderRadius: 3, padding: "11px 13px", border: "1px solid #e2b55c", marginBottom: 12, textAlign: "left" }}>
              <div style={{ fontWeight: 700, color: "#77500f", marginBottom: 4 }}>ℹ️ Que se passe-t-il maintenant ?</div>
              <div style={{ fontSize: 15, color: "#0d1a24", lineHeight: 1.6 }}>
                Le propriétaire va examiner votre demande. Si elle est acceptée, vous recevrez un lien de paiement par email pour confirmer définitivement votre créneau. Si elle est refusée, aucune somme ne vous sera demandée.
              </div>
            </div>
            <button style={btnP} onClick={() => { resetSession(); setMode(compteConnecte?"compte":"accueil"); }}>
              {compteConnecte ? "Voir mes réservations" : "Retour à l'accueil"}
            </button>
          </div>
        </div>
      </div>
    );

    if (statut === "refusee") return (
      <div style={{ fontFamily: "Figtree,sans-serif", background: "#faf7f1", minHeight: "100vh" }}>
        <Header showSteps={true} />
        <div style={{ padding:"28px 20px 48px", maxWidth:760, margin:"0 auto" }}>
          <div style={{ ...card, textAlign: "center" }}>
            
            <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 21, color: "#b5382c", fontWeight: 400, marginBottom: 6 }}>Demande refusée</div>
            <div style={{ fontSize: 15, color: "#4c5b66", marginBottom: 14, lineHeight: 1.7 }}>
              Le propriétaire n'a pas pu accepter votre demande pour ce créneau.
              {resaActuelle?.motifRefus && <><br/><em>"{resaActuelle.motifRefus}"</em></>}
              <br/>Vous serez remboursé(e) intégralement.
            </div>
            <button style={btnP} onClick={() => { resetSession(); setMode("locataire"); setStep(1); }}>Choisir un autre créneau</button>
          </div>
        </div>
      </div>
    );

    if (statut === "annulee") return (
      <div style={{ fontFamily: "Figtree,sans-serif", background: "#faf7f1", minHeight: "100vh" }}>
        <Header showSteps={true} />
        <div style={{ padding:"28px 20px 48px", maxWidth:760, margin:"0 auto" }}>
          <div style={{ ...card, textAlign: "center" }}>
            
            <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 21, color: "#b5382c", fontWeight: 400, marginBottom: 6 }}>Réservation annulée</div>
            <div style={{ fontSize: 15, color: "#4c5b66", marginBottom: 14, lineHeight: 1.7 }}>
              Votre réservation pourtant confirmée a été annulée.
              {resaActuelle?.motifAnnulation && <><br/><em>"{resaActuelle.motifAnnulation}"</em></>}
              <br/>Vous serez remboursé(e) intégralement.
            </div>
            <button style={btnP} onClick={() => { resetSession(); setMode(compteConnecte?"compte":"accueil"); }}>
              {compteConnecte ? "Voir mes réservations" : "Retour à l'accueil"}
            </button>
          </div>
        </div>
      </div>
    );

    // statut === "acceptee"
    return (
      <div style={{ fontFamily: "Figtree,sans-serif", background: "#faf7f1", minHeight: "100vh" }}>
        <Header showSteps={true} />
        <div style={{ padding:"28px 20px 48px", maxWidth:760, margin:"0 auto" }}>
          <div style={{ ...card, textAlign: "center" }}>
            
            <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 21, color: "#0d1a24", fontWeight: 400, marginBottom: 6 }}>Réservation confirmée !</div>
            <div style={{ display: "inline-block", background: "#2f7fb8", color: "#fff", borderRadius: 3, padding: "4px 13px", fontWeight: 700, fontSize: 16, marginBottom: 12 }}>{reservation?.ref}</div>
            <div style={{ fontSize: 15, color: "#4c5b66", marginBottom: 14, lineHeight: 1.7 }}>Confirmation envoyée à <strong>{form.email}</strong>.<br />Profitez bien ! </div>
            <div style={{ background: "#e9f1f7", borderRadius: 3, padding: "11px 13px", border: "1px solid #2f7fb8", marginBottom: 12, textAlign: "left" }}>
              <div style={{ fontWeight: 700, color: "#1f5f93", marginBottom: 4 }}>Le jour de votre venue</div>
              <div style={{ fontSize: 15, color: "#0d1a24", lineHeight: 1.6 }}>À l'heure de votre créneau, vous pourrez réaliser l'état des lieux d'entrée et de sortie directement depuis votre espace "Mon compte".</div>
            </div>
            <button style={btnP} onClick={() => { resetSession(); setMode(compteConnecte?"compte":"accueil"); }}>
              {compteConnecte ? "Voir mes réservations" : "Retour à l'accueil"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ── PAGE ÉTAT DES LIEUX DE SORTIE (le jour J, depuis Mon compte ou la bannière) ──
  if (mode === "edlSortie") {
    // Garde-fou : la sortie n'a de sens que sur une réservation réglée (une
    // sortie ne peut logiquement survenir sans entrée, déjà verrouillée par
    // paiement, mais on protège aussi cet écran contre un accès direct).
    if (!estPayee(reservation)) return (
      <div style={{ fontFamily: "Figtree,sans-serif", background: "#faf7f1", minHeight: "100vh", display: "flex", flexDirection: "column" }}>
        <Header showSteps={false} />
        <div style={{ padding: "28px 20px 48px", width: "100%", boxSizing: "border-box", maxWidth: 760, margin: "0 auto", flex: 1, display: "flex", flexDirection: "column" }}>
          <div style={{ ...card, textAlign: "center" }}>
            
            <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 24, color: "#0d1a24", fontWeight: 400, marginBottom: 8 }}>État des lieux indisponible</div>
            <div style={{ fontSize: 15, color: "#4c5b66", lineHeight: 1.6, marginBottom: 14 }}>
              L'état des lieux de sortie n'est accessible qu'une fois la réservation réglée.
            </div>
            <button style={btnP} onClick={() => setMode(compteConnecte ? "compte" : "accueil")}>← Retour</button>
          </div>
          <PiedDePageLegal origine="accueil" sticky />
        </div>
      </div>
    );
    // Garde-fou : même en arrivant directement sur cet écran (retour arrière,
    // lien mémorisé), la sortie reste verrouillée avant les 30 dernières minutes.
    if (!sortieAutorisee(reservation)) return (
      <div style={{ fontFamily: "Figtree,sans-serif", background: "#faf7f1", minHeight: "100vh" }}>
        <Header showSteps={false} />
        <div style={{ padding:"28px 20px 48px", maxWidth:760, margin:"0 auto" }}>
          <div style={{ ...card, textAlign: "center" }}>
            
            <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 22, color: "#0d1a24", fontWeight: 400, marginBottom: 8 }}>Pas encore l'heure</div>
            <div style={{ fontSize: 15, color: "#4c5b66", lineHeight: 1.6, marginBottom: 14 }}>
              L'état des lieux de sortie s'ouvrira <strong>30 minutes avant la fin</strong> de votre session,
              {reservation?.heureFin != null && <> soit à partir de <strong>{padH(parseFloat(reservation.heureFin) - 0.5)}</strong></>}.
              <br />Profitez bien de la piscine ! 
            </div>
            <button style={btnS} onClick={() => setMode(compteConnecte ? "compte" : "accueil")}>← Retour</button>
          </div>
        </div>
      </div>
    );
    return (
    <div style={{ fontFamily: "Figtree,sans-serif", background: "#faf7f1", minHeight: "100vh" }}>
      <Header showSteps={false} />
      <div style={{ padding:"28px 20px 48px", maxWidth:760, margin:"0 auto" }}>
        <div style={card}>
          <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 24, color: "#0d1a24", marginBottom: 6, fontWeight: 400 }}>État des lieux — Départ</div>
          <div style={{ fontSize: 15, color: "#4c5b66", marginBottom: 6 }}>Réservation {reservation?.ref}</div>
          <div style={{ fontSize: 15, color: "#4c5b66", marginBottom: 14, lineHeight: 1.5 }}>
            Vérifiez chaque élément dans l'état où vous le laissez : toujours <strong>présent</strong> et <strong>fonctionnel</strong> ?
          </div>
          {elementsEdlAvecExtras(elementsEdl, extras, reservation).map(item => {
            const rep = edlReponsesSortie[item] || { present: true, fonctionnel: true };
            const refPhotos = inventaire[item] || [];
            return (
              <div key={item} style={{ borderBottom: "1px solid #eef3f7", paddingBottom: 12, marginBottom: 12 }}>
                <div style={{ fontWeight: 700, fontSize: 16, color: "#0d1a24", marginBottom: 6 }}>{item}</div>
                {refPhotos.length > 0 && (
                  <div style={{ display: "flex", gap: 6, marginBottom: 8, flexWrap: "wrap" }}>
                    {refPhotos.map((p, i) => <img key={i} src={p.url || p.data || p} alt={`Photo de référence : ${item}`} style={{ width: 64, height: 64, objectFit: "cover", borderRadius: 3, border: "1px solid #e2b55c" }} />)}
                  </div>
                )}
                <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
                  {[["present", "Présent"], ["fonctionnel", "Fonctionnel"]].map(([cle, label]) => (
                    <div key={cle} style={{ display: "flex", alignItems: "center", gap: 7 }}>
                      <span style={{ fontSize: 15, color: "#4c5b66" }}>{label} :</span>
                      {[[true, "Oui"], [false, "Non"]].map(([val, txt]) => (
                        <button key={txt} type="button" onClick={() => setEdlReponsesSortie(prev => ({ ...prev, [item]: { ...rep, [cle]: val } }))}
                          style={{ padding: "5px 14px", borderRadius: 3, fontSize: 14, fontWeight: 700, cursor: "pointer", border: rep[cle] === val ? "1px solid " + (val ? "#2f7d56" : "#b5382c") : "1px solid #dfe4e8", background: rep[cle] === val ? (val ? "#eaf4ee" : "#faeeec") : "#fff", color: rep[cle] === val ? (val ? "#2f7d56" : "#a8322a") : "#5c6a75" }}>
                          {txt}
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: "#1f5f93", marginBottom: 5 }}>Commentaires libres (facultatif)</div>
            <textarea value={edlCommentaireSortie} onChange={e => setEdlCommentaireSortie(e.target.value)} rows={3}
              placeholder="Mobilier non listé, remarque sur l'état de quelque chose..."
              style={{ width: "100%", padding: "10px 12px", borderRadius: 3, border: "1px solid #d5dde3", fontSize: 15, fontFamily: "inherit", resize: "vertical", boxSizing: "border-box" }} />
          </div>
          <div style={{ background: "#faeeec", borderRadius: 3, padding: "13px", border: "1px solid #b5382c", marginTop: 4, marginBottom: 12 }}>
            <div style={{ fontWeight: 700, color: "#b5382c", fontSize: 16, marginBottom: 10 }}>Signalement de dégât</div>
            <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer", marginBottom: 10 }}>
              <input type="checkbox" checked={signalementCasse} onChange={e => setSignalementCasse(e.target.checked)} style={{ width: 18, height: 18, accentColor: "#b5382c" }} />
              <span style={{ fontSize: 16, color: "#0d1a24" }}>Je signale un dégât ou une casse</span>
            </label>
            {signalementCasse && (
              <>
                <div style={{ marginBottom: 10 }}><label style={{ ...lbl, color: "#b5382c" }}>Description</label><textarea value={descriptionCasse} onChange={e => setDescriptionCasse(e.target.value)} placeholder="Décrivez ce qui s'est passé..." style={{ ...inp, height: 70, resize: "vertical", fontSize: 15 }} /></div>
                <PhotoUploader label="Photos du dégât" photos={photosCasse} onChange={setPhotosCasse} />
              </>
            )}
          </div>
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: "#1f5f93", marginBottom: 5 }}>Votre signature</div>
            <ZoneSignature onChange={setEdlSignatureSortie} />
          </div>
          <button style={{ ...btnP, opacity: edlSignatureSortie ? 1 : 0.5 }} onClick={() => edlSignatureSortie && cloturerSession()}>✓ Clôturer la session</button>
          {!edlSignatureSortie && <div style={{ fontSize: 14, color: "#77500f", textAlign: "center", marginTop: 6 }}>La signature est requise pour clôturer.</div>}
        </div>
      </div>
    </div>
    );
  }

  // ── ÉTAPE 7 : Avis ────────────────────────────────────────────────────────
  if (mode === "locataire" && step === 7) return (
    <div style={{ fontFamily: "Figtree,sans-serif", background: "#faf7f1", minHeight: "100vh" }}>
      <Header showSteps={false} />
      <div style={{ padding:"28px 20px 48px", maxWidth:760, margin:"0 auto" }}>
        <div style={{ ...card, textAlign: "center" }}>
          
          <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 21, color: "#0d1a24", fontWeight: 400, marginBottom: 6 }}>Session clôturée !</div>
          <div style={{ fontSize: 15, color: "#4c5b66" }}>Merci pour votre visite </div>
        </div>
        {!avisEnvoye ? (
          <div style={card}>
            <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 21, color: "#0d1a24", marginBottom: 6, fontWeight: 400, textAlign: "center" }}>Votre avis nous est précieux</div>
            <div style={{ fontSize: 15, color: "#4c5b66", textAlign: "center", marginBottom: 10 }}>Partagez sincèrement votre expérience — cela nous aide à nous améliorer.</div>
            <Stars value={note} onChange={setNote} />
            <div style={{ marginTop: 10 }}><label style={lbl}>Commentaire (optionnel)</label><textarea value={commentaire} onChange={e => setCommentaire(e.target.value)} placeholder="Partagez votre expérience..." style={{ ...inp, height: 80, resize: "vertical", fontSize: 15 }} /></div>
            <button style={{ ...btnP, opacity: note === 0 ? .5 : 1 }} onClick={soumettreAvis}>Envoyer mon avis</button>
          </div>
        ) : (() => {
          const noteP = notesLocataires[reservation?.ref];
          // Le code promo est stocké directement dans la réservation (persisté en base)
          const resActuelle = reservations.find(r => r.ref === reservation?.ref);
          const promoRecue = resActuelle?.codePromo;
          if (!noteP) return (
            <div style={card}>
              <div style={{ textAlign: "center" }}>
                
                <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 21, color: "#0d1a24", fontWeight: 400, marginBottom: 8 }}>Merci pour votre avis !</div>
                <div style={{ fontSize: 15, color: "#4c5b66", lineHeight: 1.7 }}>{"⭐".repeat(note)} — votre retour a bien été enregistré.<br />Si le propriétaire vous attribue 4 étoiles ou plus, vous recevrez un <strong>code -5%</strong>.</div>
                {LIEN_AVIS_GOOGLE && note >= 4 && (
                  <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid #eef3f7" }}>
                    <div style={{ fontSize: 15, color: "#0d1a24", marginBottom: 10 }}>Ravi que votre visite vous ait plu ! Vous pouvez aussi partager votre expérience sur Google — ça nous aide énormément. </div>
                    <a href={LIEN_AVIS_GOOGLE} target="_blank" rel="noopener noreferrer"
                      style={{ display: "inline-block", background: "#fff", color: "#1f5f93", border: "1px solid #1f5f93", borderRadius: 3, padding: "9px 20px", fontWeight: 700, fontSize: 15, textDecoration: "none" }}>
                      ⭐ Publier mon avis sur Google
                    </a>
                  </div>
                )}
              </div>
            </div>
          );
          if (noteP.note >= 4 && promoRecue) return (
            <div style={card}>
              <div style={{ textAlign: "center" }}>
                
                <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 21, color: "#0d1a24", fontWeight: 400, marginBottom: 6 }}>Bravo, vous méritez une réduction !</div>
                <div style={{ fontSize: 15, color: "#4c5b66", marginBottom: 14 }}>Le propriétaire vous a attribué <strong>{"⭐".repeat(noteP.note)}</strong>.<br />Code <strong>-{promoRecue?.taux || 5}%</strong> valable jusqu'au <strong>{promoRecue?.expiration}</strong> :</div>
                <div style={{ background: "#2270ab", borderRadius: 3, padding: "14px 18px", display: "inline-block", marginBottom: 12 }}>
                  <div style={{ fontSize: 20, fontWeight: 700, color: "#fff", letterSpacing: 2, fontFamily: "monospace" }}>{promoRecue?.code}</div>
                  <div style={{ fontSize: 13, color: "#dceaf4", marginTop: 2 }}>-5% · usage unique · 1 mois</div>
                </div>
                <div style={{ fontSize: 14, color: "#4c5b66" }}>Copiez ce code pour votre prochaine réservation.</div>
              </div>
            </div>
          );
          if (noteP.note >= 4 && !promoRecue) return (
            <div style={card}>
              <div style={{ textAlign: "center" }}>
                
                <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 21, color: "#0d1a24", fontWeight: 400, marginBottom: 8 }}>Super note reçue !</div>
                <div style={{ fontSize: 15, color: "#4c5b66", lineHeight: 1.7 }}>{"⭐".repeat(noteP.note)} — votre code -5% est en cours de génération.<br />Revenez dans quelques instants ou rafraîchissez la page.</div>
              </div>
            </div>
          );
          return (
            <div style={card}>
              <div style={{ textAlign: "center" }}>
                
                <div style={{ fontFamily: "'Tenor Sans','Gill Sans',sans-serif", fontSize: 21, color: "#0d1a24", fontWeight: 400, marginBottom: 8 }}>Merci pour votre visite !</div>
                <div style={{ fontSize: 15, color: "#4c5b66", lineHeight: 1.7 }}>Votre avis a bien été pris en compte.<br />Nous espérons vous revoir bientôt ! </div>
              </div>
            </div>
          );
        })()}
        <button style={btnP} onClick={() => { resetSession(); setMode(compteConnecte ? "compte" : "accueil"); }}>
          {compteConnecte ? "Voir mes réservations" : "Retour à l'accueil"}
        </button>
      </div>
    </div>
  );

  return null;
}
