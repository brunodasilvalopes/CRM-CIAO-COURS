# Décisions — Ciao Pro

Toutes les décisions ci-dessous sont **décidées par Claude en autonomie, à revoir avec Bruno**, sauf mention contraire.

## Reprises du plan (J1)
1. `schema.sql` déplacé vers `clickhouse/schema.sql` (`git mv`), comme le prévoit la structure du `CLAUDE.md`.
2. Mot de passe de l'utilisateur `analyste` : `CHANGER_MOI` est remplacé au `pnpm db:migrate` par
   `CLICKHOUSE_READONLY_PASSWORD` (obligatoire, échappé). `CREATE USER IF NOT EXISTS` ne change pas le mot de passe d'un
   utilisateur existant : pour le changer, le faire à la main dans la console ClickHouse.
3. 4 utilisateurs de démo fictifs (`commercial|ops|direction|admin@example.com`, mot de passe `demo`) **uniquement hors
   production** et seulement si `TEAM_USERS_JSON` est absent. En production sans `TEAM_USERS_JSON` (ou s'il est
   invalide, même en dev) : aucun utilisateur, formulaire désactivé, message clair.
4. Envoi email simulé sans `RESEND_API_KEY` (J3).
5. Cron Vercel à 7 h UTC (8 h Paris l'hiver, 9 h l'été) (J4).
6. Pas de vérification web de la doc Langfuse : implémentation d'après les types installés (J3). `/api/health` interroge
   `<LANGFUSE_BASE_URL ou https://cloud.langfuse.com>/api/public/health`.
7. **« Ville incohérente » à l'import** : ville connue d'une table de ~35 grandes villes (`lib/rules/quality.ts`) dont
   le code postal ne commence pas par le bon préfixe de département, ou code postal mal formé. Une ville hors table
   n'est pas jugée.
8. `v_comptes` fixe les seuils A/B en dur (70/40) alors que `score_seuils` est réglable : l'écran (code) et l'analyste
   (vue) peuvent diverger si l'admin change les seuils. Laissé tel quel (le DDL fait foi).
9. Opposition en deux temps (page de confirmation puis POST) (J3).
10. Jours comptés en dates calendaires Europe/Paris, comme `v_rythme` (J2).
11. Si `cas-de-test.md` absent : cas d'éval écrits par Claude d'après le `CLAUDE.md` (J3).

## Prises au J1
12. **Versions installées** : Next.js 16.5.1 (App Router, Turbopack), React 19.3.1, next-auth 5.0.0-beta.32,
    @clickhouse/client 1.25.0, zod 4.6.7, bcryptjs 3.0.3, vitest 5.1.2, tsx 4.23, Tailwind 4.3.3, shadcn 4.24.1
    (style `base-nova`, utilitaire `cn` du paquet `cn` de shadcn). Next ≥ 16 → `proxy.ts` (pas `middleware.ts`).
13. `cacheComponents` et `partialPrefetching` (activés par défaut par create-next-app 16.5) sont **désactivés** :
    toutes les pages de l'app dépendent de la session et de la base, le rendu dynamique classique est plus simple.
14. Polices système (pas de `next/font/google`) : le build ne dépend pas du réseau.
15. `pnpm typecheck` = `next typegen && tsc --noEmit` (les types `PageProps`/`LayoutProps` sont générés par Next).
16. **Import CSV** : le vrai fichier n'est pas disponible, les colonnes sont reconnues par alias (en-têtes normalisés :
    `nom_lieu|nom|etablissement…`, `email|mail…`, `ville`, `code_postal|cp`, `segment|type`, `source|origine`,
    `responsable`, `date_entree|date…`) ; séparateur `,` ou `;` détecté. Lecture des chiffres
    « 15 / 5 / 10 / 1 / 5 / 2 » : 15 pros gardés (email valide, non jetable, dédoublonnés) ; 5 emails invalides
    **marqués dans le rapport et non importés** ; 10 jetables rejetés ; 1 doublon fusionné dans la première ligne
    (champs vides complétés) ; 5 sources vides parmi les gardés, signalées et mises à `import_csv` ; 2 villes
    incohérentes parmi les gardés, signalées. Segment `particulier` → écarté (compté à part). La colonne des goûts n'est
    jamais lue. Un email déjà présent en base (contacts) n'est pas réimporté (pas d'écrasement).
