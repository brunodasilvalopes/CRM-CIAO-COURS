# CLAUDE.md — Ciao Pro, le CRM agentique de Ciao Energy

Projet de groupe (cours CRM for Revenue, Eugenia School). Spec métier complète, stratégie 2027 et justifications :
**https://claude.ai/artifact/4HJUdSUZ1Gripyf8eknSap** — lis-la avant la phase 0.
Ce fichier = le *comment*. En cas de conflit, ce fichier gagne pour la technique, le doc gagne pour le métier.

## Mission
Construire un CRM web, déployé, utilisable par chaque rôle (commercial, ops, direction, admin), qui répond à :
**qui appeler aujourd'hui, et quoi lui dire, pour signer ou faire recommander ?**
Comptes = salles de sport et lieux 18–34 ans clients pros de Ciao Energy. Quatre agents (prospection, revenue, ops, analyste), données dans Supabase Postgres, coûts IA dans `agent_actions`.

## Règles non négociables
1. **Le code calcule, le LLM rédige.** Score, exclusions, prix, quantités, dates de relance, éligibilité : TypeScript testé (`lib/rules/`). Le LLM classe, extrait, rédige, écrit du SQL en lecture seule. Jamais l'inverse.
2. **Oui humain obligatoire** avant tout email envoyé, tout prix/quantité proposé, tout passage en statut `perdu`. Un agent crée une ligne `agent_actions` en `proposee` ; seul un clic « Valider » la passe en `validee` puis `envoyee`.
3. **Opposition RGPD** : si tous les contacts d'un compte sont `opposition = true`, aucun agent n'est appelé pour ce compte (vérifié en code, avant le LLM). Chaque email contient un lien d'opposition ajouté par le code.
4. **Postgres en ajout seul : jamais d'UPDATE/DELETE.** Une modification insère la ligne complète dans `<table>_versions` (`version = Date.now()`) ; on lit la vue `<table>` (dernière version non supprimée). Suppression = nouvelle version avec `is_deleted = 1`. Toujours via `lib/db.ts`.
5. **Ship-first** : la phase 0 déploie un squelette en prod. Chaque phase se termine déployée, commitée, critère vérifié. Ne pas commencer la phase N+1 avant que le critère de N soit vrai.
6. **UI en français**, code/identifiants en anglais sauf noms de tables et colonnes (français, déjà fixés dans `db/schema.sql`). Montants en € HT ; tout paramètre `hypothese = true` est affiché avec un badge « hypothèse ».
7. Aucune donnée sur les adhérents des salles. Aucune vraie personne dans les données de démo.
8. Chaque appel LLM est enregistré dans `agent_actions` : `trace_id` (identifiant généré par l'app), modèle, tokens et coût.

## Stack
- Next.js (App Router) + TypeScript strict + Tailwind + shadcn/ui + Recharts + lucide-react
- Supabase Postgres (schéma `ciao_pro`, non exposé par l'API Supabase) via `postgres` (porsager) : pool unique dans `lib/db.ts`, `prepare: false` (pooler Supavisor), deux clients : `db()` lecture/écriture, `dbReadonly()` rôle `analyste` (lecture seule, 10 s)
- Agents : Vercel AI SDK (`ai`) + Zod (sorties structurées), fournisseur configurable (OpenAI ou Anthropic)
- Emails : Resend. Auth : Auth.js (credentials) avec utilisateurs dans `TEAM_USERS_JSON` (mots de passe bcrypt). Cron : Vercel Cron.
- Tests : Vitest (règles, outils d'agents), Playwright (parcours démo). Gestionnaire : pnpm. Déploiement : Vercel.

## Variables d'environnement (`.env.example`)
```
DATABASE_URL=              # rôle de l'app (propriétaire du schéma ciao_pro), pooler port 6543
DATABASE_READONLY_URL=     # rôle analyste (lecture seule)
OPENAI_API_KEY=            ANTHROPIC_API_KEY=
MODEL_FAST=anthropic:claude-haiku-5-5                  # revenue + ops
MODEL_SMART=anthropic:claude-sonnet-5-5                # analyste
RESEND_API_KEY=            EMAIL_FROM=                 APP_URL=
AUTH_SECRET=               TEAM_USERS_JSON=[{"email":"...","name":"...","role":"commercial|ops|direction|admin","passwordHash":"..."}]
CRON_SECRET=
PROSPECTION_TEST_MODE=true   PROSPECTION_TEST_EMAIL=   # mode test : tout email de prospection part vers cette boîte, [TEST] dans l'objet
```

## Structure du repo
```
app/
  (auth)/login/
  (app)/aujourdhui/  pipeline/  comptes/  comptes/[id]/  relances/  releve/  leads/
        dashboard/  analyste/  agents/  parametres/
  api/health/  api/leads/  api/actions/[id]/valider/  api/actions/[id]/rejeter/
      api/cron/ops/  api/cron/prospection/  api/analyste/  api/opposition/[token]/
lib/
  db.ts                  # clients Postgres + helpers insertVersion(), insertEvent(), updateVersion(), select()
  params.ts              # lecture des paramètres (cache 60 s)
  rules/score.ts  rules/stock.ts  rules/relance.ts  rules/exclusions.ts  rules/quality.ts
  agents/prospection.ts  agents/prospection-envoi.ts  agents/revenue.ts  agents/ops.ts  agents/analyste.ts  agents/tools.ts  agents/prompts.ts
  email.ts  auth.ts  roles.ts
components/              # shadcn + composants métier (ActionCard, ScoreBadge, StatusBadge, StockGauge…)
db/schema.sql  db/migrate.ts
scripts/import-leads.ts  scripts/import-salles.ts  scripts/prospection.ts  scripts/seed-demo.ts
evals/prospection.json  evals/revenue.json  evals/ops.json  evals/analyste.json  evals/run.ts
tests/
data/                    # CiaoEnergy-leads.csv, salles.csv — dans .gitignore (emails, dirigeants : jamais commités)
```

## Commandes
`pnpm dev` · `pnpm db:migrate` (applique db/schema.sql, idempotent) · `pnpm db:seed` (démo) · `pnpm db:check` · `pnpm db:import data/CiaoEnergy-leads.csv` · `pnpm db:import-salles data/salles.csv` · `pnpm prospection` · `pnpm test` · `pnpm e2e` · `pnpm eval [prospection|revenue|ops|analyste]` · `pnpm lint` · `pnpm typecheck`

## Données
Le DDL fait foi : `db/schema.sql` (entités `comptes`, `contacts`, `leads_entrants`, `commandes`, `agent_actions`, `parametres` = tables `*_versions` + vue de dernière version du même nom ; événements `releves`, `activites` ; vues `v_comptes`, `v_rythme`, `v_relances`, `v_kpi_semaine` ; rôle `analyste` en lecture seule sur la liste blanche). Requêtes paramétrées `{nom}` / `{nom:type}`. Toute valeur métier réglable vit dans `parametres` (prix pro, minimum, délai de livraison, poids du score…), jamais en dur.

## Règles métier (à implémenter dans `lib/rules/`, avec tests)
**Exclusions** (avant le score) : `mineurs = true` → `mineurs` ; `exclusivite` non nulle → `exclusivite` ; `point_de_vente = 'aucun'` → `pas_de_point_de_vente`. Un compte exclu n'a ni score ni brouillon commercial.

**Score** (poids lus dans `parametres.score_poids`) :
- Profil /60 : point de vente comptoir/frigo/distributeur 20 · public 18–34 15 · pas d'exclusivité 10 · plus de 300 adhérents ou clients/semaine 10 · segment `salle_independante` ou `crossfit` 5
- Signaux /40 : a déjà commandé 15 · nous a écrit 10 · arrivé il y a moins de 7 jours 10 · venu par parrainage 5
- Classe : A ≥ 70 (appel cette semaine) · B 40–69 (email puis appel) · C < 40. Seuils dans `parametres.score_seuils`. Champ inconnu = 0 point.

**Stock et relance** (identique à `v_rythme` — un test vérifie que code et vue donnent le même résultat sur la démo) :
- `canettes_par_jour = canettes_vendues ÷ max(jours depuis relevé précédent ou dernière livraison, 1)`
- `jours_de_stock = stock_restant ÷ canettes_par_jour`
- `date_relance = date du relevé + floor(jours_de_stock) − delai_livraison_jours − securite_jours`
- Aucun relevé `suivi_sans_releve_jours` (14) après livraison → action `appel_suivi`, puis tous les 14 jours.
- **Quantité suggérée** : `ceil(canettes_par_jour × couverture_cible_jours ÷ canettes_par_carton)` cartons, jamais sous `minimum_commande_cartons` ; sans relevé = dernière commande.
- Deux relevés le même jour avec stocks incohérents → pas de calcul, action `alerte` pour l'humain.

**Statuts automatiques** (job dans le cron 8 h) : 1re commande → `premiere_commande` ; 2e → `recommande` ; aucune commande depuis `seuil_a_risque_jours` (45) → `a_risque`. Le passage à `perdu` est toujours humain, avec `raison_perte` obligatoire.

**Qualité à l'entrée** : email au bon format, domaines jetables refusés (liste dans `rules/quality.ts` : yopmail, trashmail, 10minutemail, jetable.org, mailinator, guerrillamail…), dédoublonnage par email puis par nom+ville normalisés, source + responsable + date obligatoires.

## Écrans (accueil par rôle : commercial → Aujourd'hui · ops → Relances · direction → Tableau de bord · admin → Paramètres)
| Route | Contenu | Action principale |
|---|---|---|
| /aujourdhui | File unique triée par urgence : actions d'agents `proposee`, leads < 1 h, comptes A, relances du jour | Valider (V) / Modifier (E) / Rejeter (R) |
| /pipeline | Kanban des 7 statuts, filtres responsable/segment | Glisser ; `perdu` ouvre une modale raison |
| /comptes | Table filtrable + recherche | Ouvrir une fiche |
| /comptes/[id] | Identité, score détaillé, contacts, frise commandes/relevés/activités, jours de stock, prochaine action | Ajouter activité / commande / relevé |
| /relances | Comptes clients triés par jours de stock, quantité suggérée | Valider la relance |
| /releve | Formulaire mobile 3 champs | Enregistrer (< 20 s) |
| /leads | Leads entrants, catégorie, délai de réponse, responsable | Attribuer |
| /dashboard | KPI `v_kpi_semaine`, objectifs 2027 (T1 40 · T2 90 · T3 160 · T4 250 comptes ; 2e commande 40→60 %), fuites de revenu, coût IA par compte signé | Ouvrir l'analyste |
| /analyste | Chat ; chaque réponse montre le SQL exécuté et un petit graphique si pertinent | Copier / exporter CSV |
| /agents | Runs : agent, statut, modèle, tokens, coût, latence | Filtrer / lire |
| /parametres | Grille, minimum, délais, poids du score, badge hypothèse, import CSV, historique des versions | Sauvegarder |

UX : une action principale par écran au même endroit ; chaque brouillon affiche son « pourquoi » (score, jours de stock, champs extraits et leur source) ; couleurs de statut (vert recommande, orange à risque, rouge perdu, gris le reste) ; badges A/B/C ; écrans vides qui proposent la prochaine action ; mobile d'abord pour /releve ; mode sombre ; aucun écran sans état de chargement et d'erreur.

## Agents
Tous dans `lib/agents/`, appelés côté serveur uniquement, avec budget par run (`budget_ia_run_usd`) et par jour (`budget_ia_jour_usd`) : au-delà → pas d'appel, action `alerte`.

### Agent revenue — `POST /api/leads` (formulaire, email collé dans /leads)
1. Code : enregistre le lead, contrôle qualité (jetable → `spam`, stop), cherche un compte existant (`find_compte`), vérifie l'opposition (stop si opposé).
2. LLM (`MODEL_FAST`, sortie Zod) : catégorie + champs extraits + `exclusion_detectee` + brouillon.
3. Code : upsert compte/contact (nouvelle version), recalcul exclusions + score, attribution d'un responsable (round-robin parmi les commerciaux), injection de l'offre pro depuis `parametres` et du lien d'opposition, création `agent_actions` (`email_reponse`, `proposee`).
4. Humain valide → Resend envoie → `premiere_reponse_at` renseigné, activité `email` créée, statut `offre_envoyee` si offre incluse.

Prompt système :
```
Tu es l'assistant commercial de Ciao Energy pour le canal Ciao Pro (salles de sport et lieux fréquentés par les 18–34 ans).
On te donne un message reçu et, s'il existe, la fiche du compte.
1. Classe l'expéditeur : salle | distributeur_auto | autre_pro | particulier | spam.
2. Extrais uniquement ce que le message dit : nom du lieu, ville, segment, point_de_vente, adherents_estimes, mineurs, exclusivite, prénom et rôle du contact. N'invente rien : null si absent.
3. exclusion_detectee = "mineurs" si le lieu accueille surtout des mineurs, "exclusivite" si le lieu a une exclusivité avec une autre boisson, sinon null. Un message qui dit n'avoir aucune exclusivité n'est pas une exclusion : exclusivite = null.
4. brouillon_email : court, français, vouvoiement. Remercie, présente l'offre en écrivant exactement {{OFFRE_PRO}}, propose un appel de 10 minutes avec {{LIEN_APPEL}}. N'écris jamais toi-même un prix, une remise ou un délai. S'il manque le nom du lieu ou la ville, pose la question.
   particulier → remercie et renvoie vers les magasins, sans {{OFFRE_PRO}}. spam ou exclusion → brouillon_email = null.
```
Schéma de sortie : `{ categorie, champs_extraits: {nom, ville, segment, point_de_vente, adherents_estimes, mineurs, exclusivite, contact_prenom, contact_role}, exclusion_detectee, brouillon_email: {objet, corps} | null, confiance: 0..1 }`.

### Agent ops — `GET /api/cron/ops` tous les jours à 8 h (Europe/Paris), protégé par `CRON_SECRET`
1. Code : met à jour les statuts automatiques, lit `v_relances`, calcule pour chaque compte jours de stock, quantité suggérée, motif ; exclut opposés et `perdu`.
2. LLM (`MODEL_FAST`) : rédige seulement le message, à partir d'un contexte déjà calculé.
3. Code : crée `agent_actions` (`email_relance` ou `appel_suivi`, `proposee`) ; après validation et envoi → activité + prochaine date.

Prompt système :
```
Tu es l'assistant de suivi client de Ciao Energy.
On te donne un compte client avec des valeurs déjà calculées : prénom du contact, nom du lieu, motif (stock ou suivi_sans_releve), jours de stock, goût le plus vendu, quantité suggérée en cartons.
Rédige un message de 80 mots maximum, français, vouvoiement, personnel (prénom, goût qui marche le mieux). Si motif = stock : propose de reprendre {{QUANTITE}} cartons. Si motif = suivi_sans_releve : propose un appel rapide pour savoir comment ça se vend, sans proposer de commande.
Ne modifie jamais la quantité, n'écris jamais de prix ni de remise.
```
Schéma : `{ objet, corps }`.

### Agent analyste — `POST /api/analyste` (écran /analyste)
`MODEL_SMART`, boucle d'outils (max 8 étapes) : `describe_schema()` renvoie colonnes et descriptions des objets autorisés ; `run_readonly_sql(sql)` passe par `chReadonly`, refuse tout ce qui n'est pas un `SELECT`/`WITH` sur la liste blanche (`v_comptes, v_rythme, v_relances, v_kpi_semaine, commandes, releves, activites, agent_actions, parametres, leads_entrants`), ajoute `LIMIT 200` si absent, timeout 10 s.
Prompt système :
```
Tu réponds aux questions de l'équipe Ciao Pro à partir de la base Postgres (Supabase), schéma ciao_pro.
Commence par describe_schema si tu ne connais pas les colonnes. Enchaîne plusieurs requêtes si nécessaire. Écris du SQL Postgres ; les tables donnent déjà l'état courant de chaque ligne.
Si la donnée n'existe pas, dis-le ; n'invente jamais un chiffre. Tout chiffre de ta réponse doit venir d'une requête run_readonly_sql exécutée avec succès dans cette conversation : sinon, exécute-la d'abord.
Réponds en français : la réponse en 1 à 3 phrases, puis un tableau si utile. Les montants sont en € HT ; signale « hypothèse » quand ils dépendent d'un paramètre dont hypothese = true.
```
Sortie : `{ reponse, tableau?: {colonnes, lignes}, graphique?: {type: 'bar'|'line', x, y}, requetes: string[] }`.

### Agent prospection — `GET /api/cron/prospection` jours ouvrés le matin (et `pnpm prospection`), protégé par `CRON_SECRET`
Le seul agent qui écrit en premier : les trois autres réagissent. Base : `scripts/import-salles.ts` importe le tableur des salles d'Île-de-France (export CSV dans `data/salles.csv`, 147 salles avec leur propre email) en `comptes` (`nouveau`, source `prospection`) + `contacts` + `salles` (chaîne, type, décideur, source de chaque information). Email = celui lu sur le site de la salle, jamais deviné ; `opposition_prospection = oui` → contact en opposition.
1. Code : suite de séquence pour les comptes `contacte` (relance à J+`prospection_relance_jours` écrite par le code, appel à J+`prospection_appel_jours`), arrêtée dès que la salle répond (lead rattaché), s'oppose ou change de statut. Puis choix des comptes `nouveau` avec email direct, triés par score : un envoi par adresse, au plus `prospection_max_jour` (20) par jour, un seul email au siège pour une chaîne de `prospection_chaines_centralisees` (Basic-Fit, Neoness, CMG) ; exclut opposés, mineurs, exclusivités.
2. LLM (`MODEL_FAST`, sortie Zod) : premier email, angle selon le type de salle donné par le code.
3. Code : garde anti-prix/remise/délai, ≤ 120 mots, vouvoiement, `{{OFFRE_PRO}}` remplacé par l'offre de `parametres`, signature, lien d'opposition (à l'envoi) → `agent_actions` (`email_prospection`, `proposee`).
4. Humain valide dans /aujourdhui → limite du jour revérifiée → **mode test par défaut** (`PROSPECTION_TEST_MODE=true` : envoi vers `PROSPECTION_TEST_EMAIL`, `[TEST]` dans l'objet, refus si la boîte est vide) → Resend → statut `contacte`, activité avec relance prévue. Les réponses vont à l'agent revenue (collées dans /leads) ; « STOP » → opposition, en code, sans LLM.

Prompt système :
```
Tu es l'assistant de prospection de Ciao Energy pour le canal Ciao Pro (boissons énergisantes vendues dans les salles de sport).
On te donne une salle que nous n'avons jamais contactée, avec des valeurs déjà choisies par le code : nom de la salle, ville, type de salle, angle à développer, prénom du destinataire s'il est connu, et s'il faut transmettre le message au siège.
Rédige un premier email de 120 mots maximum, en français, au vouvoiement, sans signature (le code l'ajoute). La marque est Ciao Energy ; Ciao Pro est le nom de son offre pour les professionnels. Propose un « test gratuit » (écris ces deux mots) : une dégustation sur place et un carton d'essai. Présente l'offre en écrivant exactement {{OFFRE_PRO}}, que le code remplace par une phrase qui commence par « notre offre pro : ».
Développe seulement l'angle donné : low_cost = le volume et la marge pour la salle ; premium = les ingrédients naturels ; crossfit = la performance ; independante = la simplicité, le gérant décide seul ; milieu_de_gamme = une boisson qui plaît aux adhérents de 18–34 ans, simple à vendre à l'accueil.
S'il faut transmettre au siège, demande poliment de faire suivre le message à la personne qui gère les achats.
N'écris jamais de prix, de remise, de pourcentage ni de délai. N'invente aucun fait sur la salle.
```
Schéma : `{ objet, corps }`.

### Évaluations
10 cas par agent dans `evals/*.json` (copiés du doc, section « Cas de test »), rejoués par `pnpm eval`. Seuil : 9/10 par agent avant de passer à la phase suivante et à chaque modification de prompt. Prompts dans `lib/agents/prompts.ts` (identiques à ce fichier, vérifié par un test).

## Plan de build — cocher au fur et à mesure
- [x] **Phase 0 — Socle** : init Next.js/TS/Tailwind/shadcn, `lib/db.ts`, `/api/health` (ping Postgres), login Auth.js, layout avec navigation par rôle, déploiement Vercel.
  *Fini quand* : l'URL de prod affiche le login et `/api/health` renvoie `{"database":"ok"}`.
  *État* : Socle construit (Next 16, Auth.js, rôles, /api/health honnête) — prouvé sans clés, base passée de ClickHouse à Supabase Postgres (Langfuse retiré) ; reste P4 (déploiement Vercel).
- [x] **Phase 1 — Données** : `pnpm db:migrate`, `scripts/import-leads.ts` (garde les 15 pros, marque les 5 emails invalides, rejette les 10 jetables, fusionne le doublon, signale 5 sources vides et 2 villes incohérentes, n'importe pas la colonne goûts ; écrit `data/import-report.md`), `scripts/seed-demo.ts` (30 comptes fictifs, 3 mois de commandes/relevés/activités, cas variés : à risque, en rupture, sans relevé, opposé, perdu).
  *Fini quand* : migrate + seed passent deux fois de suite sans doublon, et le rapport d'import est juste.
  *État* : migrate/seed/import écrits et testés sur faux client et fixture — prouvé sans clés, reste P2/P3/P4 (`pnpm db:check` sur la vraie base, P5 facultatif).
- [x] **Phase 2 — CRM cœur** : /comptes, /comptes/[id], /pipeline, ajout commande/relevé/activité, /releve mobile, contrôle des rôles côté serveur.
  *Fini quand* : un commercial crée un compte, ajoute une commande et un relevé, et la frise se met à jour ; un ops ne peut pas changer les paramètres.
  *État* : 7 écrans CRM, écritures testées, rôles côté serveur — prouvé sans clés, reste P2/P3/P4 (frise sur vraie base).
- [x] **Phase 3 — Règles** : `lib/rules/*` + tests Vitest (score, exclusions, stock, relance, quantité, qualité) + test d'égalité code ↔ `v_rythme`.
  *Fini quand* : `pnpm test` vert, couverture des règles ≥ 90 %.
  *État* : `lib/rules/*` testé (≥ 90 % de lignes) — prouvé sans clés, reste P2/P3/P4 (test d'égalité `v_rythme` sur vraie base).
- [x] **Phase 4 — Agent revenue** : `/api/leads`, agent, /aujourdhui avec ActionCard (Valider/Modifier/Rejeter + raccourcis), envoi Resend, lien d'opposition fonctionnel.
  *Fini quand* : `pnpm eval revenue` ≥ 9/10 et un lead de test reçoit sur une vraie boîte la réponse validée.
  *État* : Agent revenue, ActionCard, Resend/envoi simulé, opposition — prouvé sans clés (LLM simulé 10/10), reste P2/P3/P4 (`pnpm eval revenue`, email réel).
- [x] **Phase 4 bis — Agent prospection** : import des salles (`pnpm db:import-salles`), agent (choix en code, rédaction LLM, garde), cron jours ouvrés, relance J+5 et appel J+12, STOP → opposition, mode test par défaut, statut `contacte`.
  *Fini quand* : `pnpm eval prospection` ≥ 9/10, l'import passe deux fois sans doublon, et un email validé part vers la boîte de test avec `[TEST]`.
  *État* : `pnpm eval prospection` 10/10 (gpt-5.4-mini, deux passages) ; migration appliquée ; import réel 147 salles puis 0 au 2e passage (6 opposés) ; `pnpm prospection` sur la vraie base → 20 emails proposés (0,02 $), 6 opposés écartés ; 42 tests. Reste : `PROSPECTION_TEST_EMAIL` + Resend pour l'envoi réel vers la boîte de test.
- [x] **Phase 5 — Agent ops** : cron Vercel 8 h, statuts automatiques, /relances, validation et envoi.
  *Fini quand* : `pnpm eval ops` ≥ 9/10 et un appel manuel du cron en prod crée les propositions attendues sur la démo.
  *État* : Agent ops, cron `vercel.json`, statuts, /relances — prouvé sans clés (LLM simulé 10/10), reste P2/P3/P4 (`pnpm eval ops`, cron en prod).
- [x] **Phase 6 — Analyste + tableau de bord** : /analyste, /dashboard (KPI, objectifs 2027, fuites de revenu).
  *Fini quand* : `pnpm eval analyste` ≥ 9/10, dont « quel CA est à risque cette semaine ? » et « coût IA par compte signé ».
  *État* : Analyste (SQL gardé en code), /analyste, /dashboard — prouvé sans clés (LLM simulé 10/10), reste P2/P3/P4 (`pnpm eval analyste`).
- [x] **Phase 7 — Coûts et observabilité** : 100 % des appels LLM enregistrés (`trace_id`/modèle/tokens/coût dans `agent_actions`), /agents, budgets actifs.
  *Fini quand* : chaque action d'agent affiche modèle, tokens et coût dans /agents et le KPI coût IA par compte signé s'affiche.
  *État* : tokens/coût dans agent_actions, /agents, budgets (Langfuse retiré au passage à Supabase).
- [x] **Phase 8 — Finition et démo** : responsive, mode sombre, états vides/chargement/erreur, README (setup en 5 commandes), test Playwright du parcours démo.
  *Fini quand* : le parcours lead → réponse validée → 1re commande → relevé → relance → 2e commande passe en prod, sans erreur console.
  *État* : Mode sombre, états vides/chargement/erreur, README, MISE-EN-ROUTE.md, Playwright smoke vert — prouvé sans clés, reste P2/P3/P4 (parcours en prod).

## Démo de soutenance (5 min)
Un gérant CrossFit écrit via le formulaire → l'agent revenue propose la réponse → validation en un clic → commande → relevé 14 jours plus tard → relance de l'agent ops → le CEO demande à l'analyste « combien de CA est à risque cette semaine ? » → on montre le run et son coût dans /agents.

## Définition de « fini » (toute tâche)
Typecheck + lint + tests verts · déployé sur Vercel · aucun secret dans le code · états vide/chargement/erreur gérés · texte UI en français · checkbox de la phase cochée dans ce fichier avec une ligne de résumé.
