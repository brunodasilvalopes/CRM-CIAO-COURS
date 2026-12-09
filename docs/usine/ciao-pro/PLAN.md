# Plan — Ciao Pro (4 jalons)

Principe : le plus simple qui marche. Tout se construit et se prouve **sans clé** ; les gestes avec clés et la mise
en prod sont des prérequis Bruno `apres`. Les 9 phases du `CLAUDE.md` sont regroupées :
J1 = phases 0+1 · J2 = phases 2+3 · J3 = phases 4+5+7 (revenue, ops, traçage, budgets) · J4 = phases 6+8 (analyste,
dashboard, /agents, finition, démo).

## Choix transverses (s'appliquent à tous les jalons)
- **Un seul point d'accès aux données** : `lib/clickhouse.ts` expose `getClient()` (retourne `null` si
  `CLICKHOUSE_URL` absent), `insertVersion(table, rows)` (ajoute `version = Date.now()`, `is_deleted = 0`),
  `softDelete(table, row)` (nouvelle version `is_deleted = 1`), `selectFinal(sql, params)` (refuse une requête sur
  table versionnée sans `FINAL`). Les pages et routes testent `null` et affichent un état « Base non configurée »
  (jamais de 500). Les tests utilisent un **faux client** (objet qui enregistre les requêtes), pas de ClickHouse réel.
- **LLM injectable** : `lib/agents/llm.ts` expose `generateStructured({model, system, prompt, schema})` ; en test on
  passe une fonction simulée qui compte ses appels. Sans `ANTHROPIC_API_KEY` : pas d'appel, action `alerte`
  « IA non configurée ».
- **Email** : `lib/email.ts` ; sans `RESEND_API_KEY` → mode « simulation » (rien n'est envoyé, l'action reste
  `validee` avec la mention « envoi simulé »). Le lien d'opposition est ajouté par le code dans `buildEmail()`.
- **Auth** : Auth.js credentials, utilisateurs de `TEAM_USERS_JSON`. Si absent **et** `NODE_ENV !== 'production'`,
  4 utilisateurs de démo fictifs (un par rôle, mot de passe `demo`, documenté dans le README). En production sans
  `TEAM_USERS_JSON` : login refusé avec message clair. `AUTH_SECRET` absent en dev : secret de dev fixe, jamais en prod.
- **Paramètres** : `lib/params.ts` lit `parametres FINAL` (cache 60 s) ; sans base, valeurs du seed de
  `schema.sql` recopiées dans `lib/params-defaults.ts` (seule copie, testée contre le fichier SQL par un test qui
  parse les lignes `INSERT`), affichées avec leur badge « hypothèse ».
- **shadcn/ui** pour tous les composants génériques (button, card, table, dialog, badge, input, select, tabs,
  sonner) ; seuls composants métier écrits : `ActionCard`, `ScoreBadge`, `StatusBadge`, `StockGauge`, `NavRole`.
- **Rôles** : `lib/roles.ts` (`can(role, action)`, `requireRole(session, roles)` qui renvoie 403) ; `middleware.ts`
  redirige tout `(app)` non connecté vers `/login`.

