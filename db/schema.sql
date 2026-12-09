-- =====================================================================
-- Ciao Pro — CRM agentique Ciao Energy — schéma Postgres (Supabase)
-- Principe : on ne modifie jamais une ligne en place.
-- Entités qui changent = tables <nom>_versions en ajout seul : une modification insère la ligne
-- complète avec une nouvelle version (Date.now() côté app), une suppression insère is_deleted = 1.
-- La vue <nom> (même nom que l'entité) donne la dernière version non supprimée de chaque ligne :
-- l'app et l'analyste lisent toujours les vues.
-- Événements (releves, activites) = tables simples en ajout seul.
-- Idempotent : IF NOT EXISTS, OR REPLACE, ON CONFLICT DO NOTHING.
-- Prérequis (fait une fois en admin) : schéma ciao_pro appartenant au rôle de l'app (ciao_app),
-- rôle analyste (LOGIN, default_transaction_read_only = on, statement_timeout = 10s).
-- =====================================================================

-- ---------------------------------------------------------------------
-- ENTITÉS VERSIONNÉES
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS ciao_pro.comptes_versions
(
    id                uuid NOT NULL,
    nom               text,
    segment           text,             -- salle_independante | crossfit | franchise | studio | chaine | distributeur_auto | lieu_18_34 | autre
    structure         text,             -- independante | franchise | chaine | societe
    ville             text,
    code_postal       text,
    zone              text,             -- zone de livraison (ex. paris_est)
    adherents_estimes integer,          -- adhérents ou clients par semaine
    public_18_34      boolean,
    mineurs           boolean,          -- accueille surtout des mineurs
    point_de_vente    text,             -- comptoir | frigo | distributeur | aucun | inconnu
    exclusivite       text,             -- marque sous exclusivité, sinon NULL
    prix_revente      numeric(6, 2),    -- prix de revente constaté (€ TTC)
    statut            text NOT NULL,
    raison_perte      text,             -- prix | exclusivite | pas_de_place | pas_de_reponse | ventes_faibles
    exclusion         text,             -- mineurs | exclusivite | pas_de_point_de_vente
    responsable       text,             -- email du membre de l'équipe
    score_profil      smallint NOT NULL DEFAULT 0,  -- /60, calculé en code
    score_signaux     smallint NOT NULL DEFAULT 0,  -- /40, calculé en code
    source            text,             -- formulaire | email | import_csv | prospection | parrainage | salon
    parraine_par      uuid,
    created_at        timestamptz,
    updated_at        timestamptz,
    modifie_par       text,             -- email humain ou 'agent:revenue' / 'agent:ops' / 'system'
    version           bigint NOT NULL,
    is_deleted        smallint NOT NULL DEFAULT 0,
    PRIMARY KEY (id, version),
    CONSTRAINT statut_valide CHECK (statut IN ('nouveau', 'contacte', 'qualifie', 'offre_envoyee', 'premiere_commande', 'recommande', 'a_risque', 'perdu'))
);

-- Statut `contacte` (agent prospection) : la contrainte est reposée pour les bases créées avant son ajout.
ALTER TABLE ciao_pro.comptes_versions DROP CONSTRAINT IF EXISTS statut_valide;
ALTER TABLE ciao_pro.comptes_versions ADD CONSTRAINT statut_valide
    CHECK (statut IN ('nouveau', 'contacte', 'qualifie', 'offre_envoyee', 'premiere_commande', 'recommande', 'a_risque', 'perdu'));

CREATE TABLE IF NOT EXISTS ciao_pro.contacts_versions
(
    id               uuid NOT NULL,
    compte_id        uuid NOT NULL,
    prenom           text,
    nom              text,
    role             text,              -- gerant | acheteur | commercial | coach | autre
    email            text,
    telephone        text,
    principal        boolean NOT NULL DEFAULT false,
    opposition       boolean NOT NULL DEFAULT false,  -- opposé à la prospection
    opposition_at    timestamptz,
    opposition_canal text,              -- lien_email | telephone | formulaire | oral | email_stop | registre
    created_at       timestamptz,
    version          bigint NOT NULL,
    is_deleted       smallint NOT NULL DEFAULT 0,
    PRIMARY KEY (id, version)
);

CREATE TABLE IF NOT EXISTS ciao_pro.leads_entrants_versions
(
    id                  uuid NOT NULL,
    recu_at             timestamptz NOT NULL,
    canal               text,           -- formulaire | email | telephone | autre
    expediteur_email    text,
    expediteur_nom      text,
    contenu             text,           -- à purger après 12 mois
    categorie           text NOT NULL DEFAULT 'a_classer', -- salle | distributeur_auto | autre_pro | particulier | spam | a_classer
    compte_id           uuid,
    responsable         text,
    premiere_reponse_at timestamptz,
    version             bigint NOT NULL,
    is_deleted          smallint NOT NULL DEFAULT 0,
    PRIMARY KEY (id, version)
);

CREATE TABLE IF NOT EXISTS ciao_pro.commandes_versions
(
    id          uuid NOT NULL,
    compte_id   uuid NOT NULL,
    commande_at timestamptz NOT NULL,
    cartons     integer NOT NULL,
    canettes    integer NOT NULL,       -- cartons × canettes_par_carton
    montant_ht  numeric(10, 2) NOT NULL,
    offre       text,                   -- grille_pro | essai | parrainage | prix_public
    livree_at   timestamptz,
    version     bigint NOT NULL,
    is_deleted  smallint NOT NULL DEFAULT 0,
    PRIMARY KEY (id, version)
);

CREATE TABLE IF NOT EXISTS ciao_pro.agent_actions_versions
(
    id          uuid NOT NULL,
    agent       text NOT NULL,          -- revenue | ops | analyste | prospection
    trace_id    text,                   -- identifiant de l'appel LLM (généré par l'app)
    compte_id   uuid,
    lead_id     uuid,
    type        text NOT NULL,          -- email_reponse | email_relance | appel_suivi | alerte | reponse_analyste | email_prospection | relance_prospection | appel_prospection
    payload     text,                   -- JSON : brouillon, champs extraits, quantité, raisons
    statut      text NOT NULL,          -- proposee | validee | rejetee | envoyee | erreur
    decide_par  text,
    created_at  timestamptz NOT NULL,
    decided_at  timestamptz,
    modele      text,
    tokens_in   integer NOT NULL DEFAULT 0,
    tokens_out  integer NOT NULL DEFAULT 0,
    cout_usd    double precision NOT NULL DEFAULT 0,
    version     bigint NOT NULL,
    is_deleted  smallint NOT NULL DEFAULT 0,
    PRIMARY KEY (id, version)
);

