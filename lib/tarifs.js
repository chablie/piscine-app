// Règles de prix et d'annulation, partagées par l'écran (src/App.jsx) et le
// serveur (api/). L'écran s'en sert pour AFFICHER un montant, le serveur pour le
// DÉCIDER : un prix envoyé par un navigateur n'est jamais enregistré tel quel.

export const TARIF_BASE = 9;   // €/adulte/h
export const TARIF_SOIREE = 1; // majoration €/pers/h après 20h
export const PAS = 0.5;        // granularité des créneaux : 30 minutes
export const HEURE = 1 / PAS;  // créneaux dans une heure : on réserve par heures entières
export const MIN_SLOTS = 2;    // réservation minimum : 1 heure
const TAUX_ACOMPTE = 0.20;     // paiement en espèces : part réglée en ligne

// Tarifs de groupe spéciaux : forfait fixe (3h), équivalent à 5€/pers/h.
// Sélectionner une formule désactive la remise fidélité par tranche, mais
// l'extra "Zéro vis-à-vis" reste offert (le forfait dépasse toujours 30€).
export const FORMULES_GROUPE = {
  groupe10: { label: "Formule Groupe — 10 personnes max", maxPersonnes: 10, dureeSlots: 6, prix: 150 },
  groupe5: { label: "Formule Groupe — 5 adultes max", maxAdultes: 5, dureeSlots: 6, prix: 75 },
};

// Liste historique des extras proposés sur Swimmy (ancienne annonce), à
// rajouter en complément des extras déjà en place dans l'app.
export const EXTRAS_SWIMMY = [
  { id:"e1", nom:"Option Zéro Vis à Vis", description:"Jardin + terrasse privatisés pour votre session. Aucun regard extérieur.", tarif:15, type:"forfait", emoji:"🌿", actif:true },
  { id:"swk_serviettes", nom:"Serviettes", description:"Serviette de piscine fournie par personne.", tarif:5, type:"personne", emoji:"🏖️", actif:true },
  { id:"swk_molkky", nom:"Molkky", description:"Jeu de quilles finlandais à disposition pour toute la session.", tarif:2, type:"forfait", emoji:"🎯", actif:true },
  { id:"swk_bouee_adultes", nom:"Bouée adultes", description:"Bouée gonflable format adulte.", tarif:2, type:"personne", emoji:"🔵", actif:true },
  { id:"swk_bouee_enfant", nom:"Bouée enfant", description:"Bouée gonflable format enfant.", tarif:2, type:"personne", emoji:"🟠", actif:true },
  { id:"swk_brassard_enfants", nom:"Brassard enfants", description:"Paire de brassards de sécurité enfant.", tarif:2, type:"personne", emoji:"🦺", actif:true },
  { id:"swk_brassard_adulte", nom:"Brassard adulte", description:"Paire de brassards de sécurité adulte.", tarif:2, type:"personne", emoji:"🦺", actif:true },
  { id:"swk_velo", nom:"Vélo enfants, adultes", description:"Vélo à disposition, tailles enfant et adulte.", tarif:2, type:"personne", emoji:"🚲", actif:true },
  { id:"swk_hautparleur", nom:"Haut parleur Perf Roseland", description:"Enceinte bluetooth mise à disposition pour la session.", tarif:5, type:"forfait", emoji:"🔊", actif:true },
  { id:"swk_transat", nom:"Transat flottant", description:"Transat gonflable flottant pour se relaxer sur l'eau.", tarif:2, type:"personne", emoji:"🛶", actif:true },
];

export const EXTRAS_DEFAUT = [
  { id:"e1", nom:"Zéro vis-à-vis", description:"Jardin + terrasse privatisés pour votre session. Aucun regard extérieur.", tarif:15, type:"forfait", emoji:"🌿", actif:true },
  { id:"e2", nom:"Barbecue", description:"Barbecue à charbon mis à disposition avec allumage. Charbon inclus.", tarif:5, type:"personne", emoji:"🍖", actif:true },
  { id:"e3", nom:"Hamac flottant", description:"Hamac gonflable pour se relaxer sur l'eau.", tarif:2, type:"personne", emoji:"🏝️", actif:true },
  { id:"e4", nom:"Bouée", description:"Bouée gonflable pour les enfants et adultes.", tarif:2, type:"personne", emoji:"🔵", actif:true },
];

// Extras proposés : ceux enregistrés en base, complétés par la liste d'origine.
export function extrasProposes(enBase) {
  const connus = new Set((enBase || []).map(e => e.id));
  const extras = [...(enBase || [])];
  for (const e of [...EXTRAS_DEFAUT, ...EXTRAS_SWIMMY]) {
    if (!connus.has(e.id)) { connus.add(e.id); extras.push(e); }
  }
  return extras;
}

export function prixTotal(adultes, enfants12, creneaux) {
  if (creneaux.length === 0) return 0;
  let total = 0;
  creneaux.forEach(h => {
    // Chaque créneau vaut 30 min → tarif horaire / 2
    const tarif = (TARIF_BASE + (h >= 20 ? TARIF_SOIREE : 0)) * PAS;
    const tarifEnfant = ((TARIF_BASE * 0.5) + (h >= 20 ? TARIF_SOIREE * 0.5 : 0)) * PAS;
    total += adultes * tarif + enfants12 * tarifEnfant;
  });
  return +total.toFixed(2);
}

