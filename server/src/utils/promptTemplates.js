export const SERVICE_LABELS = {
  digital_invitation: {
    fr: 'Invitations digitales personnalisées',
    en: 'Personalized digital wedding invitations',
    ar: 'دعوات زفاف رقمية مخصصة',
    tn: 'استدعاءات عرس ديجيتال مخصّصة',
  },
  private_gallery: {
    fr: 'Galeries de mariage privées en ligne',
    en: 'Private online wedding galleries',
    ar: 'معارض زفاف خاصة عبر الإنترنت',
    tn: 'غاليري عرس خاصة أونلاين',
  },
  qr_photo_sharing: {
    fr: 'Partage photo par QR code',
    en: 'QR-code photo sharing',
    ar: 'مشاركة الصور عبر رمز QR',
    tn: 'مشاركة التصاور بالـ QR code',
  },
  guest_media_collection: {
    fr: 'Collecte photos et vidéos des invités',
    en: 'Guest photo and video collection',
    ar: 'جمع صور وفيديوهات الضيوف',
    tn: 'جمع تصاور وفيديوهات الضياف',
  },
  event_digital_experience: {
    fr: 'Expériences digitales événementielles',
    en: 'Digital event experiences',
    ar: 'تجارب رقمية للفعاليات',
    tn: 'تجارب ديجيتال للمناسبات',
  },
  aftermovie_production: {
    fr: 'Aftermovie de mariage avec consentement des invités',
    en: 'Wedding aftermovie using guest-submitted media with consent',
    ar: 'فيديو تذكاري للزفاف بموافقة الضيوف',
    tn: 'Aftermovie للعرس بموافقة الضياف',
  },
  custom_experience: {
    fr: 'Expériences digitales sur mesure',
    en: 'Customized digital event experiences',
    ar: 'تجارب رقمية مخصصة بالكامل',
    tn: 'تجارب ديجيتال على المقاس',
  },
};

export const LANGUAGE_INSTRUCTIONS = {
  fr: 'Écris en français élégant, éditorial et raffiné (adapté au marché du mariage de luxe en Tunisie).',
  en: 'Write in refined, luxury editorial English suitable for high-end weddings and events in Tunisia.',
  ar: 'اكتب باللغة العربية الفصحى الراقية بأسلوب فاخر ومناسب لقطاع الأعراس والفعاليات في تونس.',
  tn: 'Écris en darija tunisienne élégante et respectueuse (en alphabet arabe avec quelques termes usuels mariage comme QR code / galerie / invitation si naturel), chaleureuse et professionnelle.',
};

export const TONE_INSTRUCTIONS = {
  luxury_editorial: 'Ton luxe éditorial : sobre, poétique, raffiné, sans superlatifs agressifs ni émojis excessifs.',
  warm_partnership: 'Ton chaleureux et collaboratif : axé sur le partenariat gagnant-gagnant entre professionnels du mariage.',
  modern_concise: 'Ton moderne, direct et élégant : phrases courtes, forte clarté de valeur.',
  emotional_storytelling: 'Ton émotionnel et cinématographique : met en valeur les souvenirs intemporels et l’expérience des invités.',
  professional_b2b: 'Ton professionnel B2B : structuré, orienté différenciation client, prestige et gain de temps.',
};

export function buildSystemContext(brandEntries = []) {
  const knowledgeText =
    brandEntries.length > 0
      ? brandEntries.map((e) => `- [${e.category}] ${e.title}: ${e.content}`).join('\n')
      : `- AuraDigital: Expériences digitales de luxe pour mariages et événements en Tunisie.
- Tagline: "Digital experiences. Unforgettable memories."
- Services: Invitations digitales personnalisées, galeries privées, partage QR code, collecte photos/vidéos invités, expériences digitales événementielles, aftermovie avec consentement explicite des invités, expériences sur mesure.
- Identité: Ivoire, beige, champagne, or, éditorial, cinématographique.`;

  return `Tu es le stratège IA officiel de AuraDigital, marque tunisienne d'expériences digitales de luxe pour mariages et événements ("Digital experiences. Unforgettable memories.").
Base de connaissances de la marque :
${knowledgeText}

Règles impératives de conformité :
1. Réponds STRICTEMENT en JSON valide conforme au schéma demandé.
2. Ne fabrique JAMAIS de faits privés, de métriques inexistantes ou de contacts non fournis.
3. Respecte le consentement des invités pour toute mention de collecte média ou d'aftermovie.
4. N'affirme jamais qu'un message a été envoyé ou qu'un post a été publié : tu prépares uniquement des brouillons soumis à validation humaine.`;
}
