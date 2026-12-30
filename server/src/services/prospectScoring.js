// Transparent rule-based scoring engine (0–100) for AuraDigital Tunisia prospects.
// Never invents private Instagram metrics — scores only verified fields supplied in the record.

const TIER_1_CITIES = ['tunis', 'la marsa', 'gammarth', 'carthage', 'sidi bou said', 'hammamet', 'sousse', 'djerba'];
const TIER_2_CITIES = ['sfax', 'monastir', 'nabeul', 'bizerte', 'mahdia', 'tabarka', 'tozeur'];

const LUXURY_KEYWORDS = [
  'luxe',
  'luxury',
  'prestige',
  'haut de gamme',
  'bespoke',
  'sur mesure',
  'palace',
  'resort',
  'boutique',
  'destination',
  'editorial',
  'éditorial',
  'cinematic',
  'fine art',
  'élégant',
  'elegance',
  'exclusive',
  'exclusif',
];

const CATEGORY_SERVICE_MAP = {
  wedding_planner: 'digital_invitation',
  photographer: 'private_gallery',
  videographer: 'aftermovie_production',
  venue: 'qr_photo_sharing',
  hotel: 'event_digital_experience',
  event_organizer: 'guest_media_collection',
  other: 'custom_experience',
};

export function computeProspectScore(prospect = {}) {
  const bio = `${prospect.businessName || ''} ${prospect.publicBio || ''} ${(prospect.tags || []).join(' ')} ${prospect.publicResearchMeta?.metaDescription || ''}`.toLowerCase();
  const city = String(prospect.city || '').toLowerCase();

  // 1. Portfolio & activity signal (0–25)
  let portfolioSignal = 8;
  if (prospect.hasActivePortfolio === true) portfolioSignal = 25;
  else if (prospect.hasActivePortfolio === false) portfolioSignal = 5;
  else if (prospect.instagramUrl || prospect.instagramHandle || prospect.website) portfolioSignal = 17;

  // 2. Digital experience gap signal (0–30) — highest when NO visible digital invitation exists
  let digitalGapSignal = 18; // unknown = moderate opportunity
  if (prospect.hasVisibleDigitalInvitation === false) {
    digitalGapSignal = 30;
  } else if (prospect.hasVisibleDigitalInvitation === true) {
    digitalGapSignal = 10; // still possible upsell (QR/aftermovie/gallery)
  }

  // 3. Luxury positioning fit (0–20)
  let luxuryFitSignal = 8;
  if (prospect.estimatedTier === 'luxury') luxuryFitSignal = 20;
  else if (prospect.estimatedTier === 'premium') luxuryFitSignal = 16;
  else if (prospect.estimatedTier === 'standard') luxuryFitSignal = 10;
  const keywordHits = LUXURY_KEYWORDS.filter((kw) => bio.includes(kw)).length;
  luxuryFitSignal = Math.min(20, luxuryFitSignal + Math.min(6, keywordHits * 2));

  // 4. Contactability signal (0–15)
  let contactabilitySignal = 0;
  if (prospect.instagramHandle || prospect.instagramUrl) contactabilitySignal += 5;
  if (prospect.email) contactabilitySignal += 4;
  if (prospect.phone) contactabilitySignal += 3;
  if (prospect.website) contactabilitySignal += 3;
  contactabilitySignal = Math.min(15, contactabilitySignal);

  // 5. Tunisia target market location signal (0–10)
  let locationSignal = 4;
  if (TIER_1_CITIES.some((c) => city.includes(c))) locationSignal = 10;
  else if (TIER_2_CITIES.some((c) => city.includes(c))) locationSignal = 7;

  const total = Math.max(
    0,
    Math.min(100, portfolioSignal + digitalGapSignal + luxuryFitSignal + contactabilitySignal + locationSignal)
  );

  const recommendedService =
    prospect.recommendedService || CATEGORY_SERVICE_MAP[prospect.category] || 'digital_invitation';

  return {
    score: total,
    scoreBreakdown: {
      portfolioSignal,
      digitalGapSignal,
      luxuryFitSignal,
      contactabilitySignal,
      locationSignal,
    },
    recommendedService,
  };
}

