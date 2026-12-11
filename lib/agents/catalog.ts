/**
 * Les 4 agents de Ciao Pro, dans l'ordre du parcours client : trouver → signer → faire recommander → piloter.
 * Données d'affichage seulement (écran /agents, badges) ; chaque agent garde une couleur de goût Ciao Energy.
 */
export type AgentKey = "prospection" | "revenue" | "ops" | "analyste";

export type AgentInfo = {
  key: AgentKey;
  nom: string;
  role: string;
  promesse: string;
  declencheur: string;
  code: string;
  ia: string;
  humain: string;
  metrique: string;
  /** Couleurs du goût associé (fond foncé, accent clair), reprises de ciaoenergy.com. */
  fonce: string;
  clair: string;
};

export const AGENTS: AgentInfo[] = [
  {
    key: "prospection",
    nom: "Prospection",
    role: "Trouver",
    promesse: "Le seul agent qui écrit en premier : 20 salles par jour, un email taillé pour chacune.",
    declencheur: "Jours ouvrés à 7 h 30",
    code: "Choisit les salles par score, 1 envoi par adresse, 1 seul email par chaîne centralisée, écarte opposés et exclus.",
    ia: "Rédige un premier email de 120 mots, angle selon le type de salle.",
    humain: "Valide l'envoi ; relance J+5 et appel J+12 proposés ensuite.",
    metrique: "Salles contactées par semaine",
    fonce: "#800035",
    clair: "#ff659d",
  },
  {
    key: "revenue",
    nom: "Revenue",
    role: "Signer",
    promesse: "Chaque lead reçoit une réponse en moins d'1 h, fiche remplie et score calculé.",
    declencheur: "Un lead écrit",
    code: "Contrôle qualité, opposition, score A/B/C, attribution d'un commercial, offre pro.",
    ia: "Classe l'expéditeur, extrait les champs, rédige la réponse.",
    humain: "Valide la réponse en un clic.",
    metrique: "Délai médian de 1re réponse < 1 h",
    fonce: "#ba5200",
    clair: "#efb36b",
  },
  {
    key: "ops",
    nom: "Ops",
    role: "Faire recommander",
    promesse: "Repère les ruptures avant qu'elles arrivent et propose la bonne quantité.",
    declencheur: "Chaque matin à 8 h",
    code: "Statuts automatiques, jours de stock, date de relance, quantité en cartons.",
    ia: "Rédige une relance personnelle de 80 mots (prénom, goût qui marche).",
    humain: "Valide la relance et la quantité.",
    metrique: "Taux de 2e commande 40 → 60 %",
    fonce: "#024a44",
    clair: "#71bd96",
  },
  {
    key: "analyste",
    nom: "Analyste",
    role: "Piloter",
    promesse: "Répond aux questions de la direction en SQL, chiffres vérifiés à l'appui.",
    declencheur: "Une question dans /analyste",
    code: "N'autorise que des SELECT sur une liste blanche, en lecture seule, 10 s max.",
    ia: "Écrit les requêtes, enchaîne, résume en 1 à 3 phrases.",
    humain: "Lit la réponse et le SQL exécuté.",
    metrique: "9 réponses justes sur 10",
    fonce: "#27326b",
    clair: "#00a6e2",
  },
];

export const AGENT_BY_KEY: Record<string, AgentInfo> = Object.fromEntries(AGENTS.map((a) => [a.key, a]));
