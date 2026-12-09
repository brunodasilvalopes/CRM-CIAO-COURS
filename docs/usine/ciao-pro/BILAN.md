# Bilan — Ciao Pro (usine/ciao-pro)

Juge final, le 9/12/2026, au commit ac0e70d, dans le worktree, sans `.env` (16 Go libres).

## Fait
- J1 « Socle + données » : prouvé.
- J2 « Règles métier + CRM cœur » : prouvé.
- J3 « Agents revenue et ops, validation humaine, traçage, budgets » : prouvé avec un LLM simulé.
- J4 « Analyste, tableau de bord, /agents, finition et démo » : **pas prouvé**, après 2 tours. Il reste un défaut haut dans la garde SQL de l'analyste (voir plus bas).

Ce que j'ai rejoué moi-même :
- `pnpm install --frozen-lockfile`, `typecheck`, `lint` et `build` : code 0 chacun.
- Le build liste les 11 écrans et les 8 routes /api.
- `pnpm test:coverage` : 504 tests verts et 1 sauté (le test v_rythme, qui exige une base), sur 31 fichiers.
- Couverture de lib/rules : 98,36 % des lignes et 94,1 % des branches.
- `pnpm e2e` : 15 verts et 1 sauté (le parcours en prod), en 11,4 s, avec le Chrome du Mac.
- `pnpm eval revenue|ops|analyste` sans clé : « Clé ANTHROPIC_API_KEY absente : évaluation impossible », code 2.
- Chaque fichier evals/*.json contient 10 cas.
- Serveur de dev sans .env :
  - `/api/health` renvoie `{"clickhouse":"absent","langfuse":"absent"}` en 200.
  - `/login` affiche « Connexion ».
  - Les 10 routes (app) répondent 307 vers /login.
  - Un ops connecté voit « Accès refusé » sur /parametres.
  - POST /api/leads répond 503 avec un JSON explicite.
  - /api/cron/ops sans secret répond 401.
  - POST /api/analyste répond 503 « Base non configurée ».
  - Le journal ne contient aucune erreur.
- La recherche d'UPDATE/DELETE dans app, lib et scripts ne trouve rien.
- La recherche de motifs de clés ne trouve que `DEMO_PASSWORD_HASH`, le bcrypt de « demo » pour les comptes de démo, qui sont refusés en production.
- `.env.example` est complet. Les seules valeurs remplies ne sont pas secrètes : utilisateur readonly, base, modèles.

## Critères

| Critère | Statut | Preuve |
|---|---|---|
| C1 install/compile sans clé | validé | install, typecheck, lint et build : code 0 |
| C2 règles ≥ 90 % | validé | 504 tests verts ; lib/rules à 98,36 % des lignes |
| C3 mode dégradé | validé | health 200 « absent », login affiché, agents à 503 ou 401 sans plantage, aucun envoi (tests au LLM simulé) |
| C4 ClickHouse sans UPDATE/DELETE | partiel | grep vide et tests insertVersion/selectFinal verts. Migrate idempotent non vérifié : il n'y a pas de base (P2) |
| C5 garde-fous agents | partiel | opposés, budget, proposee, envoi après validation et lien d'opposition testés. Mais **run_readonly_sql se contourne** (défaut haut du J4) |
| C6 rôles côté serveur | validé | saveParams(ops) renvoie 403 sans aucune écriture (test) ; 307 vers /login hors session sur les 10 routes ; page interdite = 200 « Accès refusé » (basse) |
| C7 11 écrans FR, états | validé | 11 routes au build, loading.tsx et error.tsx, smoke e2e 15/15 |
| C8 évals | validé | 3 × 10 cas, code 2 sans clé. Ce sont des cas de repli écrits par Claude (P1) |
| C9 démo reproductible | partiel | README « 5 commandes » et MISE-EN-ROUTE.md présents. Parcours en prod non fait (P2 à P4) |
| C10 aucun secret | validé | git grep vide (hors hash de démo « demo ») ; .env.example sans secret |

## Ce qui reste (noyau, agent de correction)
**Haute, à corriger avant de dire le J4 prouvé :**
- Garde SQL de l'analyste (lib/agents/tools.ts, passe FROM_END) : `JOIN t ON a = b AS select, contacts` est accepté. La liste blanche et FINAL sont donc contournés. Les GRANT de l'utilisateur `analyste` limitent l'exposition. Piste : faire vérifier la requête par ClickHouse lui-même (`EXPLAIN AST` ou les tables lues), plutôt que d'ajouter un motif de plus.

**Moyenne :**
- J4 : `IN (comptes)`, `in(x, comptes)`, `notIn`, `globalIn` et `nullIn` ne sont pas contrôlés.
- J4 : la colonne `agent_actions.payload` (emails des contacts) est lisible par l'analyste, donc par tout rôle connecté.
- J4 : l'analyste n'a pas de délai global, alors que maxDuration vaut 60 s. Un dépassement fait perdre le coût et la trace.
- J3 : la garde anti-prix ne voit pas les gratuités (« livraison offerte », « premier carton offert »).
- J3 : l'envoi simulé sans Resend écrit quand même l'activité, premiere_reponse_at et offre_envoyee. Les KPI seront faussés tant que P3 n'est pas fait.
- J3 : le dédoublonnage nom+ville des leads n'utilise pas le nom et la ville extraits par le LLM, d'où des comptes en double.
- J3 : le budget du jour n'est pas atomique : des requêtes simultanées peuvent le dépasser.
- J3 : la garde « délai chiffré » laisse passer des formes courantes. Le testeur l'a dite corrigée pour « 48h » ; reste « sous huitaine », « J+2 », etc.
- J3 : une alerte quelconque, créée après la livraison, masque une nouvelle alerte « relevés incohérents ».
- J2 : deux relevés saisis pour le même jour passé ont le même releve_at. L'ordre n'est alors pas garanti, ce qui peut créer une fausse alerte.
- J2 : `greatest(..., NULL)` dans v_rythme dépend de la version de ClickHouse. Le test d'égalité code ↔ vue risque d'échouer avec P2.
- J1 : la santé Langfuse ne vérifie pas les clés : l'adresse /api/public/health est publique.
- J1 : l'import ne dédoublonne contre la base que par email, pas par nom+ville.

**Basse :**
- Une page interdite répond 200 « Accès refusé » et non 403.
- `user:add` demande le mot de passe avant de vérifier le rôle.
- La redirection vers /login perd la chaîne de requête.
- La durée de verifyCredentials permet de deviner les emails existants.
- Le seed attribue des comptes à « commercial2@example.com », qui n'existe pas.
- « Pas d'exclusivité » rapporte 10 points même quand l'information est inconnue.
- Des ventes nulles après livraison ne déclenchent aucun suivi.
- Des délais et quantités écrits sans chiffre échappent aux gardes.
- Opposition non vérifiée si le compte de l'expéditeur est supprimé : la validation renvoie quand même 409.
- Faux message « rien n'a été envoyé » si l'écriture échoue après un envoi Resend.
- Le cron est séquentiel sous 60 s.
- Un alias `limit` empêche l'ajout de LIMIT 200 (le résultat est quand même coupé à 200 lignes).
- spentToday n'est lu qu'une fois par run de l'analyste.
- Le préfixe `ciao_pro.` est figé.
- Les cases des phases 0 à 8 sont cochées dans CLAUDE.md alors que leurs critères en prod ne sont pas remplis.
- Le cron est réglé sur `0 7 * * *` UTC, soit 8 h à Paris en hiver mais 9 h en été.

**Prérequis noyau P1 :** extraire la section « Cas de test » de l'artifact 4HJUdSUZ1Gripyf8eknSap vers `docs/usine/ciao-pro/cas-de-test.md`, puis aligner evals/*.json dessus.

## Ce qui attend Bruno (dans l'ordre)
1. **P2, ClickHouse.** Créer une instance ClickHouse Cloud (essai gratuit). Remplir `CLICKHOUSE_*` dans `.env.local`, y compris `CLICKHOUSE_READONLY_PASSWORD`. Lancer ensuite `pnpm db:check` (migrate et seed deux fois). Cela débloque : la preuve de C4, le test v_rythme, les requêtes à jointure jamais exécutées, et le critère navigateur de la phase 2. Un agent de correction passera ensuite sur les requêtes en échec.
2. **P3, IA, traces et email.** Fournir `ANTHROPIC_API_KEY` avec un plafond de dépense. Confirmer `MODEL_FAST` et `MODEL_SMART` : les tarifs de lib/agents/pricing.ts sont des hypothèses. Fournir `LANGFUSE_*`, et `RESEND_API_KEY` avec `EMAIL_FROM=onboarding@resend.dev` vers sa propre boîte. Cela débloque : `pnpm eval revenue|ops|analyste` à 9/10 ou plus, un email réellement reçu et une trace visible dans Langfuse.
3. **P4, Vercel.** Lier le projet Vercel et poser `AUTH_SECRET`, `CRON_SECRET` et `TEAM_USERS_JSON` (généré par `pnpm user:add`), avec les autres variables. Déployer en prod. Cela débloque : `curl <prod>/api/health` qui renvoie ok/ok, `pnpm e2e` contre la prod avec le parcours de démo, et C9.
4. **P5, optionnel.** Déposer `data/CiaoEnergy-leads.csv`, puis lancer `pnpm db:import data/CiaoEnergy-leads.csv`. Le rapport attendu est 15/5/10/1/5/2.
5. **Décisions à revoir.** Trois décisions prises par Claude, notées dans DECISIONS : la n° 56 (les champs proposés sont reportés à la main), la n° 57 (faux positifs acceptés de la garde) et la n° 38 (200 « Accès refusé » plutôt que 403).