export function buildHeuristicFiveAxes(prospect = {}) {
  const hasWeb = Boolean(prospect.website);
  const hasIg = Boolean(prospect.instagramHandle || prospect.instagramUrl);
  const hasEmail = Boolean(prospect.email);
  const hasPhone = Boolean(prospect.phone);
  const hasAddress = Boolean(prospect.address);
  const hasDesc = Boolean(prospect.publicBio || prospect.publicResearchMeta?.metaDescription);
  const city = String(prospect.city || '').toLowerCase();

  // 1. Présence digitale (0–20)
  const dpMissing = [];
  let dpScore = 4;
  if (hasWeb) dpScore += 8;
  else dpMissing.push('Site web officiel absent ou non renseigné');
  if (hasIg) dpScore += 6;
  else dpMissing.push('Compte Instagram non renseigné');
  if (prospect.hasActivePortfolio === true) dpScore += 2;
  else if (prospect.hasActivePortfolio === null) dpMissing.push('Activité du portfolio non vérifiée');

  // 2. Qualité de présentation (0–20)
  const pqMissing = [];
  let pqScore = 5;
  if (prospect.publicResearchMeta?.pageTitle) pqScore += 5;
  else pqMissing.push('Titre / présentation du site officiel non vérifié');
  if (hasDesc) pqScore += 5;
  else pqMissing.push('Description publique manquante');
  if (prospect.estimatedTier === 'luxury') pqScore += 5;
  else if (prospect.estimatedTier === 'premium') pqScore += 3;
  else pqMissing.push('Positionnement tarifaire/luxe inconnu');

  // 3. Compatibilité services AuraDigital (0–20)
  const sfMissing = [];
  let sfScore = ['wedding_planner', 'photographer', 'videographer', 'venue', 'hotel', 'event_organizer'].includes(
    prospect.category
  )
    ? 14
    : 8;
  if (prospect.hasVisibleDigitalInvitation === false) sfScore += 6;
  else if (prospect.hasVisibleDigitalInvitation === true) sfScore += 2;
  else sfMissing.push("Présence d'une offre d'invitation digitale existante non vérifiée");

  // 4. Potentiel commercial (0–20)
  const cpMissing = [];
  let cpScore = 8;
  if (TIER_1_CITIES.some((c) => city.includes(c))) cpScore += 8;
  else if (TIER_2_CITIES.some((c) => city.includes(c))) cpScore += 5;
  else cpMissing.push('Ville hors zones prioritaires Tunisie ou non précisée');
  if (prospect.verificationStatus === 'website_verified' || prospect.verificationStatus === 'manual_verified') {
    cpScore += 4;
  } else {
    cpMissing.push('Entreprise pas encore vérifiée sur site officiel');
  }

  // 5. Complétude des contacts (0–20)
  const ccMissing = [];
  let ccScore = 0;
  if (hasEmail) ccScore += 7;
  else ccMissing.push('Email professionnel manquant');
  if (hasPhone) ccScore += 6;
  else ccMissing.push('Téléphone manquant');
  if (hasIg) ccScore += 4;
  else ccMissing.push('Instagram manquant');
  if (hasAddress) ccScore += 3;
  else ccMissing.push('Adresse physique manquante');

  const clamp20 = (n) => Math.max(0, Math.min(20, Math.round(n)));
  return {
    digitalPresence: {
      score: clamp20(dpScore),
      justification: `Basé sur ${hasWeb ? 'site web renseigné' : 'absence de site'}, ${hasIg ? 'Instagram renseigné' : 'Instagram absent'}.`,
      missingData: dpMissing,
    },
    presentationQuality: {
      score: clamp20(pqScore),
      justification: hasDesc ? 'Description publique disponible pour évaluer la présentation.' : 'Informations de présentation limitées.',
      missingData: pqMissing,
    },
    serviceFit: {
      score: clamp20(sfScore),
      justification: `Catégorie "${prospect.category || 'other'}" compatible avec les offres AuraDigital${
        prospect.hasVisibleDigitalInvitation === false ? ' sans invitation digitale visible' : ''
      }.`,
      missingData: sfMissing,
    },
    commercialPotential: {
      score: clamp20(cpScore),
      justification: `Marché ciblé : ${prospect.city || 'non précisé'} • Statut de vérification : ${prospect.verificationStatus || 'unverified'}.`,
      missingData: cpMissing,
    },
    contactCompleteness: {
      score: clamp20(ccScore),
      justification: `${[hasEmail && 'email', hasPhone && 'téléphone', hasIg && 'Instagram', hasAddress && 'adresse'].filter(Boolean).join(', ') || 'Aucun contact direct renseigné'}.`,
      missingData: ccMissing,
    },
  };
}

export function detectLanguageFromText(text = '') {
  const sample = String(text || '').trim();
  if (!sample) return 'unknown';

  const hasArabic = /[\u0600-\u06FF]/.test(sample);
  if (hasArabic) {
    // Common Tunisian Arabic lexical markers
    const tnMarkers = /(عسلامة|بقداش|كيفاش|برشا|مليح|شنوة|نحب|يعيشك|الضياف|العرس|تو|باهي|فما|كان|بالله|خاطر|متاع|نتاعي|تصاور)/;
    if (tnMarkers.test(sample)) return 'tn';
    return 'ar';
  }

  // Arabizi Tunisian markers
  const arabiziMarkers = /\b(aslema|slm|3aslema|barcha|kifech|9adech|behi|nheb|brabi|mta3|yaatik|sa7a|aychek|3ers|taswir)\b/i;
  if (arabiziMarkers.test(sample)) return 'tn';

  const enMarkers = /\b(hello|hi|wedding|price|pricing|interested|package|collaboration|gallery|invitation|thank|please|could|would|available|the|for|your|with)\b/gi;
  const frMarkers = /\b(bonjour|bonsoir|merci|mariage|prix|tarif|devis|partenariat|galerie|invitation|disponible|pour|avec|vous|nous|expérience|est|quel|une|des|les)\b/gi;

  const enHits = (sample.match(enMarkers) || []).length;
  const frHits = (sample.match(frMarkers) || []).length;

  if (enHits > frHits) return 'en';
  if (frHits > 0) return 'fr';
  return 'fr';
}
