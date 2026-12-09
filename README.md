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
