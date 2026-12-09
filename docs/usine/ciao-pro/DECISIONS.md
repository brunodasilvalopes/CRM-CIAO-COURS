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
