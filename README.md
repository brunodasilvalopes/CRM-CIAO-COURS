# Ciao Pro — CRM agentique de Ciao Energy

Projet de cours (CRM for Revenue, Eugenia School). La spec complète est dans [`CLAUDE.md`](CLAUDE.md) ; les décisions
prises en route dans [`docs/usine/ciao-pro/DECISIONS.md`](docs/usine/ciao-pro/DECISIONS.md).

## Démarrer (sans aucune clé)
```bash
pnpm install
pnpm dev            # http://localhost:3000 — connexion : commercial@example.com / demo (ops@, direction@, admin@)
pnpm test           # tests Vitest (faux client ClickHouse, aucune base nécessaire)
pnpm typecheck && pnpm lint && pnpm build
pnpm db:import tests/fixtures/leads-fictif.csv --dry-run   # rapport dans data/import-report.md
```
Sans `.env.local`, `/api/health` répond `{"clickhouse":"absent","langfuse":"absent"}` et les scripts de base
répondent « CLICKHOUSE_URL manquant » (code 1). Une fois configuré, `/api/health` exécute une vraie requête
authentifiée (`SELECT 1` sur la base `CLICKHOUSE_DATABASE`) : mauvais mot de passe, base absente ou serveur
injoignable donnent `"clickhouse":"erreur"` en 503.

## Avec ClickHouse
Copier `.env.example` en `.env.local`, remplir `CLICKHOUSE_*` (dont `CLICKHOUSE_READONLY_PASSWORD`), puis :
```bash
pnpm db:migrate     # applique clickhouse/schema.sql (idempotent)
pnpm db:seed        # 30 comptes de démo fictifs (n'insère que ce qui manque)
pnpm db:check       # migrate ×2, seed ×2, contrôle des doublons, exécute chaque requête de lib/queries.ts (OK/KO)
pnpm db:import data/CiaoEnergy-leads.csv
```

## Utilisateurs en production
`pnpm user:add <email> <commercial|ops|direction|admin> [nom]` lit le mot de passe sur la première ligne de l'entrée
(terminal, pipe ou `< fichier`) et affiche l'objet JSON
(hash bcrypt) à ajouter au tableau `TEAM_USERS_JSON`. `AUTH_SECRET` est obligatoire en production.

## Règles techniques
- ClickHouse : jamais de mise à jour ni de suppression SQL. Toute écriture passe par `lib/clickhouse.ts`
  (`insertVersion`, `insertEvent`, `updateVersion` qui réécrit la ligne complète, `softDelete`, `selectFinal` qui
  refuse une table versionnée lue sans `FINAL`).
- Toute requête d'écran ou d'agent est déclarée dans `lib/queries.ts` (vérifiée par `pnpm db:check`).
- Paramètres métier : `lib/params.ts` (table `parametres`, cache 60 s ; défauts dans `lib/params-defaults.ts`).

## Règles métier et écrans CRM (J2)
- `lib/rules/` : fonctions pures testées (≥ 90 % de lignes, seuil dans `vitest.config.mts`) — `exclusions.ts`,
  `score.ts` (poids et seuils lus dans `parametres`), `stock.ts` (même formule que `v_rythme`, jours en dates
  calendaires Europe/Paris, `dates.ts`), `relance.ts` (quantité suggérée, suivi sans relevé, plan de relance),
  `statuts.ts` (statuts automatiques, `perdu` humain avec raison).
- `lib/data/comptes.ts` : logique d'écriture testable `fn(session, input, client)` (401/403/503/400/404/409, aucune
  écriture si un contrôle échoue) ; `app/(app)/actions.ts` : server actions minces ; `lib/data/read.ts` : lectures
  des écrans, valeurs métier recalculées en code.
- Écrans : `/comptes`, `/comptes/[id]` (score détaillé, stock, relance, frise, ajout commande « livrée le » /
  relevé / activité, changement de statut, « marquer livrée »), `/pipeline` (Kanban HTML5, perdu → raison),
  `/releve` (mobile), `/relances`, `/leads` (attribution), `/parametres` (admin ; lecture seule pour la direction).
  Sans base : « Base non configurée », formulaires désactivés.