-- Fiche « salle » importée par scripts/import-salles.ts (agent prospection) : une ligne par compte prospecté,
-- avec la source de chaque information (colonne sources, JSON { champ: source }).
CREATE TABLE IF NOT EXISTS ciao_pro.salles_versions
(
    compte_id        uuid NOT NULL,
    ref              text NOT NULL,     -- identifiant de la salle dans le fichier source (ex. S523)
    chaine           text,              -- enseigne, NULL si indépendante
    type_salle       text,              -- low_cost | milieu_de_gamme | premium | crossfit | independante
    decideur         text,              -- siege (achats centralisés) | gerant
    adresse          text,
    telephone        text,
    email            text,              -- email propre de la salle (lu sur son site, jamais deviné)
    site_web         text,
    dirigeant        text,              -- tel qu'au registre (ex. « NOM (Gérant) »)
    entreprise       text,
    siren            text,
    id_data_es       text,              -- numéro d'installation Data ES
    surface_m2       integer,
    sources          text,              -- JSON { champ: source }
    collecte_at      date,
    version          bigint NOT NULL,
    is_deleted       smallint NOT NULL DEFAULT 0,
    PRIMARY KEY (compte_id, version)
);

CREATE TABLE IF NOT EXISTS ciao_pro.parametres_versions
(
    cle         text NOT NULL,
    valeur      text NOT NULL,          -- texte ou JSON
    hypothese   boolean NOT NULL DEFAULT true,  -- true tant que non validé par le CEO
    modifie_par text,
    updated_at  timestamptz,
    version     bigint NOT NULL,
    PRIMARY KEY (cle, version)
);

-- ---------------------------------------------------------------------
-- ÉVÉNEMENTS (ajout seul)
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS ciao_pro.releves
(
    id               uuid PRIMARY KEY,
    compte_id        uuid NOT NULL,
    releve_at        timestamptz NOT NULL,
    canettes_vendues integer NOT NULL,  -- vendues depuis le relevé précédent (ou depuis la livraison)
    stock_restant    integer NOT NULL,
    gout_top         text,              -- pomme_rhubarbe | coco_citron_vert | kiwi_concombre | peche_blanche | abricot_framboise | double_litchi
    saisi_par        text
);

