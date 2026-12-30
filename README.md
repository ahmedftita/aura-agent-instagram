# AuraDigital Social Agent

> **« Digital experiences. Unforgettable memories. »**  
> AI-Powered Instagram Growth & Client Management for **AuraDigital** (Tunisie).

Application MERN complète orientée production permettant de piloter la croissance Instagram, la prospection B2B (wedding planners, photographes, vidéastes, lieux, hôtels), la messagerie officielle Meta, le studio éditorial multilingue (FR, Darija TN, Arabe, EN), le CRM Kanban, l’assistant IA connecté aux données réelles et le **Centre d’Approbation obligatoire**.

---

## Principes de conformité & sécurité

- **Validation humaine obligatoire** : aucune action externe (DM Instagram, publication, programmation, activation de campagne) ne s’exécute sans passer par `PENDING → APPROVED → EXECUTED` dans le Centre d’Approbation (rôles `owner` / `admin` uniquement).
- **API officielle Meta Instagram** : OAuth officiel (`instagram_business_basic`, `instagram_business_manage_messages`, `instagram_business_content_publish`, `instagram_business_manage_insights`), stockage de jetons chiffrés en **AES-256-GCM**, vérification HMAC `X-Hub-Signature-256` sur les webhooks et respect de la **fenêtre de messagerie 24h**.
- **Aucun scraping non autorisé** : aucun scraping Instagram, aucun auto-follow, aucun DM froid automatisé, aucune donnée inventée.
- **Sécurité** : JWT HttpOnly + Bearer, protection CSRF double-submit, bcryptjs (cost 12), Helmet, rate limiting, validation Zod, assainissement des opérateurs MongoDB, CSV formula-injection protection, protection SSRF sur la recherche web publique.

---

## Architecture

```text
auradigital-social-agent/
├── server/src/
│   ├── config/        # env (Zod), db (MongoDB + optional memory fallback), logger (redaction)
│   ├── models/        # 13 Mongoose schemas (User, Prospect, InstagramAccount, Conversation,
│   │                  #   Message, Content, Approval, Campaign, Activity, BrandKnowledge,
│   │                  #   AIConversation, Notification, Settings)
│   ├── controllers/   # Logique HTTP de chaque module
│   ├── routes/        # /api/auth, dashboard, prospects, conversations, messages, content,
│   │                  #   calendar, approvals, campaigns, analytics, ai, instagram, settings,
│   │                  #   webhooks/instagram, notifications
│   ├── middleware/    # JWT auth + RBAC, CSRF, sanitize, rateLimiter, upload (Multer), validate, errorHandler
│   ├── services/      # aiService (Groq + 11 fonctions), aiBrainService, instagramService,
│   │                  #   approvalService, prospectScoring, researchService, analyticsService, notificationService
│   ├── validators/    # Schémas Zod
│   ├── jobs/          # Cron (relances, rappels calendrier, rapport hebdo, exécution des programmations APPROVED)
│   ├── webhooks/      # Vérification + traitement webhook Meta Instagram
│   ├── utils/         # AES-256-GCM crypto, CSV, pagination, audit, promptTemplates, errors
│   └── seeds/seed.js  # Seed idempotent (compte owner + base de connaissances + jeu [DÉMO])
├── client/src/
│   ├── api/           # Instance Axios + injection CSRF/JWT
│   ├── i18n/          # Multilingue FR (défaut), TN, AR (RTL), EN
│   ├── context/       # AuthContext
│   ├── components/    # Layout (11 modules sidebar + Topbar + banner DÉMO) & UI luxe
│   └── pages/         # Dashboard, Assistant IA, Prospect Hunter, CRM Kanban, Inbox,
│                      #   Studio Contenu, Calendrier, Approbations, Campagnes, Analytique, Paramètres
├── docker-compose.yml # MongoDB 7 local optionnel
├── .env.example
└── DEVELOPMENT_STATUS.md
```

---

## Installation locale

1. **Prérequis** : Node.js 20+ (testé sur Node v24.13.0), npm 10+, et MongoDB (Atlas, `mongod` local, ou Docker).
2. **Installer les dépendances** :
   ```bash
   npm install
   ```
3. **Configurer l’environnement** :
   Copiez `.env.example` vers `.env` et ajustez vos clés :
   ```powershell
   Copy-Item .env.example .env
   ```
   - Pour démarrer immédiatement **sans installer MongoDB**, laissez `USE_MEMORY_DB=true` et `DEMO_MODE=true`.
   - Pour un stockage persistant, lancez MongoDB (`docker compose up -d`) et passez `USE_MEMORY_DB=false` avec `MONGODB_URI=mongodb://127.0.0.1:27017/auradigital_social_agent`.
4. **Initialiser la base (seed idempotent)** :
   ```bash
   npm run seed
   ```
   Compte démonstration créé : `admin@auradigital.tn` / `ChangeMe!Aura2026` *(à changer impérativement en production)*.
5. **Lancer le backend et le frontend** :
   ```bash
   npm run dev
   ```
   - Frontend : http://localhost:5173
   - Backend API : http://localhost:5000/api/health

---

## Configuration des intégrations externes

### 1. Groq AI
- Renseignez `GROQ_API_KEY` (et optionnellement `GROQ_MODEL`, défaut `llama-3.3-70b-versatile`) dans `.env` **ou** depuis **Paramètres → Configuration Groq AI** (stockée chiffrée AES-256-GCM en base).
- Sans `GROQ_API_KEY` et avec `DEMO_MODE=true`, le service retourne des réponses structurées locales clairement étiquetées `provider: "demo_template"`.

### 2. Meta Instagram API (Instagram Login OAuth)
1. Créez une application Meta Developer (produit **Instagram API with Instagram Login**).
2. Configurez `META_APP_ID`, `META_APP_SECRET`, `META_REDIRECT_URI`, `META_WEBHOOK_VERIFY_TOKEN` et `PUBLIC_MEDIA_BASE_URL` (URL HTTPS publique des médias pour `media_publish`).
3. Soumettez à l’App Review Meta les permissions : `instagram_business_basic`, `instagram_business_manage_messages`, `instagram_business_content_publish`, `instagram_business_manage_insights`.
4. Enregistrez votre webhook sur `https://<votre-domaine>/api/webhooks/instagram`.
5. Sans identifiants Meta et avec `DEMO_MODE=true`, un compte sandbox clairement marqué `demo_sandbox` permet de tester localement le workflow complet d’approbation.

---

## Tests

```bash
# Backend (unitaires + intégration Supertest + MongoDB in-memory)
npm run test:server

# Frontend (Vitest + React Testing Library)
npm run test:client

# Tous les tests
npm test

# Build de production frontend
npm run build
```

---

## Déploiement en production

1. Définissez `NODE_ENV=production`, `DEMO_MODE=false`, `USE_MEMORY_DB=false`, `COOKIE_SECURE=true`.
2. Générez des secrets forts (`>= 32` caractères) pour `JWT_SECRET` et `ENCRYPTION_KEY`.
3. Configurez une base **MongoDB Atlas** (`MONGODB_URI`).
4. Buildez le client (`npm run build`) et hébergez `client/dist/` (ex. Vercel/Netlify/Nginx) en pointant `VITE_API_URL` vers votre backend HTTPS (`server/` sur Render/Railway/Fly/VPS).
5. Définissez `CLIENT_URL` sur le domaine exact de votre frontend.
6. Lancez `npm run seed` une première fois pour créer le compte `owner`, puis changez immédiatement son mot de passe.
