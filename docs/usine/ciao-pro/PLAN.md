# Plan — Ciao Pro (4 jalons, révisé après challenge)

Principe : le plus simple qui marche. Tout se construit et se prouve **sans clé** ; les gestes avec clés et la mise
en prod sont des prérequis Bruno `apres`. Les 9 phases du `CLAUDE.md` sont regroupées :
J1 = phases 0+1 · J2 = phases 2+3 · J3 = phases 4+5+7 (revenue, ops, traçage, budgets) · J4 = phases 6+8 (analyste,
dashboard, /agents, finition, démo). Aucun jalon n'attend un prérequis : tous les prérequis sont `apres`.

## Choix transverses (s'appliquent à tous les jalons)
- **Un seul point d'accès aux données** : `lib/clickhouse.ts` expose `getClient()` (retourne `null` si
  `CLICKHOUSE_URL` absent) et une **table des colonnes système par table** :
  - versionnée + suppression (`comptes`, `contacts`, `leads_entrants`, `commandes`, `agent_actions`) :
    `insertVersion(table, rows)` ajoute `version = Date.now()`, `is_deleted = 0` ; `softDelete(table, id)` ;
  - versionnée seule (`parametres`) : `insertVersion` ajoute `version` **sans** `is_deleted` ;
  - événements (`releves`, `activites`, MergeTree) : `insertEvent(table, rows)` sans `version` ni `is_deleted`.
  - `updateVersion(table, id, patch)` : lit la ligne courante avec `FINAL`, fusionne le patch, réinsère la **ligne
    complète** en nouvelle version. **Toute modification** (statut, perdu + raison, attribution, upsert de l'agent
    revenue, opposition) passe par là ; jamais d'insert partiel.
  - `selectFinal(sql, params)` refuse une requête sur table versionnée sans `FINAL`.
  Pages et routes testent `null` → état « Base non configurée » (jamais de 500). Tests : **faux client** qui
  enregistre les requêtes ; les clés insérées par table sont comparées aux colonnes du DDL (parsé depuis `schema.sql`).
- **Requêtes centralisées** : chaque requête SQL utilisée par un écran ou un agent est déclarée dans
  `lib/queries.ts` (nom + SQL + paramètres d'exemple). Le script `pnpm db:check` (J1, enrichi à chaque jalon)
  enchaîne migrate ×2, seed ×2, vérifie l'absence de doublons (`count()` vs `count() FINAL` / ids uniques pour
  `releves`/`activites`), puis exécute chaque requête de `lib/queries.ts` et affiche OK/KO par requête. Sans base :
  message clair, code 1. C'est **la** commande qui montre d'un coup ce qui casse une fois P2 levé.
- **Ids** : tous au format UUID. Le seed utilise des UUID déterministes (UUIDv5 sur un espace de noms fixe, via
  `crypto` de Node, sans dépendance).
- **LLM injectable** : `lib/agents/llm.ts` expose `generateStructured({model, system, prompt, schema, maxOutputTokens})` ;
  en test une fonction simulée qui compte ses appels. Sans `ANTHROPIC_API_KEY` : pas d'appel, action `alerte`
  « IA non configurée ».
