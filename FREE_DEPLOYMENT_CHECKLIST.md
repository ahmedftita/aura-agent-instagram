# Checklist de déploiement gratuit (0 €/mois) — AuraDigital Social Agent

Cette checklist vous permet de tester puis d'héberger **AuraDigital Social Agent** sans frais mensuels, tout en respectant les exigences de sécurité et les règles Meta.

---

## Phase A — Développement & tests en local (0 €/mois — recommandé maintenant)

- [x] `NODE_ENV=development` et `DEMO_MODE=true` dans `.env`
- [x] Backend sur `http://localhost:5000` (`nodemon` recharge automatiquement `.env`)
- [x] Frontend sur `http://localhost:5173`
- [x] Base de données locale sans installation via `USE_MEMORY_DB=true` *(les données sont réinitialisées au redémarrage)*
- [x] IA Groq branchée (`openai/gpt-oss-120b` — tier gratuit soumis aux limites de requêtes/min)
- [x] Séparation claire **données réelles vs `[DÉMO]`** (badge `DEMO`, flag `isDemo: true`, filtre **« Données réelles uniquement »** dans Analytique, priorité automatique aux comptes `oauth_unified` réels)
- [x] **Centre d'Approbation obligatoire** (`PENDING → APPROVED → EXECUTED`) actif pour tout DM / publication / campagne
- [ ] *(Optionnel, gratuit)* **Persister vos données locales sans payer** : créez un cluster **MongoDB Atlas M0 (gratuit 512 Mo)**, copiez `MONGODB_URI` dans `.env`, puis passez `USE_MEMORY_DB=false` *(votre compte Instagram connecté et vos prospects resteront sauvegardés entre deux redémarrages)*.
- [ ] *(Optionnel, gratuit)* **Tester les webhooks Meta en local** :
  1. Installez `cloudflared` (gratuit, sans compte) ou `ngrok` (tier gratuit).
  2. Lancez : `cloudflared tunnel --url http://localhost:5000`
  3. Copiez l'URL HTTPS temporaire `https://xxxx.trycloudflare.com/api/webhooks/instagram` dans **Meta Developers → Webhooks → Instagram**.
  4. Renseignez la même valeur que `META_WEBHOOK_VERIFY_TOKEN` dans `.env`.
  5. Remarque : si vous testez en mode Développement Meta, seuls les comptes ajoutés comme **testeurs/administrateurs** de l'app reçoivent les événements webhook.

---

## Phase B — Déploiement en ligne gratuit (quand vous serez prêt)

### 1. Base de données — **0 €/mois**
- **MongoDB Atlas M0 Free** (512 Mo, sauvegardes manuelles, suffisant pour démarrer la prospection Tunisie).
- Activez l'accès réseau (`0.0.0.0/0` uniquement avec un mot de passe fort ou l'IP sortante de l'hébergeur).

### 2. Hébergement App (API + Frontend ensemble via `Dockerfile`) — **0 €/mois**
Options gratuites courantes (sans engagement — vérifier les quotas au moment du déploiement) :
- **Render Free Web Service** *(déploiement direct depuis GitHub avec le `Dockerfile` fourni ; attention : mise en veille après 15 min d'inactivité — à noter pour les webhooks Meta qui attendent une réponse rapide)*
- **Koyeb Free Tier** *(1 service web gratuit selon disponibilité régionale)*
- **Frontend séparé** (optionnel) : **Cloudflare Pages** ou **Vercel Hobby** (0 €) pointant `VITE_API_URL` vers l'URL backend HTTPS.

### 3. Stockage médias pour la publication Instagram — **0 €/mois**
> L'API officielle Meta exige une URL **HTTPS publique** pour publier Posts, Carrousels, Reels ou Stories (`PUBLIC_MEDIA_BASE_URL`). Le disque local des hébergeurs gratuits est éphémère.
- **Cloudinary Free Tier** ou **Cloudflare R2 Free Tier** (10 Go gratuits) pour stocker les visuels exportés et fournir des URLs HTTPS publiques.

### 4. Variables d'environnement de production à générer (0 €)
Dans le tableau de bord de votre hébergeur (ne jamais commiter `.env`) :
- `NODE_ENV=production`
- `DEMO_MODE=false`
- `USE_MEMORY_DB=false`
- `TRUST_PROXY=true`
- `COOKIE_SECURE=true`
- `MONGODB_URI=` *(Atlas M0)*
- `CLIENT_URL=https://<votre-domaine-gratuit>`
- `JWT_SECRET=` *(généré via `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`)*
- `ENCRYPTION_KEY=` *(généré via `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)*
- `META_WEBHOOK_VERIFY_TOKEN=` *(généré aléatoirement)*
- `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` *(mot de passe fort unique — jamais `ChangeMe!Aura2026`)*
- `GROQ_API_KEY` *(pensez à renouveler la clé si elle a été partagée)*
- `META_APP_ID=872265262648315`
- `META_CONFIG_ID=1050361107437564`
- `META_APP_SECRET=` *(renouveler si partagé)*
- `INSTAGRAM_REDIRECT_URI=https://<votre-domaine>/api/instagram/auth/callback`
- `META_REDIRECT_URI=https://<votre-domaine>/api/instagram/auth/callback`
- `PUBLIC_MEDIA_BASE_URL=https://<votre-cdn-ou-domaine>`

### 5. Pages légales & validation Meta (0 €)
- Hébergez gratuitement une page statique **Politique de confidentialité** et **Instructions de suppression des données** (ex. **GitHub Pages** ou **Cloudflare Pages** — 0 €).
- Ajoutez l'URI HTTPS dans **Meta Developers → URI de redirection OAuth valides**.
- En mode *Development*, testez avec votre propre compte Instagram Business ajouté comme admin/testeur.
- Pour ouvrir à d'autres clients (mode *Live*), soumettez l'**App Review Meta** (gratuit) pour les permissions de votre Configuration ID `1050361107437564`.

---

## Garde-fous pour rester à 0 €/mois
- [ ] Ne pas activer de facturation automatique pay-as-you-go sur Render/Vercel/Cloudflare/Groq.
- [ ] Garder `DEMO_MODE=true` uniquement en local ; en production, `DEMO_MODE=false`.
- [ ] Utiliser le **Centre d'Approbation** pour limiter les appels API inutiles et garder un contrôle humain total.
