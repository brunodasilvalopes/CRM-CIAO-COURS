-- =====================================================================
-- Ciao Pro — CRM agentique Ciao Energy — schéma ClickHouse
-- Principe : on n'UPDATE jamais. Événements = MergeTree (append-only).
-- Entités qui changent = ReplacingMergeTree(version, is_deleted) :
-- on insère une nouvelle version, on lit avec FINAL (ou argMax).
-- version = toUnixTimestamp64Milli(now64()) côté app.
-- =====================================================================

CREATE DATABASE IF NOT EXISTS ciao_pro;

-- ---------------------------------------------------------------------
-- ENTITÉS VERSIONNÉES
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS ciao_pro.comptes
(
    id                UUID,
    nom               String,
    segment           LowCardinality(String),   -- salle_independante | crossfit | franchise | studio | chaine | distributeur_auto | lieu_18_34 | autre
    structure         LowCardinality(String),   -- independante | franchise | chaine | societe
    ville             String,
    code_postal       String,
    zone              LowCardinality(String),   -- zone de livraison (ex. paris_est)
    adherents_estimes Nullable(UInt32),         -- adhérents ou clients par semaine
    public_18_34      Nullable(Bool),
    mineurs           Nullable(Bool),           -- accueille surtout des mineurs
    point_de_vente    LowCardinality(String),   -- comptoir | frigo | distributeur | aucun | inconnu
    exclusivite       Nullable(String),         -- marque sous exclusivité, sinon NULL
    prix_revente      Nullable(Decimal(6, 2)),  -- prix de revente constaté (€ TTC)
    statut            LowCardinality(String),
    raison_perte      Nullable(String),         -- prix | exclusivite | pas_de_place | pas_de_reponse | ventes_faibles
    exclusion         Nullable(String),         -- mineurs | exclusivite | pas_de_point_de_vente
    responsable       Nullable(String),         -- email du membre de l'équipe
    score_profil      UInt8 DEFAULT 0,          -- /60, calculé en code
    score_signaux     UInt8 DEFAULT 0,          -- /40, calculé en code
    source            LowCardinality(String),   -- formulaire | email | import_csv | prospection | parrainage | salon
    parraine_par      Nullable(UUID),
    created_at        DateTime64(3, 'Europe/Paris'),
    updated_at        DateTime64(3, 'Europe/Paris'),
    modifie_par       String,                   -- email humain ou 'agent:revenue' / 'agent:ops' / 'system'
    version           UInt64,
    is_deleted        UInt8 DEFAULT 0,
    CONSTRAINT statut_valide CHECK statut IN ('nouveau', 'qualifie', 'offre_envoyee', 'premiere_commande', 'recommande', 'a_risque', 'perdu')
)
ENGINE = ReplacingMergeTree(version, is_deleted)
ORDER BY id;

CREATE TABLE IF NOT EXISTS ciao_pro.contacts
(
    id               UUID,
    compte_id        UUID,
    prenom           String,
    nom              String,
    role             LowCardinality(String),    -- gerant | acheteur | commercial | coach | autre
    email            Nullable(String),
    telephone        Nullable(String),
    principal        Bool DEFAULT false,
    opposition       Bool DEFAULT false,        -- opposé à la prospection
    opposition_at    Nullable(DateTime64(3, 'Europe/Paris')),
    opposition_canal Nullable(String),          -- lien_email | telephone | formulaire | oral
    created_at       DateTime64(3, 'Europe/Paris'),
    version          UInt64,
    is_deleted       UInt8 DEFAULT 0
)
ENGINE = ReplacingMergeTree(version, is_deleted)
ORDER BY id;

CREATE TABLE IF NOT EXISTS ciao_pro.leads_entrants
(
    id                  UUID,
    recu_at             DateTime64(3, 'Europe/Paris'),
    canal               LowCardinality(String), -- formulaire | email | telephone | autre
    expediteur_email    Nullable(String),
    expediteur_nom      Nullable(String),
    contenu             String,                 -- conservé 12 mois max (TTL)
    categorie           LowCardinality(String) DEFAULT 'a_classer', -- salle | distributeur_auto | autre_pro | particulier | spam | a_classer
    compte_id           Nullable(UUID),
    responsable         Nullable(String),
    premiere_reponse_at Nullable(DateTime64(3, 'Europe/Paris')),
    version             UInt64,
    is_deleted          UInt8 DEFAULT 0
)
ENGINE = ReplacingMergeTree(version, is_deleted)
ORDER BY id
TTL toDateTime(recu_at) + INTERVAL 12 MONTH;