- `pnpm test:coverage` : couverture ; `tests/v-rythme.test.ts` compare code et vue sur la démo (ne tourne qu'avec
  `CLICKHOUSE_URL`).

## Agents revenue et ops, validation humaine (J3)
Séquence code → LLM → code (`lib/agents/`). Le LLM ne voit jamais de prix et ne décide de rien : il classe, extrait
et rédige ; le code calcule, contrôle et propose.
- **Revenue** — `POST /api/leads` (formulaire public, JSON `{email, nom?, message, canal?, nom_lieu?, ville?}`) ou
  « Coller un email reçu » dans `/leads`. Avant le LLM : qualité (jetable → spam), compte existant, opposition,
  exclusion, budget (estimation avec le schéma JSON). Après : nouveau compte → création, exclusions + score,
  commercial attribué (le moins chargé) ; **compte existant → jamais modifié** (le lead est public, non authentifié) :
  les champs extraits vont dans `champs_proposes` pour l'humain, une exclusion annoncée donne une alerte « à
  vérifier », et le contact d'un expéditeur inconnu n'est créé qu'au « Valider ». Offre pro écrite par le code depuis
  `parametres` (`{{OFFRE_PRO}}`), garde anti-prix (prix, remise, délai chiffré, en chiffres ou en lettres,
  « 48h » compris → alerte) → action `email_reponse` en `proposee`. Le formulaire HTML (urlencoded) est accepté.
- **Ops** — `GET /api/cron/ops` avec `Authorization: Bearer $CRON_SECRET` (401 si le secret est vide) : statuts
  automatiques, relances calculées en code, opposés et perdus exclus, budget ; le LLM rédige seulement ; garde
  anti-prix et anti-quantité en dur (seul `{{QUANTITE}}`, remplacé par la quantité du code) → `email_relance` ou
  `appel_suivi` en `proposee`. Un second passage ne crée pas de doublon, ni d'alerte de budget ou d'IA absente répétée
  tant que la précédente attend.
- **Décision humaine** — `/aujourdhui` (cartes ActionCard : Valider `V`, Modifier `E`, Rejeter `R`) appelle
  `POST /api/actions/[id]/valider|rejeter` (session obligatoire, rôles commercial/ops/admin). `validee` est écrit
  avant l'envoi ; Resend si `RESEND_API_KEY` + `EMAIL_FROM` (→ `envoyee`), sinon **envoi simulé** (reste `validee`).
- **Opposition** — chaque email reçoit un lien signé HMAC (`AUTH_SECRET`) vers `/api/opposition/<jeton>` : le GET
  affiche une confirmation (n'écrit rien, résiste aux scanners de liens), seul le POST enregistre l'opposition.
- **Budgets** — avant chaque appel, coût maximal estimé (entrée/4 + plafond de sortie, tarifs `lib/agents/pricing.ts`,
  hypothèse) comparé à `budget_ia_run_usd` et au cumul du jour + estimation contre `budget_ia_jour_usd` → sinon
  0 appel et une alerte. Sans `ANTHROPIC_API_KEY` : alerte « IA non configurée », aucune exception.
- **Traçage** — `instrumentation.ts` branche Langfuse (OpenTelemetry, `@langfuse/otel`) seulement si
  `LANGFUSE_PUBLIC_KEY`/`LANGFUSE_SECRET_KEY` sont là ; chaque appel LLM = un span « generation » ; `trace_id`,
  tokens et coût sont écrits dans `agent_actions`.
- **Évaluations** — `pnpm eval revenue` / `pnpm eval ops` rejouent les 10 cas de `evals/*.json` (séquence complète,
  base en mémoire, aucun email) avec le vrai modèle : code 0 si ≥ 9/10, 1 sinon, 2 sans clé.
