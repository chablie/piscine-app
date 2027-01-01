// Fonction serverless Vercel : GET /partage.jpg (voir "rewrites" dans vercel.json)
// Image affichée quand on partage le lien du site (WhatsApp, Facebook, SMS…) :
// la photo d'accueil de l'annonce, déjà publique.

import { selectUn } from '../lib/supabaseAdmin.js';

const RANG = 9; // PHOTOS_ACCUEIL.nuit dans src/App.jsx

export default async function handler(req, res) {
  try {
    const a = await selectUn('annonce', 'id', 1, `photo:data->photos->>${RANG},secours:data->photos->>0`);
    const [, type, base64] = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/s.exec(a?.photo || a?.secours || '') || [];
    if (!base64) return res.status(404).end();
    res.setHeader('Content-Type', type);
    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');
    return res.status(200).send(Buffer.from(base64, 'base64'));
  } catch (e) {
    console.error('Erreur partage:', e);
    return res.status(500).end();
  }
}
