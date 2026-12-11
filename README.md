# Ciao Pro — Stratégie 2027 et CRM agentique pour Ciao Energy

| | |
|---|---|
| **Cours** | CRM for Revenue — Eugenia School |
| **Date** | 2026-12-09 |
| **Équipe** | _[prénoms]_ |

> **Mission** : créer un canal de vente directe aux salles de sport et aux lieux 18–34 ans, et ne perdre aucun client,
> ni avant la première commande, ni après.

📄 Spec complète : https://claude.ai/artifact/4HJUdSUZ1Gripyf8eknSap · 🛠️ [`CLAUDE.md`](CLAUDE.md) : plan de build en
9 phases · 🗄️ [`db/schema.sql`](db/schema.sql) : modèle de données · 🚀 [`MISE-EN-ROUTE.md`](MISE-EN-ROUTE.md) :
brancher la base, l'IA, les emails et Vercel.

**Sommaire** — [1. La mission](#1-la-mission-en-un-schéma) · [2. Le constat](#2-le-constat) ·
[3. Stratégie 2027](#3-stratégie-2027) · [4. Le CRM](#4-le-crm) · [5. Les 4 agents](#5-les-4-agents) ·
[6. Indicateurs](#6-indicateurs-suivis-chaque-semaine) · [7. Risques](#7-risques) · [8. Stack](#8-stack-et-livrables) ·
[Démarrer](#démarrer-en-5-commandes-sans-aucune-clé)

---

## 1. La mission en un schéma

```mermaid
flowchart LR
  P["<b>Problème</b><br/>0 recommande sur 8 pros<br/>leads rappelés après 7 jours"]
  S["<b>Stratégie</b><br/>Ciao Pro : vente directe<br/>salles + lieux 18–34 ans"]
  C["<b>CRM agentique</b><br/>qui appeler, quand,<br/>pour dire quoi"]
  R["<b>Résultat 2027</b><br/>250 comptes actifs<br/>~132 k€ HT (scénario base)"]
  P --> S --> C --> R
```

## 2. Le constat

| Constat | Chiffre | Source |
|---|---|---|
| Démarrage en grande distribution | ~1,4 M€ en 1 semaine, 1 magasin sur 4 référencé | NielsenIQ (via Les Gens d'Internet) |
| Public des salles = public de Ciao | 66 % des abonnés ont 18–34 ans, 2 à 3 passages par semaine | La Réclame, The Media Leader |
| Salles en France | 6 811 établissements actifs | Toute la Franchise |
| Notre fichier | 15 pros, 8 acheteurs, 0 recommande | `CiaoEnergy-leads.csv` |
| Demande hors salles | 6 des 8 acheteurs ne sont pas des salles | `CiaoEnergy-leads.csv` |

**À retenir : on perd l'argent après la vente, pas avant.**

## 3. Stratégie 2027

### Cibles, par priorité
1. **Salles indépendantes et CrossFit** : le gérant décide seul
2. **Sociétés de distributeurs** : 1 accord = plusieurs lieux
3. **Lieux 18–34 ans** : bars étudiants, caves, foodtrucks
4. **Franchises**, club par club
5. **Studios premium**
6. **Grandes chaînes** : 2027 S2, avec preuves

❌ **Exclus** : lieux accueillant surtout des mineurs, exclusivité avec une autre boisson, aucun point de vente.

### 6 leviers

| # | Levier | Action | KPI |
|---|---|---|---|
| 1 | Rétention d'abord | Relance avant rupture, suivi à J+14 | Taux de 2e commande |
| 2 | Speed to lead | Réponse en moins d'1 h (lead 7× plus qualifié) | Délai médian de réponse |
| 3 | Offre pro | Prix pro, minimum de commande, carton d'essai, PLV | Panier moyen |
| 4 | Prospection scorée | Appeler les A, puis les B | Comptes signés par semaine |
| 5 | Parrainage | 1 carton offert par salle parrainée | % comptes venus par parrainage |
| 6 | Preuve créateurs | Carte des « salles Ciao » relayée par les créateurs | Leads entrants par mois |

### Modèle économique

**CA = comptes actifs × canettes par compte et par mois × prix pro**

| Scénario | Canettes par compte et par mois | CA 2027 |
|---|---|---|
| Bas | 55 | ~66 k€ HT |
| **Base** | **110** | **~132 k€ HT** |
| Haut | 270 | ~324 k€ HT |

_Hypothèses : prix pro de 1 € HT, salle de 500 adhérents, 2 % d'achat par passage. À valider avec le CEO._

### Objectifs

| | T1 | T2 | T3 | T4 |
|---|---|---|---|---|
| Comptes actifs | 40 | 90 | 160 | 250 |
| Taux de 2e commande | 40 % | 50 % | 55 % | 60 % |
| Délai de réponse | < 1 h | < 1 h | < 1 h | < 1 h |

## 4. Le CRM

### Pour qui

| Rôle | Écran d'accueil | Ce que l'IA lui retire |
|---|---|---|
| Commercial | Aujourd'hui | Qualifier un lead, rédiger la 1re réponse |
| Ops | Relances | Calculer le stock, rédiger la relance |
| Direction | Tableau de bord | Répondre à ses questions sur les données |
| Admin | Paramètres | Nettoyer les imports |

### Pipeline

```mermaid
stateDiagram-v2
  direction LR
  Nouveau --> Qualifié
  Qualifié --> OffreEnvoyee
  OffreEnvoyee --> PremiereCommande
  PremiereCommande --> Recommande
  Recommande --> ARisque: pas de commande depuis 45 j
  ARisque --> Recommande: relance
  Qualifié --> Perdu: raison obligatoire
  OffreEnvoyee --> Perdu: raison obligatoire
  ARisque --> Perdu: raison obligatoire
  OffreEnvoyee: Offre envoyée
  PremiereCommande: 1re commande
  ARisque: À risque
```

### Architecture

```mermaid
flowchart LR
  E["👥 Équipe<br/>commercial · ops · direction · admin"] --> UI
  L["📩 Leads entrants<br/>formulaire · email"] --> API
  subgraph V["App Next.js sur Vercel"]
    UI[Interface] --> API["API + règles métier<br/>score · stock · relance"]
    API --> AG[4 agents IA]
  end
  API --> DB[("Supabase Postgres<br/>toutes les données<br/>+ coûts IA")]
  AG --> LLM[LLM]
  AG --> DB
  API -- "après oui humain" --> R["Resend<br/>emails validés"]
```

> **Note sur la base.** Le rendu initial prévoyait ClickHouse (base en colonnes, agrégations rapides) et Langfuse
> pour les traces IA. Le code livré utilise **Supabase Postgres** (schéma `ciao_pro`, en ajout seul : jamais
> d'UPDATE ni de DELETE) : les volumes d'un CRM de 250 comptes ne justifient pas une base analytique, et Postgres
> simplifie l'hébergement et l'utilisateur en lecture seule de l'analyste. Chaque appel LLM est enregistré dans
> `agent_actions` (identifiant de trace, modèle, tokens, coût), ce qui permet toujours de croiser coûts IA et ventes
> (KPI « coût IA par compte signé »).

## 5. Les 4 agents

| Agent | Déclencheur | Ce qu'il fait | Métrique |
|---|---|---|---|
| 📣 Prospection | Chaque matin (jours ouvrés) | Choisit les salles à contacter, rédige le premier email, relance à J+5, appel à J+12 | Salles contactées par semaine, taux de réponse |
| 🎯 Revenue | Un lead écrit | Classe, remplit la fiche, rédige la réponse | Réponse en moins d'1 h |
| 🔁 Ops | Chaque matin à 8 h | Repère les ruptures à venir, rédige la relance | Taux de 2e commande |
| 📊 Analyste | Une question de l'équipe | Interroge la base en lecture seule | 9 réponses justes sur 10 |

**Règle d'or : le code calcule (score, prix, quantité), l'IA rédige, un humain valide tout envoi.**

La page **Agents IA** (`/agents`) met les quatre agents en vitrine, dans l'ordre du parcours client (trouver →
signer → livrer et faire recommander → piloter). Chaque agent a sa carte, qui indique ce que fait le code, ce que
fait l'IA et ce que valide l'humain, avec des chiffres lus dans la base : propositions, nombre à valider, taux de
validation, coût IA.

**Score des leads** : chaque lead entrant rattaché à un compte reçoit un score sur 100 (profil /60 + signaux /40),
calculé en code. A, à partir de 70, veut dire « à appeler cette semaine ». B va de 40 à 69, C est sous 40. La page
`/leads` montre ce score et met en tête les leads en attente, du meilleur score au moins bon.

Les trois premiers agents réagissent ; **l'agent prospection est le seul qui écrit en premier**. Il part d'une base
de 147 salles d'Île-de-France qui ont chacune leur propre email (On Air, Keepcool, Neoness, Magic Form,
indépendantes et CrossFit), avec la source de chaque information.

### Parcours type

```mermaid
sequenceDiagram
  participant G as Gérant CrossFit
  participant R as Agent revenue
  participant C as Commercial
  participant O as Agent ops
  participant D as Direction
  G->>R: « Je veux vendre Ciao au comptoir »
  R->>C: Fiche remplie + score A + brouillon
  C->>G: Réponse validée en moins d'1 h
  G->>C: 1re commande
  Note over O: J+14 : stock bas détecté
  O->>C: Relance proposée (quantité calculée)
  C->>G: Relance validée
  G->>C: 2e commande ✅
  D->>D: « Quel CA est à risque cette semaine ? » → Analyste
```

## 6. Indicateurs suivis chaque semaine

| KPI | Objectif |
|---|---|
| Délai médian de 1re réponse | < 1 h |
| % de leads sans responsable après 24 h | 0 % |
| Taux de 2e commande | 40 → 60 % |
| % de comptes sans commande depuis 45 j | en baisse |
| Coût IA par compte signé | suivi dans `/agents` et le tableau de bord |

## 7. Risques

| Risque | Parade |
|---|---|
| Trop peu de canettes vendues par salle | Minimum de commande, livraisons groupées, distributeurs |
| Mineurs | Exclusion automatique avant le score |
| Exclusivité concurrente | Commencer par les indépendants, proposer un test |
| L'IA invente ou envoie seule | Calculs en code, validation humaine, tests à 9/10 |
| Coûts IA | Budget par run et par jour, coûts enregistrés à chaque appel |

## 8. Stack et livrables

Next.js · Supabase Postgres · Vercel AI SDK (OpenAI ou Anthropic) · Resend · Auth.js · Vitest + Playwright ·
déployé sur Vercel · développé avec Claude Code.

- 📄 Spec complète : https://claude.ai/artifact/4HJUdSUZ1Gripyf8eknSap
- 🛠️ [`CLAUDE.md`](CLAUDE.md) : plan de build en 9 phases
- 🗄️ [`db/schema.sql`](db/schema.sql) : modèle de données
- 📝 [`docs/usine/ciao-pro/DECISIONS.md`](docs/usine/ciao-pro/DECISIONS.md) : décisions prises en route

_Sources : NielsenIQ via Les Gens d'Internet · Toute la Franchise · La Réclame · The Media Leader · Chief Marketer ·
BevNET · Oldroyd et al. (HBR 2011) · CNIL · ClickHouse et Langfuse (blog, janvier 2026) · supports du cours CRM for
Revenue._

---

# Partie technique

## Démarrer en 5 commandes (sans aucune clé)
```bash
pnpm install                                # dépendances
pnpm test                                   # tests Vitest (faux client de base, LLM simulé : aucune base ni clé)
pnpm typecheck && pnpm lint && pnpm build   # contrôle de type, lint, build de production
pnpm e2e                                    # Playwright : build + serveur local, 11 écrans (Chrome installé)
pnpm dev                                    # http://localhost:3000 — commercial@example.com / demo (ops@, direction@, admin@)
```
Pour brancher Supabase (Postgres), l'IA, Resend et Vercel : suivre [`MISE-EN-ROUTE.md`](MISE-EN-ROUTE.md) (étapes
dans l'ordre, une commande de vérification par étape). Import de la fixture sans base :
`pnpm db:import tests/fixtures/leads-fictif.csv --dry-run` (rapport dans `data/import-report.md`).

Sans `.env.local`, `/api/health` répond `{"database":"absent"}` et les scripts de base répondent
« DATABASE_URL manquant » (code 1). Une fois configuré, `/api/health` exécute une vraie requête (`SELECT 1`) :
mauvais mot de passe ou serveur injoignable donnent `"database":"erreur"` en 503.

## Avec Supabase (Postgres)
Copier `.env.example` en `.env.local`, remplir `DATABASE_URL` (rôle de l'app, propriétaire du schéma `ciao_pro`) et
`DATABASE_READONLY_URL` (rôle `analyste`, lecture seule), puis :
```bash
pnpm db:migrate     # applique db/schema.sql (idempotent)
pnpm db:seed        # 30 comptes de démo fictifs (n'insère que ce qui manque)
pnpm db:check       # migrate ×2, seed ×2, contrôle des doublons, exécute chaque requête de lib/queries.ts (OK/KO)
pnpm db:import data/CiaoEnergy-leads.csv
```

## Utilisateurs en production
`pnpm user:add <email> <commercial|ops|direction|admin> [nom]` lit le mot de passe sur la première ligne de l'entrée
(terminal, pipe ou `< fichier`) et affiche l'objet JSON
(hash bcrypt) à ajouter au tableau `TEAM_USERS_JSON`. `AUTH_SECRET` est obligatoire en production.

## Règles techniques
- Postgres en ajout seul : jamais d'UPDATE ni de DELETE. Toute écriture passe par `lib/db.ts` (`insertVersion`,
  `insertEvent`, `updateVersion` qui réécrit la ligne complète, `softDelete`). Les entités sont stockées dans
  `<table>_versions` ; la vue `<table>` donne la dernière version non supprimée (c'est elle que tout le monde lit).
  Paramètres SQL : `{nom}` ou `{nom:type}` (ex. `{ids:uuid[]}`), traduits en `$1…` par `lib/db.ts`.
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
  `DATABASE_URL`).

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
  0 appel et une alerte. Sans clé IA (`OPENAI_API_KEY` ou `ANTHROPIC_API_KEY`) : alerte « IA non configurée », aucune exception.
- **Coûts** — chaque appel LLM reçoit un identifiant (`trace_id`) ; modèle, tokens et coût sont écrits dans
  `agent_actions` (visible dans `/agents` et le tableau de bord).
- **Évaluations** — `pnpm eval revenue` / `pnpm eval ops` rejouent les 10 cas de `evals/*.json` (séquence complète,
  base en mémoire, aucun email) avec le vrai modèle : code 0 si ≥ 9/10, 1 sinon, 2 sans clé.

## Agent prospection (Phase 4 bis)
Le seul agent qui écrit en premier. Séquence code → LLM → code, comme les autres.
- **Base des salles** — `pnpm db:import-salles data/salles.csv [--dry-run]` importe l'export CSV du tableur des
  salles (fichier réel : dans `data/`, ignoré par git, jamais commité) en `comptes` (`nouveau`, source
  `prospection`) + `contacts` + `salles` (chaîne, type, décideur, adresse, téléphone, dirigeant, SIREN, source de
  chaque information en JSON). Email = celui lu sur le site de la salle, jamais deviné ; jetables refusés ;
  `opposition_prospection = oui` → contact opposé ; ids déterministes (relancer n'ajoute rien). Rapport :
  `data/import-salles-report.md`. Fichier fictif de test : `tests/fixtures/salles-fictif.csv`.
- **Choix (code)** — comptes `nouveau` avec email direct, triés par score ; un envoi par adresse ; au plus
  `prospection_max_jour` (20) par jour ; un seul email pour une chaîne à achats centralisés
  (`prospection_chaines_centralisees` : Basic-Fit, Neoness, CMG), à faire suivre au siège ; opposés, mineurs et
  exclusivités exclus avant tout appel à l'IA.
- **Rédaction (LLM)** — premier email de 120 mots maximum, vouvoiement, test gratuit (dégustation + carton
  d'essai), angle selon le type : low-cost → volume et marge ; premium → ingrédients naturels ; CrossFit →
  performance ; indépendante → simplicité, le gérant décide seul ; milieu de gamme → boisson qui plaît aux
  18–34 ans. Jamais de prix : `{{OFFRE_PRO}}`.
- **Contrôle (code)** — garde anti-prix/remise/délai, longueur, vouvoiement ; offre, signature et lien d'opposition
  ajoutés par le code → `agent_actions` (`email_prospection`, `proposee`).
- **Après « Valider » dans /aujourdhui** — limite du jour revérifiée ; **mode test par défaut**
  (`PROSPECTION_TEST_MODE=true`) : l'email part vers `PROSPECTION_TEST_EMAIL` avec `[TEST]` dans l'objet et le vrai
  destinataire rappelé en tête (refus si la boîte de test est vide) ; statut → `contacte` ; relance proposée à J+5
  (texte du code), appel à J+12, arrêtés dès que la salle répond. Les réponses passent par l'agent revenue
  (collées dans /leads) ; une réponse « STOP » met le contact en opposition, en code, sans appel à l'IA.
- **Lancer** — cron `GET /api/cron/prospection` (jours ouvrés, `Authorization: Bearer $CRON_SECRET`) ou
  `pnpm prospection` (une fois). **Évaluer** — `pnpm eval prospection` (10 cas de `evals/prospection.json`, base en
  mémoire, aucun email).

## Analyste, tableau de bord, agents, finition (J4)
- **Analyste** — `POST /api/analyste` `{question}` (session obligatoire, tout rôle ; 401 sinon, sans lire le corps)
  et écran `/analyste` (chat : réponse, SQL exécuté, tableau, petit graphique SVG, Copier, Exporter CSV). Boucle
  menée par le code, 8 étapes au plus : à chaque étape le modèle (`MODEL_SMART`) choisit `describe_schema`,
  `run_readonly_sql` ou `repondre`. `lib/agents/tools.ts` garde le SQL **en code** : une seule instruction,
  `SELECT`/`WITH`, aucun mot-clé d'écriture ou de DDL, commentaires refusés, objets de la liste blanche seulement
  (jointures, sous-requêtes, listes à virgules et fonctions de table contrôlées), schémas système et fonctions
  `pg_*` refusés, `LIMIT 200` ajouté s'il manque au niveau principal, 200 lignes gardées, délai de 10 s ; la
  requête passe par le rôle Postgres `analyste` (transactions en lecture seule, SELECT sur la liste blanche). Le tableau affiché est le vrai résultat de
  la dernière requête (jamais recopié par le modèle). Budgets vérifiés avant chaque étape ; chaque question est
  écrite dans `agent_actions` (`reponse_analyste`, tokens, coût, trace, latence).
- **Tableau de bord** — `/dashboard` : KPI de `v_kpi_semaine`, objectif 2027 du trimestre (T1 40 · T2 90 · T3 160 ·
  T4 250 comptes actifs), 2e commande (40 → 60 %), fuites de revenu (clients à risque, rupture avant livraison,
  relances dues, leads pros sans réponse > 24 h) avec le CA HT à risque, coût IA par compte signé (`lib/data/dashboard.ts`,
  fonctions pures testées).
- **Agents** — `/agents` : vitrine des 4 agents (voir J5), puis journal des 200 derniers runs (agent, action,
  statut, tokens, coût, latence quand elle est mesurée, modèle).
- **Mode sombre** — bouton dans l'en-tête ; thème posé avant l'affichage (choix enregistré, sinon celui du système).
- **Cron** — `vercel.json` : `/api/cron/ops` à `0 7 * * *` (UTC : 8 h à Paris en hiver, 9 h en été).
- **Évaluations** — `pnpm eval analyste` rejoue `evals/analyste.json` (10 cas, dont « CA à risque cette semaine » et
  « coût IA par compte signé ») contre la vraie base en lecture seule ; code 2 sans clé ou sans base.
- **Playwright** — `pnpm e2e` : construit l'app, la lance sur le port 3124 avec un admin de test local, puis
  `e2e/smoke.spec.ts` (11 écrans déconnecté → `/login` ; connecté : 11 écrans, titre, 0 erreur console ; mode sombre ;
  analyste sans clé → message clair) ; `e2e/parcours.spec.ts` (parcours de la démo) est sauté sans `DATABASE_URL`
  et clé IA. Contre la prod : `E2E_BASE_URL=https://… E2E_EMAIL=… E2E_PASSWORD=… pnpm e2e`.

## Identité Ciao Energy, vitrine des agents, score des leads (J5)
- **Identité visuelle** — palette Ciao dans `app/globals.css` : rose `#ff659d`, bordeaux `#800035`, menu noir. Les
  titres sont en Libre Franklin, extra-gras, italique, en capitales, et soulignés d'un trait rose ; le texte courant
  est en Geist. Les logos sont dans `public/brand/`, et le mode sombre suit la même palette.
- **Vitrine des agents** — `lib/agents/catalog.ts` décrit chaque agent : rôle, promesse, déclencheur, part du
  code, de l'IA et de l'humain, métrique, couleurs. `lib/data/agents.ts` (`bilanAgents`, testé) calcule le bilan
  réel de chaque agent à partir de `agent_actions`. Le badge `AgentBadge` signale l'agent qui a fait la
  proposition, sur les cartes de `/aujourdhui` comme dans le journal.
- **Score des leads** — `scoreLeads` (`lib/data/read.ts`, testé) donne à chaque lead le score et l'exclusion de son
  compte. La file met d'abord les leads en attente, triés par meilleur score puis du plus ancien au plus récent ;
  les leads traités viennent ensuite, du plus récent au plus ancien, et le spam en dernier.
- **Agent revenue, fiabilisé en conditions réelles** — dans `lib/rules/extraction.ts`, le code ramène ce
  qu'écrit l'IA aux valeurs du score : « CrossFit » devient `crossfit`, « frigo à l'accueil » devient `frigo`. Il
  détecte aussi le public 18–34 ans à partir de l'âge cité dans le message (« 18-30 ans », « étudiants »). Sans
  cette correspondance, un lead A était noté B.
  Une exclusivité niée (« aucun contrat d'exclusivité ») n'exclut plus le compte : `normalizeExclusivite`, dans
  `lib/rules/exclusions.ts`. Si l'IA oublie l'offre pro, le code l'ajoute ; s'il trouve un doublon du type
  « notre offre notre offre pro », il le supprime. `pnpm eval revenue` avec le vrai modèle : 10/10, puis 9/10 au
  dernier passage.
- **Analyste** — le code refuse toute réponse donnée avant d'avoir exécuté au moins une requête SQL : aucun
  chiffre ne peut venir d'ailleurs que de la base. Les décimaux du tableau s'affichent à la française ; le CSV
  exporté garde les valeurs brutes.
- **Vidéo de démo** — 1 min 40, sur des données 100 % fictives : 7 salles inventées et une base Postgres locale.
  Elle montre les étapes trouver, signer (lead noté A 80), livrer, faire recommander, piloter et tracer. Elle est
  intégrée au pitch (slide 7). La vidéo et le pitch restent hors du dépôt (`*.mp4` et `*.pptx` dans `.gitignore`).