## J1 — Socle + données
**But** : une app Next.js qui compile sans clé, un login, une nav par rôle, `/api/health` honnête, et les scripts de
données (migrate, seed, import) prouvés sur doublure.
**Fichiers** : `package.json` (scripts `dev build start lint typecheck test test:coverage e2e eval db:migrate db:seed
db:import`), `tsconfig.json` (strict), `next.config.ts`, `vitest.config.ts`, `.env.example`, `middleware.ts`,
`app/layout.tsx`, `app/(auth)/login/page.tsx`, `app/(app)/layout.tsx` (nav par rôle + redirection d'accueil par
rôle), `app/api/health/route.ts`, `app/api/auth/[...nextauth]/route.ts`, `lib/clickhouse.ts`, `lib/auth.ts`,
`lib/roles.ts`, `lib/params.ts`, `lib/params-defaults.ts`, `lib/rules/quality.ts`, `clickhouse/schema.sql` (déplacé
depuis la racine par `git mv`, mot de passe `CHANGER_MOI` remplacé à l'exécution par
`CLICKHOUSE_READONLY_PASSWORD`), `clickhouse/migrate.ts`, `scripts/seed-demo.ts`, `scripts/import-leads.ts`,
`tests/fixtures/leads-fictif.csv`, `tests/*.test.ts`, `docs/usine/ciao-pro/DECISIONS.md`.
**Approche** :
- `create-next-app` (TS, Tailwind, App Router, ESLint, pnpm) puis `shadcn init` ; `@clickhouse/client`, `next-auth`
  v5, `bcryptjs`, `zod`, `vitest`, `@vitest/coverage-v8`, `tsx`.
- `/api/health` : `{clickhouse, langfuse}` avec `ok` | `absent` (variable manquante) | `erreur` (ping échoue),
  HTTP 200 sauf si un service configuré est en erreur (503).
- `migrate.ts` : découpe `schema.sql` par `;`, exécute chaque instruction (toutes `IF NOT EXISTS` / `OR REPLACE`).
  Le seed `parametres` (version 1) est idempotent grâce à ReplacingMergeTree + FINAL. Sans `CLICKHOUSE_URL` : message
  clair, code 1.
- `seed-demo.ts` : 30 comptes fictifs, ids **déterministes** (`demo-compte-01`…), dates relatives à « aujourd'hui »,
  cas variés (à risque, rupture, sans relevé, opposé, perdu, 2 relevés incohérents). `releves` et `activites` sont
  MergeTree (pas de dédoublonnage) : le script lit les ids déjà présents et n'insère que les manquants. Logique de
  génération pure dans `buildDemoData(today)`, testée sans base.
- `import-leads.ts <csv>` : parse (sans dépendance lourde : `csv-parse` accepté), applique `quality.ts`, écrit
  `data/import-report.md` (gardés, invalides, jetables rejetés, doublons fusionnés, sources vides, villes
  incohérentes), ignore la colonne goûts. `--dry-run` n'écrit pas en base. Prouvé sur une **fixture fictive** qui
  reproduit les volumes annoncés (15 pros, 5 invalides, 10 jetables, 1 doublon, 5 sources vides, 2 villes
  incohérentes) ; « ville incohérente » = code postal ne correspondant pas à la ville, ou ville vide/numérique —
  définition à noter dans DECISIONS.
**Tests d'abord** : `quality.test.ts` (format email, jetables, dédoublonnage email puis nom+ville normalisés,
champs obligatoires), `clickhouse.test.ts` (insertVersion met `version` ≈ `Date.now()` et `is_deleted=0`,
selectFinal refuse sans FINAL, softDelete), `import.test.ts` (rapport sur la fixture : chiffres exacts ci-dessus),
`seed.test.ts` (`buildDemoData` : 30 comptes, ids stables entre deux appels, chaque cas présent, aucun email hors
domaine `example.com`), `params.test.ts` (défauts = INSERT du schéma).
**Acceptation** (dans le worktree, sans `.env`) :
1. `pnpm install && pnpm typecheck && pnpm lint && pnpm build` → code 0.
2. `pnpm test` → tous verts.
3. `pnpm dev` puis `curl -s -w '%{http_code}' localhost:3000/api/health` → `{"clickhouse":"absent","langfuse":"absent"}200` ;
   `curl -s localhost:3000/login` contient « Connexion » ; `curl -s -o /dev/null -w '%{http_code}' localhost:3000/comptes`
   → 307 vers `/login`.
