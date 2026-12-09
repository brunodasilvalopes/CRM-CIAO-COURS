# Cadrage — Ciao Pro (CRM agentique Ciao Energy)

## Enjeu
Projet de groupe noté (cours CRM for Revenue, Eugenia) avec démo de soutenance de 5 min. Bruno délègue la
construction complète en autonomie, au plus simple, sans brûler de tokens. Il ne garde que les gestes qui exigent
ses comptes : clés ClickHouse, Langfuse, Anthropic, Resend, déploiement prod Vercel.

## But
App Next.js (App Router, TS strict) dans le worktree `usine/ciao-pro` couvrant les phases 0 à 8 du `CLAUDE.md`,
regroupées en 4 jalons. Tout compile et se teste **sans clé** (mode dégradé explicite) ; les gestes avec clés et la
mise en prod sont des prérequis Bruno.

## Critères de réussite
| Id | Critère | Preuve |
|---|---|---|
| C1 | S'installe et compile sans clé | sans `.env` : `pnpm install && pnpm typecheck && pnpm lint && pnpm build` code 0 |
| C2 | Règles métier testées, couverture ≥ 90 % | `pnpm test:coverage` vert, lignes ≥ 90 % sur `lib/rules/` ; cas A/B/C, champ inconnu = 0, exclu sans score, quantité ≥ minimum, 2 relevés même jour incohérents → alerte, 14 j sans relevé → appel_suivi, jetables refusés, dédoublonnage email puis nom+ville |
| C3 | Mode dégradé honnête | sans `.env`, `/api/health` → JSON `{"clickhouse":"absent","langfuse":"absent"}` HTTP non 500 ; `/login` s'affiche ; agent sans `ANTHROPIC_API_KEY` ne plante pas, n'envoie rien |
| C4 | ClickHouse sans UPDATE/DELETE, lecture FINAL | grep vide sur `app lib scripts` ; tests `insertVersion()`/`selectFinal()` ; migrate idempotent (2 passes) quand ClickHouse fourni |
| C5 | Garde-fous agents en code avant le LLM | Vitest avec LLM simulé : tous contacts opposés → 0 appel ; budget dépassé → 0 appel + `alerte` ; action `proposee` seulement, envoi après valider ; lien d'opposition dans chaque email ; `run_readonly_sql` refuse écriture/tables hors liste, ajoute `LIMIT 200` |
| C6 | Rôles côté serveur | `ops` qui sauvegarde les paramètres → 403 ; non connecté redirigé vers `/login` |
| C7 | 11 écrans, français, états vide/chargement/erreur | routes dans `pnpm build`, `loading.tsx` + `error.tsx`, smoke Playwright connecté sans erreur console |
| C8 | Évals jouables | 10 cas par agent ; `pnpm eval revenue` sans clé → message clair, code non nul ; avec clé → ≥ 9/10 |
| C9 | Démo reproductible | README 5 commandes ; avec clés : parcours e2e en prod, `/api/health` prod `ok/ok` |
| C10 | Aucun secret | `.env.example` complet, valeurs vides ; `git grep` des motifs de clés vide |

## État des lieux (9/12/2026)
- Un commit (`79e9dff`), fichiers : `.gitignore`, `CLAUDE.md`, `schema.sql` (à la racine, pas dans `clickhouse/`).
- `schema.sql` : 8 tables (ReplacingMergeTree pour comptes, contacts, leads_entrants, commandes, agent_actions,
  parametres ; MergeTree pour releves et activites), 4 vues, seed `parametres` (version 1), utilisateur `analyste`
  avec mot de passe littéral `CHANGER_MOI` (à remplacer par la variable d'env au migrate).
- Machine : node 24.22, pnpm 10.33, vercel CLI connecté (bda-8813), 19 Go libres. OrbStack/Docker installé mais
  arrêté, pas de binaire `clickhouse`. Cache Playwright : webkit seulement.
- Absents : toutes les clés, `data/CiaoEnergy-leads.csv`. Spec métier (artifact `4HJUdSUZ1Gripyf8eknSap`, section
  « Cas de test ») non lue.

## Contraintes
Celles du `CLAUDE.md` du dépôt (le code calcule / le LLM rédige, oui humain, opposition RGPD avant LLM, jamais
UPDATE/DELETE, paramètres jamais en dur, UI en français, aucune vraie personne, chaque appel LLM tracé), stack
imposée, 4 jalons max, écriture seulement dans le worktree, commits `git commit -F`, pas de web, pas de
`node -e`/heredoc, aucun envoi réel ni publication sans Bruno, aucun secret écrit, `data/` hors git.