CREATE TABLE IF NOT EXISTS ciao_pro.commandes
(
    id          UUID,
    compte_id   UUID,
    commande_at DateTime64(3, 'Europe/Paris'),
    cartons     UInt16,
    canettes    UInt32,                         -- cartons × canettes_par_carton
    montant_ht  Decimal(10, 2),
    offre       LowCardinality(String),         -- grille_pro | essai | parrainage | prix_public
    livree_at   Nullable(DateTime64(3, 'Europe/Paris')),
    version     UInt64,
    is_deleted  UInt8 DEFAULT 0
)
ENGINE = ReplacingMergeTree(version, is_deleted)
ORDER BY (compte_id, id);

CREATE TABLE IF NOT EXISTS ciao_pro.agent_actions
(
    id          UUID,
    agent       LowCardinality(String),         -- revenue | ops | analyste
    trace_id    String,                         -- id de trace Langfuse
    compte_id   Nullable(UUID),
    lead_id     Nullable(UUID),
    type        LowCardinality(String),         -- email_reponse | email_relance | appel_suivi | alerte | reponse_analyste
    payload     String,                         -- JSON : brouillon, champs extraits, quantité, raisons
    statut      LowCardinality(String),         -- proposee | validee | rejetee | envoyee | erreur
    decide_par  Nullable(String),
    created_at  DateTime64(3, 'Europe/Paris'),
    decided_at  Nullable(DateTime64(3, 'Europe/Paris')),
    modele      LowCardinality(String),
    tokens_in   UInt32 DEFAULT 0,
    tokens_out  UInt32 DEFAULT 0,
    cout_usd    Float64 DEFAULT 0,
    version     UInt64,
    is_deleted  UInt8 DEFAULT 0
)
ENGINE = ReplacingMergeTree(version, is_deleted)
ORDER BY id;

CREATE TABLE IF NOT EXISTS ciao_pro.parametres
(
    cle         String,
    valeur      String,                         -- texte ou JSON
    hypothese   Bool DEFAULT true,              -- true tant que non validé par le CEO
    modifie_par String,
    updated_at  DateTime64(3, 'Europe/Paris'),
    version     UInt64
)
ENGINE = ReplacingMergeTree(version)
ORDER BY cle;

-- ---------------------------------------------------------------------
-- ÉVÉNEMENTS (append-only)
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS ciao_pro.releves
(
    id               UUID,
    compte_id        UUID,
    releve_at        DateTime64(3, 'Europe/Paris'),
    canettes_vendues UInt32,                    -- vendues depuis le relevé précédent (ou depuis la livraison)
    stock_restant    UInt32,
    gout_top         LowCardinality(String),    -- pomme_rhubarbe | coco_citron_vert | kiwi_concombre | peche_blanche | abricot_framboise | double_litchi
    saisi_par        String
)
ENGINE = MergeTree
ORDER BY (compte_id, releve_at);

CREATE TABLE IF NOT EXISTS ciao_pro.activites
(
    id               UUID,
    compte_id        UUID,
    at               DateTime64(3, 'Europe/Paris'),
    type             LowCardinality(String),    -- appel | email | visite | note | changement_statut
    resultat         String,
    prochaine_action Nullable(String),
    prochaine_at     Nullable(DateTime64(3, 'Europe/Paris')),
    auteur           String                     -- email humain ou 'agent:…'
)
ENGINE = MergeTree
ORDER BY (compte_id, at);