- **Budgets** : avant l'appel, `estimateMaxCost = tokens d'entrée estimés (longueur/4) + maxOutputTokens` × tarif
  (`lib/agents/pricing.ts`, marqué hypothèse). Refus si l'estimation dépasse `budget_ia_run_usd` ou si
  coût du jour (somme `agent_actions.cout_usd`) + estimation dépasse `budget_ia_jour_usd` → 0 appel, action `alerte`.
- **Email** : `lib/email.ts` ; sans `RESEND_API_KEY` → « envoi simulé » (action `validee`, mention visible). Le lien
  d'opposition est ajouté par le code dans `buildEmail()`.
- **Auth** : Auth.js credentials, utilisateurs de `TEAM_USERS_JSON`. Si absent **et** `NODE_ENV !== 'production'`,
  4 utilisateurs de démo fictifs (un par rôle, mot de passe `demo`). En production sans `TEAM_USERS_JSON` : login
  refusé avec message clair. `AUTH_SECRET` absent en dev : secret de dev fixe, jamais en prod.
- **Rôles** : `lib/roles.ts` (`can(role, action)`, `requireRole(session, roles)`). La logique de chaque écriture est
  une fonction testable `xxx(session, input, client)` ; la server action ou la route ne fait que `auth()` puis
  l'appelle. **Toutes les routes `/api/*` sauf `health`, `auth`, `opposition` et `cron/ops` exigent une session**
  (401 sinon) ; `valider`/`rejeter` : commercial, ops, admin ; `analyste` : tout rôle connecté ; `leads` : session
  ou formulaire public explicitement marqué (décision notée).
- **Redirection** : `proxy.ts` si Next ≥ 16 (sinon `middleware.ts`) redirige tout `(app)` non connecté vers
  `/login`. Script lint = `eslint .` (pas `next lint`). Versions exactes de Next et next-auth notées dans
  `DECISIONS.md` et le carnet.
- **Paramètres** : `lib/params.ts` lit `parametres FINAL` (cache 60 s) ; sans base, défauts recopiés dans
  `lib/params-defaults.ts` (seule copie, testée contre les `INSERT` de `schema.sql`, doublon `canettes_par_carton`
  toléré : la dernière valeur gagne), badge « hypothèse ».
- **shadcn/ui** pour les composants génériques ; composants métier : `ActionCard`, `ScoreBadge`, `StatusBadge`,
  `StockGauge`, `NavRole`.

## J1 — Socle + données
**But** : app Next.js qui compile sans clé, login, nav par rôle, `/api/health` honnête, scripts de données (migrate,
seed, import, db:check, user:add) prouvés sur doublure.
**Fichiers** : `package.json` (scripts `dev build start lint typecheck test test:coverage e2e eval db:migrate db:seed
db:import db:check user:add`), `tsconfig.json`, `next.config.ts`, `vitest.config.ts`, `.env.example`,
`proxy.ts` (ou `middleware.ts`), `app/layout.tsx`, `app/(auth)/login/page.tsx`, `app/(app)/layout.tsx`,
`app/api/health/route.ts`, `app/api/auth/[...nextauth]/route.ts`, `lib/clickhouse.ts`, `lib/queries.ts`,
`lib/auth.ts`, `lib/roles.ts`, `lib/params.ts`, `lib/params-defaults.ts`, `lib/rules/quality.ts`,
`clickhouse/schema.sql` (`git mv`, `CHANGER_MOI` remplacé au migrate par `CLICKHOUSE_READONLY_PASSWORD`),
`clickhouse/migrate.ts` (avec `splitSql()` exportée), `scripts/seed-demo.ts`, `scripts/import-leads.ts`,
`scripts/db-check.ts`, `scripts/user-add.ts`, `tests/fixtures/leads-fictif.csv`, `tests/*.test.ts`,
`docs/usine/ciao-pro/DECISIONS.md`.
**Approche** :
- `create-next-app` (TS, Tailwind, App Router, ESLint, pnpm) puis `shadcn init` ; `@clickhouse/client`, `next-auth`
  v5, `bcryptjs`, `zod`, `vitest`, `@vitest/coverage-v8`, `tsx`. Se caler sur les versions installées.
- `/api/health` : `{clickhouse, langfuse}` avec `ok` | `absent` | `erreur` ; 200 sauf service configuré en erreur (503).
- `splitSql()` : retire les commentaires `--` **avant** de découper par `;` (le schéma contient un commentaire avec `;`).
- `seed-demo.ts` : 30 comptes fictifs, UUID déterministes, dates relatives à aujourd'hui, cas variés (à risque,
  rupture, sans relevé, opposé, perdu, 2 relevés incohérents) ; commandes avec `livree_at` renseigné. Insère seulement
  les ids manquants pour `releves`/`activites`. Logique pure dans `buildDemoData(today)`.
- `import-leads.ts <csv> [--dry-run]` : `quality.ts`, rapport `data/import-report.md`, colonne goûts ignorée.
  Prouvé sur fixture fictive (15 pros, 5 invalides, 10 jetables, 1 doublon, 5 sources vides, 2 villes incohérentes).
- `user-add.ts <email> <role>` : demande le mot de passe (stdin), affiche la ligne JSON avec `passwordHash` bcrypt à
  coller dans `TEAM_USERS_JSON`.
**Tests d'abord** : `quality.test.ts` ; `clickhouse.test.ts` (colonnes système par table : clés insérées pour
`parametres`, `releves`, `comptes` = colonnes du DDL ; `updateVersion` après changement de statut garde tous les
autres champs identiques ; `selectFinal` refuse sans FINAL) ; `migrate.test.ts` (`splitSql(schema.sql)` : nombre
exact d'instructions du fichier, aucune ne commence par `--`) ; `import.test.ts` (15/5/10/1/5/2) ; `seed.test.ts`
(30 comptes, ids stables, **tous les `id`/`*_id`/`parraine_par` matchent la regex UUID**, chaque cas présent, emails
en `example.com`) ; `params.test.ts` ; `user-add.test.ts` (hash vérifiable par `bcrypt.compare`).
**Acceptation** (dans le worktree, sans `.env`) :
1. `pnpm install && pnpm typecheck && pnpm lint && pnpm build` → code 0.
2. `pnpm test` → tous verts.
3. `pnpm dev` puis `curl -s -w '%{http_code}' localhost:3000/api/health` → `{"clickhouse":"absent","langfuse":"absent"}200` ;
   `curl -s localhost:3000/login` contient « Connexion » ; `curl -s -o /dev/null -w '%{http_code}' localhost:3000/comptes` → 307.
4. `pnpm db:import tests/fixtures/leads-fictif.csv --dry-run` → rapport 15 / 5 / 10 / 1 / 5 / 2.
5. `pnpm db:migrate` et `pnpm db:check` sans base → message « CLICKHOUSE_URL manquant », code 1, pas de trace de pile.
6. `grep -rniE "ALTER TABLE .* (UPDATE|DELETE)|DELETE FROM|^\s*UPDATE " app lib scripts clickhouse/migrate.ts` → vide.
**Risques** : versions Next 16 / Auth.js v5 beta (s'en tenir aux types installés) ; idempotence réelle non prouvable
sans ClickHouse (→ P2 + `db:check`).
**Hors jalon** : écrans métier, règles de score/stock, agents, déploiement.

## J2 — Règles métier + CRM cœur
**But** : règles calculées en code et testées (≥ 90 %), écrans CRM de base avec rôles côté serveur.
**Fichiers** : `lib/rules/exclusions.ts`, `score.ts`, `stock.ts`, `relance.ts`, `statuts.ts` + tests ;
`lib/data/comptes.ts` (logique d'écriture testable) ; requêtes ajoutées à `lib/queries.ts` ;
`app/(app)/comptes/page.tsx`, `comptes/[id]/page.tsx`, `pipeline/page.tsx`, `releve/page.tsx`, `relances/page.tsx`,
`leads/page.tsx`, `parametres/page.tsx`, avec `loading.tsx`/`error.tsx` (partagés par segment acceptés) ;
`app/(app)/actions.ts` (server actions minces) ; `ScoreBadge`, `StatusBadge`, `StockGauge`.
**Approche** : fonctions pures, paramètres en argument. **Jours = différence de dates calendaires en
Europe/Paris** (comme `dateDiff('day')` de `v_rythme` ; lire son SQL et le citer en commentaire). Formulaire commande
avec champ « livrée le » (défaut aujourd'hui) + action « marquer livrée » (via `updateVersion`), sinon `v_rythme`
ne calcule rien. Kanban minimal (HTML5 natif) ; `perdu` → `Dialog` raison obligatoire. Sans base : « Base non
configurée — lancez `pnpm db:migrate` », formulaires désactivés.
**Tests d'abord** : classes aux bornes 39/40/69/70 ; champ inconnu = 0 ; compte exclu → pas de score ;
`max(jours,1)` ; **bornes calendaires (23 h → 1 h le lendemain = 1 jour)** ; date de relance ; quantité `ceil` jamais
sous le minimum ; sans relevé = dernière commande ; 2 relevés même jour incohérents → `alerte` ; 14 j sans relevé →
`appel_suivi` puis tous les 14 j ; statuts 1re/2e/à risque ; **une commande créée par la logique d'écriture + un
relevé → date de relance non nulle** ; `roles.test.ts` : `saveParams(session ops, …)` → refus 403 et aucune écriture
sur le faux client, `admin` → nouvelle version complète. Test d'égalité code ↔ `v_rythme` : écrit, **comptes en
alerte exclus**, `it.skipIf(!CLICKHOUSE_URL)`.
**Acceptation** (sans `.env`) :
1. `pnpm test:coverage` → tous verts, lignes ≥ 90 % sur `lib/rules/` (seuil dans `vitest.config.ts`).
2. `pnpm typecheck && pnpm lint && pnpm build` → code 0 ; le build liste les 7 routes.
3. `loading.tsx` et `error.tsx` couvrent ces 7 routes (ou leur segment).
4. grep C4 du J1 → vide.
**Risques** : Kanban trop riche (rester minimal) ; égalité `v_rythme` prouvée seulement après P2.
**Hors jalon** : agents, /aujourdhui, /dashboard, /analyste, /agents.

## J3 — Agents revenue et ops, validation humaine, traçage, budgets
**But** : le cœur agentique avec tous les garde-fous en code, jouable sans clé (LLM simulé), prêt pour les clés.
**Fichiers** : `lib/agents/llm.ts`, `prompts.ts` (mot pour mot du `CLAUDE.md`), `pricing.ts`, `guards.ts`
(opposition, budgets, anti-prix par agent), `revenue.ts`, `ops.ts`, `actions.ts`, `lib/email.ts`, `lib/langfuse.ts`,
`instrumentation.ts` (Langfuse OTel seulement si clés), `app/api/leads/route.ts`,
`app/api/actions/[id]/valider/route.ts`, `rejeter/route.ts`, `app/api/opposition/[token]/route.ts` + page de
confirmation, `app/api/cron/ops/route.ts`, `app/(app)/aujourdhui/page.tsx` + `loading`/`error`,
`components/ActionCard.tsx`, `evals/revenue.json`, `evals/ops.json`, `evals/run.ts`, tests.
**Approche** : séquence code → LLM → code du `CLAUDE.md`. Le LLM ne voit jamais de prix ; `{{OFFRE_PRO}}`,
`{{LIEN_APPEL}}`, `{{QUANTITE}}` remplacés par le code. **Garde anti-prix par agent** : revenue refuse prix (`€`,
montant décimal), remise (`\d+\s*%`), délai chiffré (`\d+\s*jours?`) ; ops refuse prix, remise et tout
`\d+\s*cartons?` écrit en dur (seul `{{QUANTITE}}` est permis), « jours » autorisé. Violation → action `alerte`.
Opposition : jeton HMAC (`AUTH_SECRET`) ; **GET affiche une page de confirmation, seul le POST** (« Confirmer
l'opposition ») écrit la nouvelle version du contact via `updateVersion`. Cron : **401 si `CRON_SECRET` vide**, comparaison
en temps constant. Coût réel = tokens × tarif ; `trace_id` = id de trace OTel si Langfuse actif, sinon vide.
`evals/run.ts <agent>` : sans clé → « Clé ANTHROPIC_API_KEY absente : évaluation impossible », code 2 ; avec clé →
x/10, code 0 si ≥ 9. **Cas d'éval** : depuis `docs/usine/ciao-pro/cas-de-test.md` s'il existe (P1) ; sinon le
constructeur écrit lui-même 10 cas par agent d'après les règles et prompts du `CLAUDE.md` (opposition, jetable,
mineurs, exclusivité, particulier, spam, motif stock, suivi sans relevé, perdu exclu…), noté « décidé par Claude en
autonomie » dans `DECISIONS.md`. J3 n'attend jamais P1.
**Tests d'abord** (LLM simulé, faux client) : contacts tous opposés → 0 appel ; budget run (estimation) ou jour
dépassé → 0 appel + `alerte` ; jetable → `spam` sans appel ; compte exclu → pas de brouillon ; action `proposee`
seulement ; envoi après `valider` seulement (rejeter → jamais) ; lien d'opposition dans chaque corps ; revenue « 2,50 € »
ou « livré en 3 jours » → `alerte` ; **ops « il vous reste environ 5 jours de stock » accepté, « 3 cartons » écrit en
dur refusé** ; jeton falsifié → 400 ; **GET opposition n'écrit rien**, POST écrit une version complète ; cron sans
secret ou avec `Bearer undefined` (variable absente) → 401 ; **POST valider/rejeter sans session → 401, aucune
écriture, aucun envoi** ; ops : motifs `stock`/`suivi_sans_releve`, quantité du code inchangée, opposés et `perdu`
exclus ; sans clé → aucune exception, aucune action `envoyee`.
**Acceptation** (sans `.env`) :
1. `pnpm test` → tous verts.
2. `pnpm typecheck && pnpm lint && pnpm build` → code 0 ; build liste `/aujourdhui` et les routes API.
3. `pnpm eval revenue` → message « clé absente », code non nul ; `evals/revenue.json` et `evals/ops.json` : 10 cas chacun.
4. `pnpm dev` puis `curl -s -X POST localhost:3000/api/leads -H 'content-type: application/json' -d @tests/fixtures/lead-crossfit.json`
   → JSON explicite, jamais 500 ; `curl -s -o /dev/null -w '%{http_code}' localhost:3000/api/cron/ops` → 401.
5. `git grep -nE "sk-ant-|re_[A-Za-z0-9]{10,}|pk-lf-|sk-lf-"` → vide.
**Risques** : API `@langfuse/otel` et télémétrie AI SDK (lire les `.d.ts` installés, noter la version) ;
identifiants de modèles à confirmer (P3).
**Hors jalon** : analyste, dashboard, /agents, Playwright.

## J4 — Analyste, tableau de bord, /agents, finition et démo
**But** : les 3 derniers écrans, la finition UX, README, mise en route, Playwright, dépôt prêt à déployer.
**Fichiers** : `lib/agents/analyste.ts`, `lib/agents/tools.ts`, `app/api/analyste/route.ts` (session exigée),
`app/(app)/analyste/page.tsx`, `dashboard/page.tsx`, `agents/page.tsx`, leurs `loading`/`error`,
`evals/analyste.json`, mode sombre (`next-themes`), `README.md`, `MISE-EN-ROUTE.md`, `vercel.json` (cron
`0 7 * * *`), `playwright.config.ts`, `e2e/smoke.spec.ts`, `e2e/parcours.spec.ts`, requêtes ajoutées à `lib/queries.ts`,
`CLAUDE.md` (phases cochées).
**Approche** : garde SQL en code (une instruction, `SELECT`/`WITH`, aucun mot-clé d'écriture/DDL, tables en liste
blanche, `LIMIT 200` si absent, timeout 10 s). Boucle d'outils max 8 étapes. Smoke Playwright sans `.env` :
**non connecté, les 11 routes → redirection `/login`** ; connecté (utilisateur de démo) : les 11 routes s'ouvrent,
titre français, 0 erreur console. `parcours.spec.ts` en `test.skip` sans `CLICKHOUSE_URL`/`ANTHROPIC_API_KEY`.
`MISE-EN-ROUTE.md` : étapes dans l'ordre (ClickHouse Cloud essai gratuit — payer reste la décision de Bruno ; clé
Anthropic avec plafond de dépense ; Langfuse ; Resend avec l'expéditeur de test `onboarding@resend.dev` vers sa
propre adresse, sans domaine ; `pnpm user:add` ; Vercel), une commande par étape, durée estimée, commande de
vérification (`pnpm db:check`, `curl /api/health`, `pnpm eval …`). Les 9 phases du `CLAUDE.md` du worktree sont
cochées avec « prouvé sans clés, reste P2/P3/P4 ».
**Tests d'abord** : `tools.test.ts` (refuse INSERT, ALTER, DROP, multi-instructions, table hors liste blanche,
sous-requête sur `contacts` ; ajoute `LIMIT 200` ; garde un `LIMIT` existant) ; POST `/api/analyste` sans session →
401 ; analyste sans clé → « IA non configurée » sans exception ; coût IA par compte signé (fonction pure).
**Acceptation** (sans `.env`) :
1. `pnpm test` → tous verts ; `pnpm typecheck && pnpm lint && pnpm build` → code 0, les 11 routes dans la sortie.
2. `pnpm exec playwright install chromium` (si absent) puis `pnpm e2e` → smoke vert (11 routes non connecté → login,
   11 routes connecté, 0 erreur console) ; parcours « skipped ».
3. `pnpm eval analyste` → « clé absente », code non nul ; `evals/analyste.json` : 10 cas dont « quel CA est à risque
   cette semaine ? » et « coût IA par compte signé ».
4. README avec « Démarrer en 5 commandes » ; `MISE-EN-ROUTE.md` présent ; `.env.example` contient toutes les
   variables du `CLAUDE.md`, valeurs vides.
5. greps C4 et secrets → vides.
**Risques** : téléchargement du navigateur Playwright refusé (blocage `outil`, le reste reste prouvable) ;
hydratation du thème sombre (`suppressHydrationWarning`).
**Hors jalon** : déploiement prod et preuves avec clés (P2–P4) ; la passe de correction « après P2 » (voir bilan).

## Idées retenues
- Mode dégradé uniforme (client `null`, LLM/email absents → alerte/simulation).
- Faux client ClickHouse (vérifié contre le DDL) + LLM injectable.
- Colonnes système par table + `updateVersion` (ligne complète) : aucune perte de données sur ReplacingMergeTree.
- `lib/queries.ts` + `pnpm db:check` : une commande révèle tous les bugs SQL après P2.
- UUID déterministes + insertion des seuls manquants dans le seed.
- Utilisateurs de démo en dev seulement ; `pnpm user:add` pour la prod.
- Fixture CSV fictive ; tests « avec clé » écrits en `skipIf`.
- Défauts de paramètres recopiés une fois et testés contre `schema.sql`.
- `MISE-EN-ROUTE.md` unique pour les gestes de Bruno.

## Idées écartées
- ClickHouse local (OrbStack/Docker) : OrbStack arrêté, image tierce à valider ; faux client + `db:check` après P2.
- Langfuse prompt management et datasets dès maintenant : impossible sans clés ; repli `prompts.ts`.
- Librairie de glisser-déposer : HTML5 natif suffit.
- Déploiement prod à chaque jalon : exige clés et compte de Bruno ; un seul à la fin (P4).
- 9 jalons calqués sur les phases : 4 demandés.

## Décidé par Claude en autonomie, à revoir avec Bruno (à recopier dans DECISIONS.md au J1)
1. `schema.sql` déplacé vers `clickhouse/schema.sql`.
2. Mot de passe `analyste` injecté depuis `CLICKHOUSE_READONLY_PASSWORD` au migrate.
3. 4 utilisateurs de démo fictifs en dev uniquement, mot de passe `demo`.
4. Envoi email simulé sans `RESEND_API_KEY`.
5. Cron Vercel à 7 h UTC (8 h Paris l'hiver, 9 h l'été).
6. Pas de vérification web de la doc Langfuse : implémentation d'après les types installés.
7. Définition de « ville incohérente » pour l'import.
8. `v_comptes` fixe les seuils A/B en dur (70/40) alors que `score_seuils` est réglable : l'écran (code) et
   l'analyste (vue) peuvent diverger si l'admin change les seuils. Laissé tel quel (le DDL fait foi).
9. Opposition en deux temps (page de confirmation puis POST) pour résister aux scanners de liens.
10. Jours comptés en dates calendaires Europe/Paris, comme `v_rythme`.
11. Si `cas-de-test.md` absent : cas d'éval écrits par Claude d'après le `CLAUDE.md`.

## Prérequis
Tous `apres` : aucun ne retient un jalon.

| Id | Quoi | Jalons | Qui | Quand | Preuve |
|---|---|---|---|---|---|
| P1 | Extraire la section « Cas de test » de la spec (artifact `4HJUdSUZ1Gripyf8eknSap`) vers `docs/usine/ciao-pro/cas-de-test.md`, puis aligner `evals/*.json` dessus | J3, J4 | noyau | apres | le fichier existe avec ≥ 10 cas par agent et `evals/*.json` les reprennent |
| P2 | Instance ClickHouse Cloud (essai gratuit) + `CLICKHOUSE_*` dans `.env.local` ; puis passe de correction par un agent sur les KO | J1, J2 | bruno | apres | `pnpm db:check` → tout OK (migrate ×2, seed ×2, 0 doublon, chaque requête OK) ; `/api/health` → `clickhouse: ok` ; test `v_rythme` vert |
| P3 | `ANTHROPIC_API_KEY` avec plafond (+ confirmer `MODEL_FAST`/`MODEL_SMART`), `LANGFUSE_*`, `RESEND_API_KEY` (expéditeur `onboarding@resend.dev` vers sa propre boîte) | J3, J4 | bruno | apres | `pnpm eval revenue`, `ops`, `analyste` ≥ 9/10 ; email validé reçu ; trace visible dans Langfuse |
| P4 | Projet Vercel lié, variables d'env (`AUTH_SECRET`, `CRON_SECRET`, `TEAM_USERS_JSON` via `pnpm user:add`…), déploiement prod | J4 | bruno | apres | `curl <url>/api/health` → `{"clickhouse":"ok","langfuse":"ok"}` ; `pnpm e2e` contre la prod, parcours vert |
| P5 | (Optionnel, la fixture prouve déjà l'import) fichier réel `data/CiaoEnergy-leads.csv` | J1 | bruno | apres | `pnpm db:import data/CiaoEnergy-leads.csv` → rapport 15/5/10/1/5/2 |

## Ce qui a changé après le challenge
**Adversaire** (tous retenus) :
- Ids `demo-compte-01` incompatibles avec les colonnes UUID → UUIDv5 déterministes + test regex UUID (J1).
- `insertVersion` ajoutait `is_deleted` partout → colonnes système par table, `insertEvent` pour `releves`/`activites`,
  test des clés insérées contre le DDL (vérifié : `parametres` n'a pas `is_deleted`).
- Écriture partielle sur ReplacingMergeTree → `updateVersion` (lecture FINAL + fusion + ligne complète) pour toute modif.
- Routes `/api/actions/*` et `/api/analyste` non protégées → session exigée, tests 401 sans écriture ni envoi (J3, J4).
- Regex anti-prix trop large → garde par agent ; « jours de stock » permis chez ops, cartons en dur refusés.
- Commande sans `livree_at` → jamais de relance → champ « livrée le » + action « marquer livrée » + test (J2).
- Égalité `v_rythme` : comptes en alerte exclus ; jours en dates calendaires Europe/Paris + test aux bornes (J2).
- Budget run indécidable avant l'appel → estimation max (entrée + `maxOutputTokens`) × tarif.
- `Bearer undefined` accepté → 401 si `CRON_SECRET` vide, comparaison en temps constant, test.
- `;` dans un commentaire du schéma (vérifié l. 300) → `splitSql` retire les `--` d'abord, test du nombre d'instructions.
- Rôles : logique extraite `saveParams(session, input, client)` ; smoke Playwright non connecté sur les 11 routes.
- Scanners de liens → opposition en GET (confirmation) puis POST (écriture), test « GET n'écrit rien ».
- Next 16 → `proxy.ts` si Next ≥ 16, lint = `eslint .`, versions notées.
- Seuils en dur dans `v_comptes` → noté en décision n° 8 ; test des défauts tolère le doublon `canettes_par_carton`.

**« Bruno »** :
- Retenu : `lib/queries.ts` + `pnpm db:check` dès J1, enrichi à chaque jalon ; passe de correction « après P2 » par
  un agent, annoncée au bilan.
- Retenu : `MISE-EN-ROUTE.md` unique (J4), `pnpm user:add` (J1), Resend `onboarding@resend.dev`, P5 optionnel.
- Retenu : repli si P1 échoue (cas écrits par Claude, noté) → P1 passe de `avant` à `apres`, J3/J4 ne l'attendent plus.
- Retenu en partie : coûts expliqués dans `MISE-EN-ROUTE.md` (essai gratuit, plafond Anthropic). **Écarté** : baisser
  les budgets à 0,05 / 1 $ — `schema.sql` (qui fait foi) les fixe déjà bas (0,10 $ par run, 2 $ par jour) ; les
  changer se fait dans /parametres, pas en dur.
- Retenu : phases cochées dans le `CLAUDE.md` du worktree avec « prouvé sans clés, reste P2/P3/P4 » (J4).