4. `pnpm db:import tests/fixtures/leads-fictif.csv --dry-run` → rapport avec 15 / 5 / 10 / 1 / 5 / 2.
5. `pnpm db:migrate` sans base → message « CLICKHOUSE_URL manquant », code 1 (pas de trace de pile).
6. `grep -rniE "ALTER TABLE .* (UPDATE|DELETE)|DELETE FROM|^\s*UPDATE " app lib scripts clickhouse/migrate.ts` → vide.
**Risques** : versions Next/Auth.js v5 (API en évolution : s'en tenir aux types installés) ; découpage du SQL par
`;` (commentaires contenant `;`) ; idempotence réelle non prouvable sans ClickHouse (→ P2).
**Hors jalon** : écrans métier, règles de score/stock, agents, déploiement.

## J2 — Règles métier + CRM cœur
**But** : toutes les règles calculées en code et testées (≥ 90 %), et les écrans CRM de base avec rôles côté serveur.
**Fichiers** : `lib/rules/exclusions.ts`, `score.ts`, `stock.ts`, `relance.ts` (quantité suggérée, appel_suivi,
alerte relevés incohérents), `statuts.ts` (statuts automatiques), leurs tests ; `lib/data/comptes.ts` (requêtes
lecture/écriture via `lib/clickhouse.ts`) ; `app/(app)/comptes/page.tsx`, `comptes/[id]/page.tsx`,
`pipeline/page.tsx`, `releve/page.tsx`, `relances/page.tsx`, `leads/page.tsx`, `parametres/page.tsx`, chacun avec
`loading.tsx` et `error.tsx` (un `loading`/`error` partagé par segment est accepté) ; `app/(app)/actions.ts` (server
actions : créer compte, commande, relevé, activité, changer statut, perdu avec raison, sauvegarder paramètres,
attribuer lead) ; composants `ScoreBadge`, `StatusBadge`, `StockGauge`.
**Approche** : règles = fonctions pures recevant les paramètres en argument (jamais lus en dur). Formules exactes
du `CLAUDE.md`. Le pipeline Kanban : colonnes + bouton « déplacer » (glisser-déposer natif HTML5, pas de librairie) ;
`perdu` ouvre un `Dialog` avec raison obligatoire. Chaque server action commence par `requireRole`. Sans base : écran
d'état « Base non configurée — lancez `pnpm db:migrate` » et formulaires désactivés.
**Tests d'abord** : classes A ≥ 70 / B 40–69 / C < 40 (bornes 69, 70, 39, 40), champ inconnu = 0 point, compte exclu
→ pas de score (mineurs, exclusivité, pas_de_point_de_vente), canettes/jour avec `max(jours,1)`, date de relance,
quantité `ceil` jamais sous le minimum, sans relevé = dernière commande, 2 relevés même jour incohérents → `alerte`,
14 j sans relevé → `appel_suivi` puis tous les 14 j, statuts 1re/2e commande/à risque ; `roles.test.ts` : la server
action « sauvegarder paramètres » appelée avec une session `ops` → 403 et aucune écriture sur le faux client ;
`commercial` → écriture d'une nouvelle version. Test d'égalité code ↔ `v_rythme` : écrit, **ignoré sans
`CLICKHOUSE_URL`** (`it.skipIf`), joué après P2.
**Acceptation** (sans `.env`) :
1. `pnpm test:coverage` → tous verts, couverture lignes ≥ 90 % sur `lib/rules/` (seuil configuré dans
   `vitest.config.ts`, la commande échoue en dessous).
2. `pnpm typecheck && pnpm lint && pnpm build` → code 0 ; la sortie du build liste `/comptes`, `/comptes/[id]`,
   `/pipeline`, `/releve`, `/relances`, `/leads`, `/parametres`.
3. `find app/\(app\) -name loading.tsx` et `-name error.tsx` couvrent ces 7 routes (ou leur segment parent).
4. grep C4 du J1 → toujours vide.
**Risques** : interprétation de « jours depuis relevé précédent ou dernière livraison » (aligner sur la vue
`v_rythme`, lire son SQL et le citer en commentaire) ; Kanban trop riche (rester minimal).
**Hors jalon** : agents, /aujourdhui, /dashboard, /analyste, /agents.

## J3 — Agents revenue et ops, validation humaine, traçage, budgets
**But** : le cœur agentique avec tous les garde-fous en code, jouable sans clé (LLM simulé), prêt pour les clés.
**Fichiers** : `lib/agents/llm.ts`, `prompts.ts` (prompts du `CLAUDE.md` mot pour mot), `guards.ts` (opposition,
budgets run/jour lus dans `parametres` et `agent_actions`), `revenue.ts`, `ops.ts`, `actions.ts` (création
`proposee`, valider → `validee` → `envoyee`, rejeter), `lib/email.ts`, `lib/langfuse.ts`, `instrumentation.ts`
(enregistre `@langfuse/otel` seulement si les clés sont là), `app/api/leads/route.ts`,
`app/api/actions/[id]/valider/route.ts`, `rejeter/route.ts`, `app/api/opposition/[token]/route.ts` (jeton HMAC
signé avec `AUTH_SECRET`, insère une nouvelle version du contact `opposition = true`), `app/api/cron/ops/route.ts`
(Bearer `CRON_SECRET`), `app/(app)/aujourdhui/page.tsx` + `loading`/`error`, `components/ActionCard.tsx` (V/E/R au
clavier, affiche le « pourquoi »), `evals/revenue.json`, `evals/ops.json`, `evals/run.ts`, tests.
**Approche** : séquence exacte du `CLAUDE.md` (code → LLM → code). Le LLM ne voit jamais de prix ; `{{OFFRE_PRO}}`,
`{{LIEN_APPEL}}`, `{{QUANTITE}}` remplacés par le code depuis `parametres` ; tout prix/remise/délai écrit par le LLM
→ brouillon refusé (détecté par regex `€|\d+\s?%|jours?`) et action `alerte`. Coût : tokens du résultat × tarif
lu dans `lib/agents/pricing.ts` (table par modèle, marquée hypothèse). `trace_id` = id de span OTel quand Langfuse
est actif, sinon `null`. `evals/run.ts <agent>` : sans `ANTHROPIC_API_KEY` → « Clé ANTHROPIC_API_KEY absente :
évaluation impossible » et code 2 ; avec clé → score x/10 et code 0 si ≥ 9. Les cas viennent de la section
« Cas de test » de la spec (P1).
**Tests d'abord** (LLM simulé, faux client) : tous contacts opposés → 0 appel LLM ; budget run ou jour dépassé →
0 appel + action `alerte` ; jetable → `spam` sans appel LLM ; compte exclu → pas de brouillon commercial ; action
créée en `proposee` ; email envoyé seulement après `valider` (rejeter → jamais) ; chaque corps d'email contient le
lien d'opposition ; brouillon contenant un prix → `alerte` ; jeton d'opposition falsifié → 400 ; cron sans le bon
`CRON_SECRET` → 401 ; ops : motif `stock` vs `suivi_sans_releve`, quantité issue du code inchangée, opposés et
`perdu` exclus ; sans clé Anthropic → aucune exception, aucune action `envoyee`.
**Acceptation** (sans `.env`) :
1. `pnpm test` → tous verts (incluant les tests ci-dessus).
2. `pnpm typecheck && pnpm lint && pnpm build` → code 0 ; build liste `/aujourdhui` et les 6 routes API.
3. `pnpm eval revenue` → message « clé absente », code non nul ; `evals/revenue.json` et `evals/ops.json` ont
   10 cas chacun (`jq length`).
4. `pnpm dev` puis `curl -s -X POST localhost:3000/api/leads -H 'content-type: application/json' -d @tests/fixtures/lead-crossfit.json`
   → HTTP 200 ou 503 avec JSON explicite (« base non configurée »), jamais 500.
5. `git grep -nE "sk-ant-|re_[A-Za-z0-9]{10,}|pk-lf-|sk-lf-"` → vide.
**Risques** : API `@langfuse/otel` et télémétrie AI SDK non vérifiables sur le web (lire les `.d.ts` installés,
noter la version) ; identifiants de modèles à confirmer (P3) ; regex anti-prix trop large (faux positifs à surveiller
aux évals).
**Hors jalon** : analyste, dashboard, /agents, Playwright.

## J4 — Analyste, tableau de bord, /agents, finition et démo
**But** : les 3 derniers écrans, la finition UX, le README, Playwright, et un dépôt prêt à déployer.
**Fichiers** : `lib/agents/analyste.ts`, `lib/agents/tools.ts` (`describe_schema`, `run_readonly_sql` via
`chReadonly`), `app/api/analyste/route.ts`, `app/(app)/analyste/page.tsx`, `dashboard/page.tsx` (Recharts : KPI
`v_kpi_semaine`, objectifs 2027 T1 40 · T2 90 · T3 160 · T4 250, 2e commande 40→60 %, fuites de revenu, coût IA par
compte signé), `agents/page.tsx` (runs, coût, latence, lien trace), leurs `loading`/`error`, `evals/analyste.json`,
mode sombre (`next-themes`), `README.md`, `vercel.json` (cron `0 7 * * *` = 8 h Paris en hiver, noté),
`playwright.config.ts`, `e2e/smoke.spec.ts`, `e2e/parcours.spec.ts`.
**Approche** : garde SQL en code : une seule instruction, commence par `SELECT`/`WITH`, aucun mot-clé
d'écriture/DDL, toutes les tables référencées dans la liste blanche, `LIMIT 200` ajouté si absent, timeout 10 s.
Boucle d'outils AI SDK max 8 étapes. Smoke Playwright avec le serveur lancé sans `.env` et un utilisateur de démo :
ouvre les 11 routes, aucune erreur console, chaque page affiche son titre français. `parcours.spec.ts` (démo
complète) `test.skip` si `CLICKHOUSE_URL` ou `ANTHROPIC_API_KEY` absents (joué par P4).
**Tests d'abord** : `tools.test.ts` (refuse INSERT, ALTER, DROP, `;` multiple, table hors liste blanche, sous-requête
sur `contacts` ; ajoute `LIMIT 200` ; garde un `LIMIT` existant) ; analyste sans clé → réponse « IA non configurée »
sans exception ; calcul du coût IA par compte signé (fonction pure).
**Acceptation** (sans `.env`) :
1. `pnpm test` → tous verts ; `pnpm typecheck && pnpm lint && pnpm build` → code 0, les 11 routes du tableau dans la
   sortie du build.