17. **Seed** : n'insère que les lignes dont l'id déterministe (UUID v5, espace de noms fixe `lib/uuid.ts`) est absent,
    pour **toutes** les tables (pas seulement les événements) : relancer le seed ne crée aucun doublon et n'écrase pas les
    modifications faites dans l'app sur les comptes de démo. Contrepartie : une ligne de démo supprimée (is_deleted)
    réapparaît au seed suivant. Scores à 0 au seed (calculés par les règles au J2).
18. `insertVersion`/`insertEvent` exigent la **ligne complète** (toutes les colonnes métier, aucune colonne système) et
    refusent toute colonne inconnue ; `version` est `Date.now()` rendu strictement croissant dans le processus.
19. Les scripts chargent `.env.local` s'il existe (`process.loadEnvFile`) ; le journal interne du client ClickHouse est
    coupé, les erreurs sont rapportées en une ligne, code de sortie 1, sans trace de pile.
20. `pnpm db:migrate` se connecte à la base `default` (la base `ciao_pro` n'existe pas au premier passage ; tout le DDL
    est qualifié `ciao_pro.`). Les autres accès utilisent `CLICKHOUSE_DATABASE` (défaut `ciao_pro`).
21. Les 10 écrans du menu + `/comptes/[id]` existent dès J1 en « écran en construction » pour que la navigation par
    rôle soit testable ; `loading.tsx`/`error.tsx` partagés au niveau du groupe `(app)`.
22. Menu par rôle (`lib/roles.ts`) : ops ne voit pas `/parametres` ; `parametres:modifier` réservé à `admin`
    (la direction voit l'écran en lecture). Accueil : commercial → `/aujourdhui`, ops → `/relances`,
    direction → `/dashboard`, admin → `/parametres`.
23. `/api/health` ne s'appuie pas sur `/ping` de ClickHouse (qui ne vérifie ni identifiant, ni mot de passe, ni
    base) : `ping()` exécute `SELECT 1` authentifié sur la base configurée. Décidé par Claude en autonomie, à revoir
    avec Bruno.
24. Le contrôle des rôles par page (un ops qui tape `/parametres` obtient 200 au J1) reste au jalon CRM cœur
    (phase 2), comme prévu : au J1 ces pages sont vides. Décidé par Claude en autonomie, à revoir avec Bruno.

## Prises au J2 (décidées par Claude en autonomie, à revoir avec Bruno)
25. **Relevés incohérents** : deux relevés consécutifs le même jour (Paris) sont incohérents si le stock du second ≠
    stock du premier − canettes vendues du second. Le contrôle porte sur tout l'historique du compte ; un compte en
    alerte n'a ni jours de stock ni date de relance (la vue `v_rythme`, elle, calcule : ces comptes sont exclus du
    test d'égalité).
