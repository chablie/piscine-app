// Ce qu'un CLIENT a le droit d'écrire dans une réservation. Uniquement importé
// par api/sauvegarder-reservation.js.

import { selectUn, selectTous } from './supabaseAdmin.js';
import { nomSur } from './messagerie.js';
import { FORMULES_GROUPE, HEURE, MIN_SLOTS, PAS, extrasProposes, calculerMontants, debutSession, montantEncaisse } from './tarifs.js';

const texte = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const entier = (v, min, max) => (Number.isInteger(v) && v >= min && v <= max ? v : null);
const refus = erreur => ({ erreur });

// Cherche un code promo. statut : "ok" | "invalide" | "utilise" | "expire"
export async function lireCodePromo(saisie) {
  const code = texte(saisie, 40).toUpperCase();
  const data = code ? (await selectUn('codes_promo', 'code', code, 'data'))?.data : null;
  if (!data) return { statut: 'invalide' };
  if (data.utilise) return { statut: 'utilise' };
  const aujourdhui = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
  if (!(data.dateExpISO >= aujourdhui)) return { statut: 'expire' };
  return { statut: 'ok', code, data, taux: Number(data.taux) || 5 };
}

// Construit une nouvelle demande à partir des CHOIX du client. Tous les montants
// sont recalculés ici ; s'ils diffèrent de ce que le client a vu, on refuse
// plutôt que d'enregistrer un prix qu'il n'a pas accepté.
export async function nouvelleDemande(recu, email) {
  if ((texte(recu.email, 200)).toLowerCase() !== email) return refus('Vous ne pouvez enregistrer que vos propres réservations.');
  // La référence et la date sont reprises dans les emails et SMS du site
  if (!/^RES-[A-Z0-9]{1,20}$/.test(recu.ref) || !/^\d{4}-\d{2}-\d{2}$/.test(recu.date || '')) return refus('Réservation invalide.');

  const creneaux = Array.isArray(recu.creneaux) ? [...recu.creneaux].sort((a, b) => a - b) : [];
  const horaireOk = creneaux.length >= MIN_SLOTS && creneaux.length % HEURE === 0 && Number.isInteger(creneaux[0]) && creneaux.every((h, i) =>
    typeof h === 'number' && h >= 7 && h <= 23.5 && Number.isInteger(h / PAS) && (i === 0 || h === creneaux[i - 1] + PAS));
  if (!horaireOk) return refus('Créneau invalide.');
  const heureDebut = creneaux[0], heureFin = creneaux[creneaux.length - 1] + PAS;
  if (!(debutSession({ date: recu.date, heureDebut }) > Date.now())) return refus('Ce créneau est déjà passé. Choisissez-en un autre.');

  const adultes = entier(recu.adultes, 1, 100), enfants12 = entier(recu.enfants12 ?? 0, 0, 100), moins3 = entier(recu.moins3 ?? 0, 0, 100);
  if (adultes === null || enfants12 === null || moins3 === null) return refus('Nombre de participants invalide.');

  const formuleGroupe = recu.formuleGroupe || null;
  if (formuleGroupe) {
    const f = Object.hasOwn(FORMULES_GROUPE, formuleGroupe) ? FORMULES_GROUPE[formuleGroupe] : null;
    if (!f || creneaux.length !== f.dureeSlots
      || (f.maxPersonnes && adultes + enfants12 > f.maxPersonnes)
      || (f.maxAdultes && (adultes > f.maxAdultes || enfants12 > 0))) return refus('Cette formule de groupe ne correspond pas à votre demande.');
  }

  const modePaiement = recu.modePaiement;
  if (!['cb', 'especes'].includes(modePaiement)) return refus('Mode de paiement invalide.');

  const extras = extrasProposes((await selectTous('extras', 'data')).map(l => l.data));
  const extrasChoisis = {};
  for (const [id, qte] of Object.entries(recu.extrasChoisis || {})) {
    if (!qte) continue;
    if (!extras.some(e => e.id === id && e.actif) || entier(Number(qte), 1, 100) === null) return refus("Un des extras choisis n'est plus disponible. Rechargez la page.");
    extrasChoisis[id] = Number(qte);
  }

  let promo = null;
  if (texte(recu.codePromoApplique, 40)) {
    promo = await lireCodePromo(recu.codePromoApplique);
    if (promo.statut !== 'ok') return refus("Ce code promo n'est plus valable. Retirez-le pour continuer.");
  }

  const montants = calculerMontants({
    adultes, enfants12, creneaux, formuleGroupe, extras, extrasChoisis, remise: promo ? promo.taux : 0, modePaiement,
  });
  if (Math.abs(montants.totalGeneral - Number(recu.totalGeneral)) > 0.01 || !Number.isFinite(Number(recu.totalGeneral))) {
    return refus('Le tarif a changé depuis votre sélection. Rechargez la page pour voir le nouveau prix.');
  }

  return {
    promo,
    demande: {
      ref: recu.ref, email,
      prenom: nomSur(recu.prenom), nom: nomSur(recu.nom), telephone: texte(recu.telephone, 30),
      adresse: texte(recu.adresse, 200), codePostal: texte(recu.codePostal, 12), ville: texte(recu.ville, 100),
      date: recu.date, creneaux, heureDebut, heureFin, adultes, enfants12, moins3, formuleGroupe,
      reglementAccepte: recu.reglementAccepte === true,
      extrasChoisis, modePaiement, ...montants, ...(promo ? { codePromoApplique: promo.code } : {}),
      photosAvant: [], photosApres: [],
      statut: 'en_attente', demandeISO: new Date().toISOString(), paiement: { statut: 'non_paye' },
    },
  };
}

// La signature et les photos sont réaffichées dans le récapitulatif imprimable
// de la propriétaire : on n'accepte que de vraies images.
const estImage = v => /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(typeof v === 'string' ? v : '');

function etatDesLieux(e) {
  const signature = estImage(e?.signature) ? e.signature : null;
  const reponses = {};
  for (const [item, rep] of Object.entries(e?.reponses || {}).slice(0, 200)) {
    reponses[item.slice(0, 200)] = { present: rep?.present === true, fonctionnel: rep?.fonctionnel === true };
  }
  return { reponses, commentaire: texte(e?.commentaire, 2000), signature, date: new Date().toISOString() };
}

// Repart de la réservation EN BASE et n'y ajoute que ce que le client peut
// remplir, une seule fois : états des lieux d'une session payée, puis avis.
export function completerParClient(base, recu) {
  const r = { ...base };
  if (base.statut === 'acceptee' && montantEncaisse(base) > 0) {
    if (recu.edlEntreeFait && !base.edlEntreeFait) {
      r.edlEntreeFait = true;
      if (recu.edlEntree) r.edlEntree = etatDesLieux(recu.edlEntree);
    }
    if (recu.edlSortieFait && r.edlEntreeFait && !base.edlSortieFait) {
      r.edlSortieFait = true;
      r.edlValideProprio = false;
      if (recu.edlSortie) r.edlSortie = etatDesLieux(recu.edlSortie);
      if (Array.isArray(recu.photosCasse)) {
        r.photosCasse = recu.photosCasse.filter(p => estImage(p?.url)).slice(0, 20).map(p => ({ name: texte(p.name, 200), url: p.url }));
      }
      r.descriptionCasse = texte(recu.descriptionCasse, 2000);
    }
  }
  if (r.edlSortieFait && !base.note && entier(recu.note, 1, 5)) {
    r.note = recu.note;
    r.commentaire = texte(recu.commentaire, 2000);
  }
  return r;
}