2. `pnpm exec playwright install chromium` (si absent) puis `pnpm e2e` → smoke vert sur les 11 routes, 0 erreur
   console ; parcours marqué « skipped ».
3. `pnpm eval analyste` → message « clé absente », code non nul ; `evals/analyste.json` a 10 cas dont « quel CA est à
   risque cette semaine ? » et « coût IA par compte signé ».
4. README : section « Démarrer en 5 commandes » (`pnpm install`, `cp .env.example .env.local`, `pnpm db:migrate`,
   `pnpm db:seed`, `pnpm dev`) ; `.env.example` contient toutes les variables du `CLAUDE.md`, valeurs vides.
5. grep C4 et grep secrets C10 → vides.
**Risques** : téléchargement du navigateur Playwright (si refusé par l'environnement → blocage `outil`, le reste du
jalon reste prouvable) ; erreurs console d'hydratation (thème sombre : `suppressHydrationWarning`).
**Hors jalon** : déploiement prod et preuves avec clés (P2–P4).

## Idées retenues
- Mode dégradé uniforme (`getClient()` → `null`, LLM/email absents → alerte/simulation) : C1, C3 prouvables sans Bruno.
- Faux client ClickHouse + LLM injectable : C4, C5, C6 prouvés en Vitest sans réseau.
- Utilisateurs de démo en dev seulement : login et Playwright sans `TEAM_USERS_JSON`.
- Ids déterministes + insertion des seuls manquants dans le seed : idempotence aussi pour les tables MergeTree.
- Fixture CSV fictive : import prouvé sans le vrai fichier ni donnée personnelle.
- Tests « avec clé » écrits mais `skipIf` : rejoués tels quels par Bruno.