const arrondi = n => +n.toFixed(2);

// Forfait de groupe le moins cher auquel la demande donne droit (ou null).
function forfaitPossible(adultes, enfants12, creneaux) {
  return Object.keys(FORMULES_GROUPE).filter(cle => {
    const f = FORMULES_GROUPE[cle];
    return creneaux.length === f.dureeSlots
      && (!f.maxPersonnes || adultes + enfants12 <= f.maxPersonnes)
      && (!f.maxAdultes || (adultes <= f.maxAdultes && !enfants12));
  }).sort((a, b) => FORMULES_GROUPE[a].prix - FORMULES_GROUPE[b].prix)[0] || null;
}

// Calcule tous les montants d'une demande. `remise` = taux du code promo (%).
// Sans formule choisie, le forfait de groupe s'applique tout seul s'il coûte
// moins cher : le client paie toujours le prix affiché dans les tarifs.
export function calculerMontants(demande) {
  const montants = montantsPour(demande);
  if (demande.formuleGroupe) return montants;
  const cle = forfaitPossible(demande.adultes, demande.enfants12 || 0, demande.creneaux);
  const forfait = cle && montantsPour({ ...demande, formuleGroupe: cle });
  return forfait && forfait.prix < montants.prix ? forfait : montants;
}

function montantsPour({ adultes, enfants12, creneaux, formuleGroupe, extras, extrasChoisis, remise = 0, modePaiement }) {
  const formule = formuleGroupe ? FORMULES_GROUPE[formuleGroupe] : null;
  const prixBrut = formule ? formule.prix : prixTotal(adultes, enfants12, creneaux);
  // Remise fidélité automatique : 5% par tranche de 50€ de session (avant
  // extras), plafonnée à 40%, cumulable avec un code promo. Ex : 65€ → 5%,
  // 100€ → 10%. Non applicable aux tarifs de groupe.
  const remiseFidelite = formule ? 0 : Math.min(Math.floor(prixBrut / 50) * 5, 40);
  const pct = remise + remiseFidelite;
  const prix = pct > 0 ? arrondi(prixBrut * (1 - pct / 100)) : prixBrut;
  // L'extra "Zéro vis-à-vis" (e1) est offert dès 30€ de session (avant extras)
  const totalExtras = arrondi((extras || []).filter(e => e.actif && extrasChoisis?.[e.id] > 0).reduce((somme, e) => {
    if (e.id === 'e1' && prixBrut >= 30) return somme;
    return somme + e.tarif * (e.type === 'personne' ? extrasChoisis[e.id] : 1);
  }, 0));
  const totalGeneral = arrondi(prix + totalExtras);
  const especes = modePaiement === 'especes';
  const acompte = especes ? arrondi(totalGeneral * TAUX_ACOMPTE) : totalGeneral;
  return { formuleGroupe: formule ? formuleGroupe : null, prixBrut, remise, remiseFidelite, prix, totalExtras, totalGeneral, acompte, resteARegler: especes ? arrondi(totalGeneral - acompte) : 0 };
}

// Instant (ms) du début de la session. La date et l'heure enregistrées sont
// celles de Paris, quel que soit le fuseau du serveur ou de l'appareil.
export function debutSession(r) {
  const [a, m, j] = String(r.date).split('-').map(Number);
  const h = parseFloat(r.heureDebut);
  const vise = Date.UTC(a, m - 1, j, Math.floor(h), Math.round((h % 1) * 60));
  if (!Number.isFinite(vise)) return NaN;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Paris', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
  }).formatToParts(vise).map(x => [x.type, Number(x.value)]));
  return vise - (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - vise);
}

// Somme réellement encaissée en ligne (acompte seul en cas de solde en espèces)
export function montantEncaisse(r) {
  if (r.paiement?.statut !== 'paye') return 0;
  return Number(r.paiement.montantPaye ?? r.paiement.montant ?? 0) || 0;
}

// Barème d'annulation à la demande du client. La retenue est un pourcentage du
// prix total, sans jamais dépasser ce qui a été encaissé en ligne.
export function calculerPenalite(r, maintenant = Date.now()) {
  const diffH = (debutSession(r) - maintenant) / 3600000;
  if (!(diffH > 0)) return { impossible: true, label: "La session a déjà commencé — annulation impossible." };
  const paye = montantEncaisse(r);
  if (!paye) return { taux: 0, retenu: 0, rembourse: 0, paye, label: "Aucun paiement effectué : annulation sans frais" };
  const [taux, label] = diffH < 24 ? [0.50, "Annulation moins de 24h avant : 50% retenu"]
    : diffH < 48 ? [0.20, "Annulation < 48h : 20% retenu"]
    : [0, "Annulation > 48h : remboursement intégral"];
  const retenu = arrondi(Math.min(paye, (r.totalGeneral || r.prix || 0) * taux));
  return { taux, retenu, rembourse: arrondi(paye - retenu), paye, label };
}
