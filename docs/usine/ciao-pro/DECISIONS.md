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