## Idées écartées
- ClickHouse local (OrbStack/Docker) : OrbStack arrêté, image à télécharger (code tiers à valider) ; le faux client
  suffit pour la logique, la preuve réelle passe par P2.
- Langfuse prompt management et datasets dès maintenant : impossible sans clés ; repli `prompts.ts` (prévu par le
  `CLAUDE.md`), poussée des datasets laissée en option dans `evals/run.ts` quand les clés existent.
- Librairie de glisser-déposer pour le Kanban : HTML5 natif suffit.
- Déployer en prod à chaque jalon (règle « ship-first ») : impossible sans les clés et le compte de Bruno ; un seul
  déploiement à la fin (P4).
- 9 jalons calqués sur les phases : trop de tours ; regroupés en 4.

## Décidé par Claude en autonomie, à revoir avec Bruno (à recopier dans DECISIONS.md au J1)
1. `schema.sql` déplacé vers `clickhouse/schema.sql` (conforme au `CLAUDE.md`).
2. Mot de passe de l'utilisateur `analyste` injecté depuis `CLICKHOUSE_READONLY_PASSWORD` au migrate.
3. 4 utilisateurs de démo fictifs en dev uniquement, mot de passe `demo`.
4. Envoi email simulé sans `RESEND_API_KEY`.
5. Cron Vercel à 7 h UTC (8 h Paris l'hiver, 9 h l'été).
6. Pas de vérification web de la doc Langfuse : implémentation d'après les types du paquet installé.
7. Définition de « ville incohérente » pour l'import.

