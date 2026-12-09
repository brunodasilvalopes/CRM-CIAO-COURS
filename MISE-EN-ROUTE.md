# Mise en route — de « tout marche sans clé » à la prod

L'app se construit, se teste et s'ouvre **sans aucune clé** (voir « Démarrer en 5 commandes » dans le README).
Ce guide branche les vrais services, **dans l'ordre**. Chaque étape : ce qu'il faut faire, la commande, la durée
estimée, et la commande qui prouve que c'est bon. Rien n'est payant par défaut : payer reste une décision de Bruno.

Toutes les valeurs vont dans `.env.local` (copie de `.env.example`, jamais commité), puis dans les variables du
projet Vercel à l'étape 6.

```bash
cp .env.example .env.local
```

## 1. Supabase Postgres (≈ 15 min) — prérequis P2
1. Créer un projet Supabase (offre gratuite). En admin (éditeur SQL), une seule fois : un rôle de l'app
   (ex. `ciao_app`, LOGIN) propriétaire du schéma `ciao_pro`, et un rôle `analyste` (LOGIN,
   `default_transaction_read_only = on`, `statement_timeout = '10s'`) avec `USAGE` sur `ciao_pro`.
   Le schéma `ciao_pro` n'est pas exposé par l'API Supabase : pas de RLS nécessaire.
2. Renseigner `DATABASE_URL` (rôle de l'app) et `DATABASE_READONLY_URL` (rôle `analyste`), avec l'URL du pooler
   Supavisor en mode transaction (port 6543).
3. Créer les tables, les vues et les droits de l'analyste, puis la démo et tout vérifier :
```bash
pnpm db:migrate && pnpm db:seed && pnpm db:check
```
**Vérification** : `pnpm db:check` → migrate ×2, seed ×2, 0 doublon, chaque requête de `lib/queries.ts` OK (code 0) ;
`pnpm test` fait alors aussi tourner `tests/v-rythme.test.ts` (égalité code ↔ vue).

## 2. Clé IA (≈ 10 min) — prérequis P3
1. Créer une clé API (OpenAI par défaut, ou Anthropic) et **fixer un plafond de dépense mensuel** (quelques dollars suffisent ;
   les budgets internes sont 0,10 $ par run et 2 $ par jour, réglables dans /parametres).
2. `OPENAI_API_KEY=…` (ou `ANTHROPIC_API_KEY=…` avec des modèles `anthropic:…`) ; confirmer les modèles `MODEL_FAST` (revenue, ops) et `MODEL_SMART` (analyste), et les
   tarifs de `lib/agents/pricing.ts` (marqués « hypothèse »).
```bash
pnpm eval revenue && pnpm eval ops && pnpm eval analyste
```
**Vérification** : chaque évaluation ≥ 9/10 (code 0). `pnpm eval analyste` a besoin de l'étape 1 (base seedée).

## 3. Santé (≈ 1 min)
```bash
pnpm dev -p 3123
curl -s localhost:3123/api/health
```
**Vérification** : `{"database":"ok"}`. Après une question à l'analyste, `/agents` montre le run (modèle, tokens, coût).

## 4. Resend (≈ 5 min) — prérequis P3
1. Créer un compte Resend et une clé API, **sans domaine** : l'expéditeur de test `onboarding@resend.dev` n'envoie
   qu'à l'adresse du compte Resend, ce qui suffit pour la démo.
2. `RESEND_API_KEY=…`, `EMAIL_FROM=onboarding@resend.dev`, `APP_URL=http://localhost:3123` (puis l'URL de prod).
**Vérification** : dans `/leads`, coller un email reçu dont l'expéditeur est **votre propre adresse**, valider la
réponse dans `/aujourdhui` → l'email arrive (statut `envoyee`), avec le lien d'opposition. Sans clé : « envoi simulé ».

**Prospection** : `PROSPECTION_TEST_MODE=true` (défaut) et `PROSPECTION_TEST_EMAIL=<votre adresse Resend>` : tout
email de prospection validé part vers cette boîte, avec `[TEST]` dans l'objet. Ne passer `PROSPECTION_TEST_MODE`
à `false` qu'après l'accord de Ciao et du prof.
**Vérification** : `pnpm db:import-salles data/salles.csv`, `pnpm prospection`, valider une carte « Prospection » dans
`/aujourdhui` → l'email `[TEST] …` arrive dans la boîte de test, la salle passe en « Contacté ».

## 5. Comptes de l'équipe et secrets (≈ 5 min)
```bash
openssl rand -base64 32                     # → AUTH_SECRET
openssl rand -hex 24                        # → CRON_SECRET
pnpm user:add prenom@exemple.fr admin "Prénom"   # demande le mot de passe, affiche l'objet JSON
```
Mettre les objets JSON (un par membre, rôles `commercial|ops|direction|admin`) dans `TEAM_USERS_JSON=[…]`.
**Vérification** : `pnpm dev`, se connecter avec ce compte (les comptes de démo sont alors refusés, c'est normal).

## 6. Vercel (≈ 15 min) — prérequis P4
```bash
vercel link                                 # lier le dossier au projet
vercel env add AUTH_SECRET production       # répéter pour chaque variable de .env.local
vercel deploy --prod
```
Le cron de l'agent ops est déclaré dans `vercel.json` (`0 7 * * *`, en UTC) : Vercel l'appelle avec
`Authorization: Bearer $CRON_SECRET`.
**Vérification** :
```bash
curl -s https://<url-prod>/api/health                                         # {"database":"ok"}
curl -s -H "Authorization: Bearer $CRON_SECRET" https://<url-prod>/api/cron/ops   # propositions de relance
E2E_BASE_URL=https://<url-prod> E2E_EMAIL=… E2E_PASSWORD=… DATABASE_URL=x OPENAI_API_KEY=x CRON_SECRET=… pnpm e2e
```
Le dernier lance aussi le parcours de la démo (`e2e/parcours.spec.ts`, sauté tant que ces variables manquent :
`DATABASE_URL`/`OPENAI_API_KEY` y servent seulement d'interrupteur, les vraies valeurs sont sur Vercel).

## Récapitulatif des preuves
| Étape | Commande | Attendu |
|---|---|---|
| Sans clé | `pnpm test && pnpm typecheck && pnpm lint && pnpm build && pnpm e2e` | tout vert, parcours sauté |
| 1 | `pnpm db:check` | tout OK, code 0 |
| 2 | `pnpm eval revenue` / `ops` / `analyste` | ≥ 9/10 chacun |
| 3 | `curl /api/health` | `{"database":"ok"}` |
| 4 | valider une réponse vers sa propre boîte | email reçu |
| 6 | `pnpm e2e` contre la prod | smoke + parcours verts |