-- ---------------------------------------------------------------------
-- PARAMÈTRES PAR DÉFAUT (hypothèses, modifiables dans l'écran Paramètres)
-- ---------------------------------------------------------------------

INSERT INTO ciao_pro.parametres (cle, valeur, hypothese, modifie_par, updated_at, version) VALUES
    ('prix_pro_ht',               '1.00', true, 'seed', now64(3), 1),
    ('canettes_par_carton',       '24',   false, 'seed', now64(3), 1),
    ('minimum_commande_cartons',  '2',    true, 'seed', now64(3), 1),
    ('delai_livraison_jours',     '3',    true, 'seed', now64(3), 1),
    ('securite_jours',            '3',    false, 'seed', now64(3), 1),
    ('couverture_cible_jours',    '21',   true, 'seed', now64(3), 1),
    ('suivi_sans_releve_jours',   '14',   false, 'seed', now64(3), 1),
    ('seuil_a_risque_jours',      '45',   false, 'seed', now64(3), 1),
    ('budget_ia_jour_usd',        '2.00', false, 'seed', now64(3), 1),
    ('budget_ia_run_usd',         '0.10', false, 'seed', now64(3), 1),
    ('score_poids', '{"point_de_vente":20,"public_18_34":15,"sans_exclusivite":10,"plus_300":10,"segment_prioritaire":5,"deja_achete":15,"nous_a_ecrit":10,"recent_7j":10,"recommande":5}', true, 'seed', now64(3), 1),
    ('score_seuils', '{"A":70,"B":40}', true, 'seed', now64(3), 1);

-- ---------------------------------------------------------------------
-- VUES
-- ---------------------------------------------------------------------

-- Dernier état de chaque compte + score + classe
CREATE OR REPLACE VIEW ciao_pro.v_comptes AS
SELECT
    *,
    toUInt8(score_profil + score_signaux) AS score,
    multiIf(score >= 70, 'A', score >= 40, 'B', 'C') AS classe
FROM ciao_pro.comptes FINAL
WHERE is_deleted = 0;

-- Rythme de vente, jours de stock, date de relance (même formule que lib/rules/stock.ts)
CREATE OR REPLACE VIEW ciao_pro.v_rythme AS
WITH
    (SELECT toInt32(valeur) FROM ciao_pro.parametres FINAL WHERE cle = 'delai_livraison_jours') AS delai,
    (SELECT toInt32(valeur) FROM ciao_pro.parametres FINAL WHERE cle = 'securite_jours') AS securite,
    ranked AS
    (
        SELECT compte_id, releve_at, canettes_vendues, stock_restant, gout_top,
               row_number() OVER (PARTITION BY compte_id ORDER BY releve_at DESC) AS rn
        FROM ciao_pro.releves
    ),
    derniere_livraison AS
    (
        SELECT compte_id, max(livree_at) AS derniere_livree_at
        FROM ciao_pro.commandes FINAL
        WHERE livree_at IS NOT NULL
        GROUP BY compte_id
    )
SELECT
    cur.compte_id                                              AS compte_id,
    cur.releve_at                                              AS dernier_releve_at,
    cur.stock_restant                                          AS stock_restant,
    cur.gout_top                                               AS gout_top,
    greatest(dateDiff('day',
        if(prev.compte_id IS NULL OR prev.releve_at < l.derniere_livree_at, l.derniere_livree_at, prev.releve_at),
        cur.releve_at), 1)                                     AS jours_entre,
    cur.canettes_vendues / jours_entre                         AS canettes_par_jour,
    if(canettes_par_jour > 0, cur.stock_restant / canettes_par_jour, NULL) AS jours_de_stock,
    if(jours_de_stock IS NULL, NULL,
       toDate(cur.releve_at) + toIntervalDay(toInt32(floor(jours_de_stock)) - delai - securite)) AS date_relance
FROM (SELECT * FROM ranked WHERE rn = 1) AS cur
LEFT JOIN (SELECT * FROM ranked WHERE rn = 2) AS prev ON prev.compte_id = cur.compte_id
LEFT JOIN derniere_livraison AS l ON l.compte_id = cur.compte_id
SETTINGS join_use_nulls = 1;

-- Comptes à relancer aujourd'hui (opposition totale et statut perdu exclus)
CREATE OR REPLACE VIEW ciao_pro.v_relances AS
WITH
    (SELECT toInt32(valeur) FROM ciao_pro.parametres FINAL WHERE cle = 'suivi_sans_releve_jours') AS suivi_j,
    opposes AS
    (
        SELECT compte_id FROM ciao_pro.contacts FINAL
        GROUP BY compte_id
        HAVING min(opposition) = 1
    )
SELECT c.id AS compte_id, c.nom, c.responsable, c.statut,
       r.jours_de_stock, r.date_relance, r.gout_top, 'stock' AS motif
FROM ciao_pro.v_comptes AS c
INNER JOIN ciao_pro.v_rythme AS r ON r.compte_id = c.id
WHERE r.date_relance <= today()
  AND c.statut != 'perdu'
  AND c.id NOT IN (SELECT compte_id FROM opposes)
UNION ALL
SELECT c.id AS compte_id, c.nom, c.responsable, c.statut,
       CAST(NULL AS Nullable(Float64)) AS jours_de_stock,
       CAST(NULL AS Nullable(Date)) AS date_relance,
       CAST('' AS LowCardinality(String)) AS gout_top,
       'suivi_sans_releve' AS motif
FROM ciao_pro.v_comptes AS c
INNER JOIN
(
    SELECT compte_id, max(livree_at) AS derniere_livraison
    FROM ciao_pro.commandes FINAL
    WHERE livree_at IS NOT NULL
    GROUP BY compte_id
) AS l ON l.compte_id = c.id
LEFT JOIN
(
    SELECT compte_id, max(releve_at) AS dernier_releve
    FROM ciao_pro.releves
    GROUP BY compte_id
) AS rel ON rel.compte_id = c.id
WHERE (rel.dernier_releve < l.derniere_livraison)        -- défaut 1970 si aucun relevé
  AND l.derniere_livraison <= now64(3) - toIntervalDay(suivi_j)
  AND c.statut != 'perdu'
  AND c.id NOT IN (SELECT compte_id FROM opposes);

-- KPI de la semaine (tableau de bord)
CREATE OR REPLACE VIEW ciao_pro.v_kpi_semaine AS
SELECT
    (SELECT quantileExactIf(0.5)(dateDiff('minute', recu_at, premiere_reponse_at), premiere_reponse_at IS NOT NULL)
       FROM ciao_pro.leads_entrants FINAL
      WHERE recu_at >= now64(3) - INTERVAL 7 DAY
        AND categorie IN ('salle', 'distributeur_auto', 'autre_pro'))                    AS delai_median_reponse_min,
    (SELECT countIf(responsable IS NULL AND recu_at < now64(3) - INTERVAL 1 DAY) / greatest(count(), 1)
       FROM ciao_pro.leads_entrants FINAL
      WHERE recu_at >= now64(3) - INTERVAL 7 DAY
        AND categorie IN ('salle', 'distributeur_auto', 'autre_pro'))                    AS part_leads_sans_responsable,
    (SELECT countIf(n >= 2) / greatest(count(), 1)
       FROM (SELECT compte_id, count() AS n FROM ciao_pro.commandes FINAL GROUP BY compte_id)) AS taux_deuxieme_commande,
    (SELECT countIf(derniere < now64(3) - INTERVAL 45 DAY) / greatest(count(), 1)
       FROM (SELECT compte_id, max(commande_at) AS derniere FROM ciao_pro.commandes FINAL GROUP BY compte_id)) AS part_sans_commande_45j,
    (SELECT sum(montant_ht) FROM ciao_pro.commandes FINAL
      WHERE commande_at >= now64(3) - INTERVAL 30 DAY)                                   AS ca_ht_30j,
    (SELECT count() FROM ciao_pro.v_comptes WHERE statut IN ('premiere_commande', 'recommande', 'a_risque')) AS comptes_actifs,
    (SELECT sum(cout_usd) FROM ciao_pro.agent_actions FINAL
      WHERE created_at >= now64(3) - INTERVAL 7 DAY)                                     AS cout_ia_7j_usd;

-- ---------------------------------------------------------------------
-- UTILISATEUR LECTURE SEULE POUR L'AGENT ANALYSTE
-- (remplacer le mot de passe ; sur ClickHouse Cloud, exécuter en admin)
-- ---------------------------------------------------------------------

CREATE USER IF NOT EXISTS analyste
    IDENTIFIED WITH sha256_password BY 'CHANGER_MOI'
    SETTINGS readonly = 1, max_execution_time = 10, max_result_rows = 1000, result_overflow_mode = 'break';

GRANT SELECT ON ciao_pro.v_comptes      TO analyste;
GRANT SELECT ON ciao_pro.v_rythme       TO analyste;
GRANT SELECT ON ciao_pro.v_relances     TO analyste;
GRANT SELECT ON ciao_pro.v_kpi_semaine  TO analyste;
GRANT SELECT ON ciao_pro.commandes      TO analyste;
GRANT SELECT ON ciao_pro.releves        TO analyste;
GRANT SELECT ON ciao_pro.activites      TO analyste;
GRANT SELECT ON ciao_pro.agent_actions  TO analyste;
GRANT SELECT ON ciao_pro.parametres     TO analyste;
GRANT SELECT ON ciao_pro.comptes        TO analyste;   -- les vues lisent la table sous-jacente
GRANT SELECT(id, recu_at, canal, categorie, compte_id, responsable, premiere_reponse_at, version, is_deleted) ON ciao_pro.leads_entrants TO analyste;
GRANT SELECT(id, compte_id, opposition, version, is_deleted) ON ciao_pro.contacts TO analyste;  -- nécessaire à v_relances
-- Pas d'accès aux noms, emails et téléphones des contacts, ni au contenu brut des leads.
-- Le filtre côté code (lib/agents/tools.ts) n'autorise de toute façon que les vues et tables listées dans CLAUDE.md.