## Prérequis
| Id | Quoi | Jalons | Qui | Quand | Preuve |
|---|---|---|---|---|---|
| P1 | Extraire la section « Cas de test » de la spec (artifact `4HJUdSUZ1Gripyf8eknSap`) vers `docs/usine/ciao-pro/cas-de-test.md` | J3, J4 | noyau | avant | le fichier existe avec ≥ 10 cas par agent |
| P2 | Instance ClickHouse Cloud + `CLICKHOUSE_*` dans `.env.local` | J1, J2 | bruno | apres | `pnpm db:migrate && pnpm db:migrate && pnpm db:seed && pnpm db:seed` sans erreur ; `/api/health` → `clickhouse: ok` ; test `v_rythme` non ignoré et vert |
| P3 | Clés `ANTHROPIC_API_KEY` (+ confirmer `MODEL_FAST`/`MODEL_SMART`), `LANGFUSE_*`, `RESEND_API_KEY` + `EMAIL_FROM` vérifié, boîte mail de test | J3, J4 | bruno | apres | `pnpm eval revenue`, `ops`, `analyste` ≥ 9/10 ; un email validé reçu ; trace visible dans Langfuse |
| P4 | Projet Vercel lié, variables d'env (dont `AUTH_SECRET`, `CRON_SECRET`, `TEAM_USERS_JSON` réel), déploiement prod | J4 | bruno | apres | `curl <url>/api/health` → `{"clickhouse":"ok","langfuse":"ok"}` ; `pnpm e2e` contre la prod avec parcours vert |
| P5 | Fichier réel `data/CiaoEnergy-leads.csv` | J1 | bruno | apres | `pnpm db:import data/CiaoEnergy-leads.csv` → rapport 15/5/10/1/5/2 |