26. **Relevé périmé** : si le dernier relevé est antérieur à la dernière livraison, `computeRythme` garde la formule
    de `v_rythme` (pour l'égalité), mais `planRelance` n'en tire aucune relance stock (stock d'avant livraison) et
    passe à la règle « suivi sans relevé ». `v_relances` (SQL) peut donc proposer une relance stock que le code ne
    propose pas : le code fait foi.
27. **Suivi sans relevé** : jours calendaires (Paris) depuis la livraison ≥ `suivi_sans_releve_jours`, puis tous les
    N jours après le dernier suivi (activité appel, visite ou email postérieure à la livraison). `v_relances` compte
    des tranches de 24 h (`now64() - INTERVAL`) : écart possible de quelques heures.
28. **Statut à risque** : ≥ `seuil_a_risque_jours` jours calendaires depuis la dernière commande. Une nouvelle
    commande fait repasser `a_risque` en `recommande`/`premiere_commande`. `perdu` n'est jamais modifié
    automatiquement ; en sortir efface `raison_perte`. Les statuts automatiques sont appliqués à chaque commande
    saisie (le job du cron 8 h arrive avec l'agent ops, J3).
29. **Score** : `exclusivite` nulle = « pas d'exclusivité » (10 points), conformément au DDL (« sinon NULL ») ;
    « nous a écrit » = un lead rattaché ou source `formulaire`/`email` ; « récent » = moins de 7 jours calendaires ;
    « parrainage » = source `parrainage` ou `parraine_par` renseigné. Le score est recalculé en code à chaque
    lecture et réécrit en base (score_profil, score_signaux) à la création et à chaque commande.
30. **Commande** : montant = canettes × `prix_pro_ht` quelle que soit l'offre (pas de grille par offre dans la spec) ;
    « commandée le » et « livrée le » ne peuvent pas être dans le futur, la livraison ne précède pas la commande ; une
    date choisie vaut midi à Paris (ou maintenant si c'est aujourd'hui).
31. **Doublon de compte** à la création : même nom + ville normalisés → refus 409 (règle de qualité du CLAUDE.md).
32. **Kanban et modale** : glisser-déposer HTML5 natif et `<dialog>` natif (pas de composant shadcn ajouté : aucun
    téléchargement de code tiers). Les droits suivent `lib/roles.ts` : `perdu` réservé à commercial et admin.
33. **Accès aux écrans** : `canSee(role, chemin)` reprend les rôles du menu ; un écran interdit affiche « Accès
    refusé » (HTTP 200) et la logique d'écriture refuse de toute façon (403). `/parametres` : lecture seule pour la
    direction, invisible pour ops et commercial.
34. **Historique des paramètres** : seule requête qui lit toutes les versions sans `FINAL`, marquée `allVersions`
    dans `lib/queries.ts` (le test « FINAL obligatoire » l'exclut nommément).
35. **Relances** : calculées en code pour tous les clients (toutes commandes et relevés chargés en une fois : adapté
    au volume de la démo, à paginer au-delà de quelques milliers de relevés). La validation d'une relance proposée
    arrive avec l'agent ops (J3).
36. **Relevés incohérents** (décidé par Claude en autonomie, à revoir avec Bruno) : seule la journée du **dernier
    relevé** est contrôlée. `releves` est en ajout seul et aucun écran ne corrige un relevé : contrôler tout
    l'historique bloquait un compte en « alerte » pour toujours après une seule faute de saisie. Le premier relevé
    propre d'un autre jour lève l'alerte (le calcul ne lit que les deux derniers relevés, comme v_rythme).
37. **Sans « livrée le »** : un relevé sans aucune livraison datée donne `sans_reference` (comme v_rythme) ; la fiche
    l'explique désormais au lieu d'afficher « Rien à faire pour l'instant ».
38. **Écran interdit au rôle** : la page répond 200 avec « Accès refusé » (pas 403). Les écritures, elles, renvoient
    403 dans la logique. Next 16 n'émet un vrai 403 de page qu'avec `forbidden()` sous l'option expérimentale
    `authInterrupts` : non activée (risque de régression pour un gain de confort) ; à revoir au J4.

## Prises au J3 (décidées par Claude en autonomie, à revoir avec Bruno)
39. **`POST /api/leads` public** (formulaire du site) : pas de session exigée ; l'abus est borné par la validation
    (email valide, message ≤ 5 000 caractères), le filtre des jetables et les budgets IA run/jour. Le collage d'un email
    dans `/leads` passe, lui, par une server action qui exige une session et le droit `leads:attribuer`.
40. **Versions installées** : `ai` 7.1.3, `@ai-sdk/anthropic` 4.0.118, `@langfuse/otel` 6.2.0,
    `@opentelemetry/sdk-trace-base` 2.12 (+ `core` 2.12, `exporter-trace-otlp-http`/`otlp-exporter-base` 0.223,
    `api` 1.9.1, alignés sur les dépendances paires de `@langfuse/otel`). Paquets npm du registre, prévus par la stack du
    CLAUDE.md (pas de `vet-repo` : ce n'est ni un skill, ni un plugin, ni un script d'installation).
41. **Traçage** : pas de télémétrie intégrée du AI SDK 7 (elle passe désormais par des « intégrations » à enregistrer,
    paquet séparé non installé) ; à la place, un span OpenTelemetry « generation » par appel, ouvert par
    `lib/langfuse.ts` avec les attributs `langfuse.*` / `gen_ai.*` (noms tirés des types de `@langfuse/core`), export
    `immediate` + `forceFlush` (serverless). Non vérifié contre un vrai Langfuse (P3).
42. **Tarifs** (`lib/agents/pricing.ts`) : haiku-5-5 = 1 $/5 $ par million de tokens, sonnet-5-5 = 3 $/15 $ —
    hypothèses à confirmer (P3) ; un modèle inconnu prend le tarif le plus cher (budget prudent).
43. **Budget « par run »** = par appel LLM (un lead = un appel ; le cron ops fait un appel par compte et cumule ses
    coûts dans le budget du jour au fil du run).
44. **Garde anti-prix** (regex en code, sur le texte écrit par le LLM avant remplacement des `{{…}}`) : revenue refuse
    `€`, « euros », montant décimal, `%`, « remise/réduction/rabais/promo », délai chiffré (`N jours/semaines/heures`) ;
    ops refuse les mêmes prix/remises et `N cartons` (seul `{{QUANTITE}}`), « 5 jours de stock » est permis ; ops
    refuse aussi un message de plus de 80 mots, une relance stock sans `{{QUANTITE}}` et un suivi qui en contient un.
    Toute violation → action `alerte` avec le brouillon refusé (le coût de l'appel est quand même enregistré).
45. **Un appel LLM fait toujours une ligne `agent_actions`** (règle 8 : coût tracé) : un lead classé spam ou exclu par
    l'IA donne une `alerte` à confirmer (l'humain voit le classement), pas un silence.
46. **Signal d'exclusion prioritaire** : si l'IA dit `exclusion_detectee = mineurs` (ou `exclusivite`), le compte est
    exclu même si le champ extrait le contredit (`mineurs = false`) — en cas de doute, aucun brouillon commercial.
47. **Upsert d'un compte existant par l'agent** : il ne complète que les champs vides/inconnus (ville, segment
    `autre`, point de vente `inconnu`, adhérents, mineurs, exclusivité), jamais ce qu'un humain a saisi.
48. **Attribution « round-robin »** : le commercial qui a le moins de leads attribués (égalité → ordre alphabétique) ;
    un compte déjà attribué garde son responsable.
49. **Particulier** : pas de fiche compte ni de contact (aucune donnée inutile) ; la réponse est proposée sans
    destinataire (à copier à la main) car le lien d'opposition exige un contact.
50. **`{{LIEN_APPEL}}`** : variable facultative `LIEN_APPEL` (lien d'agenda) ; sinon « une simple réponse à ce message
    avec vos disponibilités ».
51. **Validation** : `validee` est écrit avant l'envoi ; Resend OK → `envoyee` ; envoi simulé → reste `validee` ;
    échec Resend → `erreur`. Le contact est revérifié juste avant l'envoi (opposé entre-temps → 409, rien ne part).
    Un humain peut modifier objet et corps ; son texte n'est pas soumis à la garde anti-prix (c'est le « oui humain »).
    Valider une alerte = « vu ». Un verrou en mémoire empêche deux envois simultanés sur la même instance ; entre deux
    instances serverless, la protection repose sur le statut relu (pas de transaction dans ClickHouse) : risque
    résiduel de double envoi sur deux clics simultanés, faible.
52. **Après envoi** : revenue → `premiere_reponse_at` du lead, activité `email`, statut `offre_envoyee` si l'offre
    était incluse et le compte `nouveau`/`qualifie` ; ops → activité `email` avec prochaine action dans
    `suivi_sans_releve_jours` jours.
53. **Lien d'opposition** : jeton `<contact_id>.<HMAC-SHA256(AUTH_SECRET, "opposition:"+contact_id)>`, sans
    expiration ; en production sans `AUTH_SECRET`, aucun email ne peut être validé (503 explicite).
54. **Cas d'évaluation** : P1 non levé → 10 cas par agent écrits par Claude d'après le CLAUDE.md (`evals/*.json`,
    tout fictif) ; chaque cas rejoue la séquence complète sur une base en mémoire (`tests/helpers/memory-client.ts`).
    Pas de dataset Langfuse ni de prompt management (repli `lib/agents/prompts.ts`, testé identique au CLAUDE.md).
55. **Pas de relance reproposée chaque matin** : une relance stock déjà traitée (validée, envoyée ou rejetée) n'est
    reproposée qu'après un nouveau relevé ou une nouvelle livraison ; un suivi sans relevé traité ne revient qu'après
    `suivi_sans_releve_jours` jours. Une action en `erreur` est reproposée. Le cron Vercel est limité à 60 s
    (`maxDuration`), compatible avec le plan gratuit.
56. **Lead public et compte existant** (relecture adverse J3) : `/api/leads` est public et le rattachement (email
    d'un contact, ou nom + ville) se fait sur la seule parole de l'expéditeur. L'agent revenue ne modifie donc
    jamais un compte existant (ni champ, ni exclusion, ni score) et n'y ajoute aucun contact : les différences
    extraites vont dans `payload.champs_proposes` (à reporter à la main), une exclusion annoncée donne une alerte
    « à vérifier » sans brouillon, et le contact d'un expéditeur inconnu (`payload.contact_a_creer`) n'est créé
    qu'au « Valider » humain (409 si cette adresse s'est opposée). Un nouveau compte reste créé par l'agent.
    Décidé par Claude en autonomie, à revoir avec Bruno.
57. **Garde anti-prix élargie** : nombres en chiffres ou en lettres (« trois », « quarante-huit »), unités abrégées
    (« 48h », « 3 j », « hrs », « mois ») ; ops refuse aussi packs, palettes, caisses, canettes, lots en dur. Faux
    positifs acceptés (ex. « rappel à 10h » → alerte) : en cas de doute, l'humain rédige. Décidé par Claude en
    autonomie, à revoir avec Bruno.
58. **Alertes globales de l'agent ops** (budget du jour, IA absente) : une seule par passage du cron, listant les
    comptes, et pas de nouvelle tant que la précédente est `proposee` (`payload.code`).
59. **Coût d'un appel en échec** : l'usage porté par l'erreur du AI SDK (`NoObjectGeneratedError.usage`) et la trace
    Langfuse sont écrits dans l'alerte, donc comptés dans le budget du jour ; l'estimation avant l'appel inclut le
    schéma JSON de sortie.

## J4 — analyste, tableau de bord, agents, finition
60. **Boucle de l'analyste menée par le code** : à chaque étape (8 au plus), un appel en sortie structurée Zod
    `{action, sql, reponse, graphique}` ; le code exécute l'outil et renvoie le résultat au modèle. Pas les « tools »
    du AI SDK : même LLM injectable que revenue/ops, donc testable sans clé. Chaque étape = une génération Langfuse ;
    `trace_id` = la première, toutes dans `payload.traces`.
61. **Garde SQL** (`lib/agents/tools.ts`) en plus des droits de l'utilisateur `analyste` : commentaires refusés,
    `EXTRACT(… FROM …)` accepté depuis la correction J4 (voir 73 ; le prompt conseille toujours `toYear()`, `dateDiff()`),
    `FINAL` exigé sur `commandes`, `agent_actions`, `parametres`, `leads_entrants`, `x IN table` contrôlé. Un `LIMIT`
    existant est gardé tel quel, mais le code ne garde jamais plus de 200 lignes. Le délai de 10 s est appliqué par le
    code (et par `max_execution_time` de l'utilisateur).
62. **Tableau de l'analyste** = vrai résultat de sa dernière requête réussie (jamais recopié par le modèle) ;
    graphique gardé seulement si x et y sont des colonnes de ce tableau et y numérique.
63. **Run analyste** écrit dans `agent_actions` en `reponse_analyste`, statut `envoyee` (réponse affichée ; ni email,
    ni prix : pas de `proposee`, donc rien dans /aujourdhui), `erreur` si l'appel échoue. Sans clé, sans base lecture
    seule ou budget dépassé avant le premier appel : message direct (503/429), **pas d'action `alerte`** — écart
    assumé avec « au-delà → action alerte », pour ne pas remplir /aujourdhui à chaque question.
64. **Budget de l'analyste** : coût réel cumulé des étapes + estimation de la suivante, comparé à `budget_ia_run_usd` ;
    dépassé en cours de route → réponse marquée incomplète. Avec 0,10 $ et Sonnet (tarif hypothèse), 3 à 4 étapes.
65. **Pas de Recharts ni de next-themes** : petit graphique SVG et script de thème (quelques lignes) — rester minimal,
    aucune dépendance de plus. Seule dépendance ajoutée : `@playwright/test` (prévu par la stack du CLAUDE.md).
66. **Coût IA par compte signé** = somme de `agent_actions.cout_usd` (tous agents, toutes dates) ÷ comptes ayant au
    moins une commande (perdus compris) ; en USD, badge « hypothèse » (tarifs non confirmés).
67. **CA HT à risque** (tableau de bord) = dernière commande des clients `a_risque` + celle des autres clients en
    rupture avant livraison (jours de stock ≤ délai de livraison + sécurité), perdus et opposés exclus.
68. **Objectif 2027** : trimestre du jour à Paris ; avant 2027 → objectif T1 (40), après → T4 ; comptes actifs =
    `v_kpi_semaine.comptes_actifs` (recalcul en code si la vue ne répond pas).
69. **Lien de trace Langfuse** : `<LANGFUSE_BASE_URL>/project/<LANGFUSE_PROJECT_ID>/traces/<trace_id>` (format non
    revérifié sur la doc, web non consulté) ; nouvelle variable facultative `LANGFUSE_PROJECT_ID`, sinon l'id seul.
70. **Latence dans /agents** : mesurée pour l'analyste (`payload.duree_ms`) ; revenue/ops ne l'enregistrent pas (« — »).
71. **Playwright** : Chrome installé sur la machine (`channel: chrome`, aucun téléchargement) ; serveur de production
    local (port 3124) avec un admin de test dont le mot de passe local est en clair dans `playwright.config.ts`
    (jamais utilisé en prod). Contre la prod : `E2E_BASE_URL`, `E2E_EMAIL`, `E2E_PASSWORD`.
72. **Cron** `0 7 * * *` (UTC) : 8 h à Paris en hiver, 9 h en été (Vercel ne gère pas les fuseaux).
73. **Garde SQL de l'analyste, durcie après relecture J4** (décidé par Claude en autonomie, à revoir avec Bruno) :
    tout `$` hors chaîne est refusé (heredocs ClickHouse) ; un nom de CTE ne peut pas être celui d'un objet de la base
    (la portée des CTE n'est pas suivie) ; une référence entre parenthèses doit être une sous-requête ; après une
    sous-requête, alias et liste à virgules sont lus ; `LIMIT n BY` n'est pas un LIMIT principal ; avec UNION /
    INTERSECT / EXCEPT au niveau principal la requête est enveloppée (`SELECT * FROM (…) LIMIT 200`) ; FROM dans
    une fonction (EXTRACT, trim, SUBSTRING) et ARRAY JOIN ne sont plus pris pour des tables.
- J4, correction 2 (décidé par Claude en autonomie, à revoir avec Bruno) : guardSql refuse tout caractère non ASCII
    hors d'une chaîne (guillemets Unicode ‘…’ / “…”, espace insécable) plutôt que d'imiter le lexer ClickHouse ; toute
    virgule du niveau FROM (entre FROM et WHERE/GROUP/ORDER/LIMIT… du même cadre) introduit une référence contrôlée,
    y compris après ON, USING ou SAMPLE ; seule la liste d'un ARRAY JOIN y échappe.