CREATE TABLE IF NOT EXISTS ciao_pro.activites
(
    id               uuid PRIMARY KEY,
    compte_id        uuid NOT NULL,
    at               timestamptz NOT NULL,
    type             text NOT NULL,     -- appel | email | visite | note | changement_statut
    resultat         text,
    prochaine_action text,
    prochaine_at     timestamptz,
    auteur           text               -- email humain ou 'agent:…'
);

CREATE INDEX IF NOT EXISTS releves_compte_idx ON ciao_pro.releves (compte_id, releve_at);
CREATE INDEX IF NOT EXISTS activites_compte_idx ON ciao_pro.activites (compte_id, at);

-- ---------------------------------------------------------------------
-- PARAMÈTRES PAR DÉFAUT (hypothèses, modifiables dans l'écran Paramètres ; version 1, remplacée par toute saisie)
-- ---------------------------------------------------------------------

INSERT INTO ciao_pro.parametres_versions (cle, valeur, hypothese, modifie_par, updated_at, version) VALUES
    ('prix_pro_ht',               '1.00', true, 'seed', now(), 1),
    ('canettes_par_carton',       '24',   false, 'seed', now(), 1),
    ('minimum_commande_cartons',  '2',    true, 'seed', now(), 1),
    ('delai_livraison_jours',     '3',    true, 'seed', now(), 1),
    ('securite_jours',            '3',    false, 'seed', now(), 1),
    ('couverture_cible_jours',    '21',   true, 'seed', now(), 1),
    ('suivi_sans_releve_jours',   '14',   false, 'seed', now(), 1),
    ('seuil_a_risque_jours',      '45',   false, 'seed', now(), 1),
    ('budget_ia_jour_usd',        '2.00', false, 'seed', now(), 1),
    ('budget_ia_run_usd',         '0.10', false, 'seed', now(), 1),
    ('score_poids', '{"point_de_vente":20,"public_18_34":15,"sans_exclusivite":10,"plus_300":10,"segment_prioritaire":5,"deja_achete":15,"nous_a_ecrit":10,"recent_7j":10,"recommande":5}', true, 'seed', now(), 1),
    ('score_seuils', '{"A":70,"B":40}', true, 'seed', now(), 1),
    ('prospection_max_jour',      '20',   false, 'seed', now(), 1),
    ('prospection_relance_jours', '5',    false, 'seed', now(), 1),
    ('prospection_appel_jours',   '12',   false, 'seed', now(), 1),
    ('prospection_chaines_centralisees', '["Basic-Fit","Neoness","CMG Sports Club"]', true, 'seed', now(), 1)
ON CONFLICT (cle, version) DO NOTHING;

-- ---------------------------------------------------------------------
-- VUES « DERNIÈRE VERSION » (même nom que l'entité)
-- ---------------------------------------------------------------------

CREATE OR REPLACE VIEW ciao_pro.comptes AS
SELECT * FROM (SELECT DISTINCT ON (id) * FROM ciao_pro.comptes_versions ORDER BY id, version DESC) AS t
WHERE is_deleted = 0;

CREATE OR REPLACE VIEW ciao_pro.contacts AS
SELECT * FROM (SELECT DISTINCT ON (id) * FROM ciao_pro.contacts_versions ORDER BY id, version DESC) AS t
WHERE is_deleted = 0;

CREATE OR REPLACE VIEW ciao_pro.leads_entrants AS
SELECT * FROM (SELECT DISTINCT ON (id) * FROM ciao_pro.leads_entrants_versions ORDER BY id, version DESC) AS t
WHERE is_deleted = 0;

CREATE OR REPLACE VIEW ciao_pro.commandes AS
SELECT * FROM (SELECT DISTINCT ON (id) * FROM ciao_pro.commandes_versions ORDER BY id, version DESC) AS t
WHERE is_deleted = 0;

CREATE OR REPLACE VIEW ciao_pro.agent_actions AS
SELECT * FROM (SELECT DISTINCT ON (id) * FROM ciao_pro.agent_actions_versions ORDER BY id, version DESC) AS t
WHERE is_deleted = 0;

CREATE OR REPLACE VIEW ciao_pro.salles AS
SELECT * FROM (SELECT DISTINCT ON (compte_id) * FROM ciao_pro.salles_versions ORDER BY compte_id, version DESC) AS t
WHERE is_deleted = 0;

CREATE OR REPLACE VIEW ciao_pro.parametres AS
SELECT DISTINCT ON (cle) * FROM ciao_pro.parametres_versions ORDER BY cle, version DESC;

-- ---------------------------------------------------------------------
-- VUES MÉTIER (dates calendaires à Paris)
-- ---------------------------------------------------------------------

-- Dernier état de chaque compte + score + classe
CREATE OR REPLACE VIEW ciao_pro.v_comptes AS
SELECT
    c.*,
    (c.score_profil + c.score_signaux)::integer AS score,
    CASE WHEN c.score_profil + c.score_signaux >= 70 THEN 'A'
         WHEN c.score_profil + c.score_signaux >= 40 THEN 'B'
         ELSE 'C' END AS classe
FROM ciao_pro.comptes AS c;

-- Rythme de vente, jours de stock, date de relance (même formule que lib/rules/stock.ts)
CREATE OR REPLACE VIEW ciao_pro.v_rythme AS
WITH
    p AS
    (
        SELECT
            (SELECT valeur::integer FROM ciao_pro.parametres WHERE cle = 'delai_livraison_jours') AS delai,
            (SELECT valeur::integer FROM ciao_pro.parametres WHERE cle = 'securite_jours') AS securite
    ),
    ranked AS
    (
        SELECT compte_id, releve_at, canettes_vendues, stock_restant, gout_top,
               row_number() OVER (PARTITION BY compte_id ORDER BY releve_at DESC) AS rn
        FROM ciao_pro.releves
    ),
    derniere_livraison AS
    (
        SELECT compte_id, max(livree_at) AS derniere_livree_at
        FROM ciao_pro.commandes
        WHERE livree_at IS NOT NULL
        GROUP BY compte_id
    ),
    base AS
    (
        SELECT
            cur.compte_id, cur.releve_at, cur.stock_restant, cur.gout_top, cur.canettes_vendues,
            CASE WHEN prev.compte_id IS NULL OR prev.releve_at < l.derniere_livree_at
                 THEN l.derniere_livree_at ELSE prev.releve_at END AS reference_at
        FROM ranked AS cur
        LEFT JOIN ranked AS prev ON prev.compte_id = cur.compte_id AND prev.rn = 2
        LEFT JOIN derniere_livraison AS l ON l.compte_id = cur.compte_id
        WHERE cur.rn = 1
    ),
    jours AS
    (
        SELECT b.*,
               CASE WHEN b.reference_at IS NULL THEN NULL
                    ELSE greatest((b.releve_at AT TIME ZONE 'Europe/Paris')::date
                                  - (b.reference_at AT TIME ZONE 'Europe/Paris')::date, 1) END AS jours_entre
        FROM base AS b
    ),
    rythme AS
    (
        SELECT j.*, j.canettes_vendues::double precision / j.jours_entre AS canettes_par_jour
        FROM jours AS j
    ),
    stock AS
    (
        SELECT r.*,
               CASE WHEN r.canettes_par_jour > 0 THEN r.stock_restant / r.canettes_par_jour END AS jours_de_stock
        FROM rythme AS r
    )
SELECT
    s.compte_id                 AS compte_id,
    s.releve_at                 AS dernier_releve_at,
    s.stock_restant             AS stock_restant,
    s.gout_top                  AS gout_top,
    s.jours_entre               AS jours_entre,
    s.canettes_par_jour         AS canettes_par_jour,
    s.jours_de_stock            AS jours_de_stock,
    CASE WHEN s.jours_de_stock IS NULL THEN NULL
         ELSE (s.releve_at AT TIME ZONE 'Europe/Paris')::date
              + (floor(s.jours_de_stock)::integer - p.delai - p.securite) END AS date_relance
FROM stock AS s
CROSS JOIN p;

-- Comptes à relancer aujourd'hui (opposition totale et statut perdu exclus)
CREATE OR REPLACE VIEW ciao_pro.v_relances AS
WITH
    p AS (SELECT (SELECT valeur::integer FROM ciao_pro.parametres WHERE cle = 'suivi_sans_releve_jours') AS suivi_j),
    opposes AS
    (
        SELECT compte_id FROM ciao_pro.contacts
        GROUP BY compte_id
        HAVING bool_and(opposition)
    )
SELECT c.id AS compte_id, c.nom, c.responsable, c.statut,
       r.jours_de_stock, r.date_relance, r.gout_top, 'stock'::text AS motif
FROM ciao_pro.v_comptes AS c
INNER JOIN ciao_pro.v_rythme AS r ON r.compte_id = c.id
WHERE r.date_relance <= (now() AT TIME ZONE 'Europe/Paris')::date
  AND c.statut <> 'perdu'
  AND c.id NOT IN (SELECT compte_id FROM opposes)
UNION ALL
SELECT c.id AS compte_id, c.nom, c.responsable, c.statut,
       NULL::double precision AS jours_de_stock,
       NULL::date AS date_relance,
       ''::text AS gout_top,
       'suivi_sans_releve'::text AS motif
FROM ciao_pro.v_comptes AS c
INNER JOIN
(
    SELECT compte_id, max(livree_at) AS derniere_livraison
    FROM ciao_pro.commandes
    WHERE livree_at IS NOT NULL
    GROUP BY compte_id
) AS l ON l.compte_id = c.id
LEFT JOIN
(
    SELECT compte_id, max(releve_at) AS dernier_releve
    FROM ciao_pro.releves
    GROUP BY compte_id
) AS rel ON rel.compte_id = c.id
CROSS JOIN p
WHERE (rel.dernier_releve IS NULL OR rel.dernier_releve < l.derniere_livraison)
  AND l.derniere_livraison <= now() - make_interval(days => p.suivi_j)
  AND c.statut <> 'perdu'
  AND c.id NOT IN (SELECT compte_id FROM opposes);

-- KPI de la semaine (tableau de bord)
CREATE OR REPLACE VIEW ciao_pro.v_kpi_semaine AS
SELECT
    (SELECT percentile_disc(0.5) WITHIN GROUP (ORDER BY floor(extract(epoch FROM premiere_reponse_at - recu_at) / 60))
       FROM ciao_pro.leads_entrants
      WHERE recu_at >= now() - interval '7 days'
        AND premiere_reponse_at IS NOT NULL
        AND categorie IN ('salle', 'distributeur_auto', 'autre_pro'))                         AS delai_median_reponse_min,
    (SELECT count(*) FILTER (WHERE responsable IS NULL AND recu_at < now() - interval '1 day')::double precision
            / greatest(count(*), 1)
       FROM ciao_pro.leads_entrants
      WHERE recu_at >= now() - interval '7 days'
        AND categorie IN ('salle', 'distributeur_auto', 'autre_pro'))                         AS part_leads_sans_responsable,
    (SELECT count(*) FILTER (WHERE n >= 2)::double precision / greatest(count(*), 1)
       FROM (SELECT compte_id, count(*) AS n FROM ciao_pro.commandes GROUP BY compte_id) AS t) AS taux_deuxieme_commande,
    (SELECT count(*) FILTER (WHERE derniere < now() - interval '45 days')::double precision / greatest(count(*), 1)
       FROM (SELECT compte_id, max(commande_at) AS derniere FROM ciao_pro.commandes GROUP BY compte_id) AS t) AS part_sans_commande_45j,
    (SELECT coalesce(sum(montant_ht), 0) FROM ciao_pro.commandes
      WHERE commande_at >= now() - interval '30 days')                                        AS ca_ht_30j,
    (SELECT count(*) FROM ciao_pro.v_comptes WHERE statut IN ('premiere_commande', 'recommande', 'a_risque')) AS comptes_actifs,
    (SELECT coalesce(sum(cout_usd), 0) FROM ciao_pro.agent_actions
      WHERE created_at >= now() - interval '7 days')                                          AS cout_ia_7j_usd;

-- ---------------------------------------------------------------------
-- RÔLE LECTURE SEULE DE L'AGENT ANALYSTE
-- Le rôle `analyste` est créé à part (default_transaction_read_only = on, statement_timeout = 10s).
-- Les vues s'exécutent avec les droits de leur propriétaire : l'analyste n'a besoin que des objets listés.
-- ---------------------------------------------------------------------

GRANT USAGE ON SCHEMA ciao_pro TO analyste;
REVOKE ALL ON ALL TABLES IN SCHEMA ciao_pro FROM analyste;
GRANT SELECT ON ciao_pro.v_comptes, ciao_pro.v_rythme, ciao_pro.v_relances, ciao_pro.v_kpi_semaine,
    ciao_pro.commandes, ciao_pro.releves, ciao_pro.activites, ciao_pro.agent_actions, ciao_pro.parametres
    TO analyste;
GRANT SELECT (id, recu_at, canal, categorie, compte_id, responsable, premiere_reponse_at, version, is_deleted)
    ON ciao_pro.leads_entrants TO analyste;
-- Pas d'accès aux contacts (noms, emails, téléphones), ni au contenu brut et à l'expéditeur des leads,
-- ni aux tables *_versions. Le filtre côté code (lib/agents/tools.ts) n'autorise de toute façon que ces objets.
