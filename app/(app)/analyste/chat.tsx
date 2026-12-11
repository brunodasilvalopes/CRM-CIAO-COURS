"use client";

import { useState } from "react";
import { MiniChart } from "@/components/mini-chart";
import { Button } from "@/components/ui/button";

type Tableau = { colonnes: string[]; lignes: unknown[][] };
type Reponse = {
  reponse: string;
  tableau: Tableau | null;
  graphique: { type: "bar" | "line"; x: string; y: string } | null;
  requetes: string[];
  etapes: number;
  incomplet: boolean;
  cout_usd: number;
};
type Message = { id: number; question: string; etat: "attente" | "ok" | "erreur"; data?: Reponse; erreur?: string };

const EXEMPLES = ["Combien de CA est à risque cette semaine ?", "Quel est le coût IA par compte signé ?", "Quels clients ont moins de 7 jours de stock ?"];

const cell = (v: unknown) => (v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));

/** Affichage : un décimal est écrit à la française, 2 chiffres après la virgule au plus ; le CSV garde la valeur brute. */
export function display(v: unknown): string {
  const s = cell(v);
  return /^-?\d+\.\d+$/.test(s) ? Number(s).toLocaleString("fr-FR", { maximumFractionDigits: 2 }) : s;
}

export function toCsv(t: Tableau): string {
  const esc = (s: string) => (/[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return [t.colonnes, ...t.lignes.map((l) => l.map(cell))].map((row) => row.map((v) => esc(String(v))).join(";")).join("\r\n");
}

function exportCsv(t: Tableau) {
  const blob = new Blob([`\uFEFF${toCsv(t)}`], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "analyste.csv";
  a.click();
  URL.revokeObjectURL(url);
}

function Resultat({ d }: { d: Reponse }) {
  const [copie, setCopie] = useState(false);
  const g = d.graphique && d.tableau ? d.graphique : null;
  const xi = g ? d.tableau!.colonnes.indexOf(g.x) : -1;
  const yi = g ? d.tableau!.colonnes.indexOf(g.y) : -1;
  async function copier() {
    try {
      await navigator.clipboard.writeText([d.reponse, ...d.requetes].join("\n\n"));
      setCopie(true);
    } catch {
      setCopie(false);
    }
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="whitespace-pre-wrap">{d.reponse}</p>
      {g && xi >= 0 && yi >= 0 ? (
        <MiniChart type={g.type} title={`${g.y} par ${g.x}`} labels={d.tableau!.lignes.map((l) => cell(l[xi]))} values={d.tableau!.lignes.map((l) => Number(l[yi]))} />
      ) : null}
      {d.tableau && d.tableau.colonnes.length ? (
        <div className="max-h-72 overflow-auto rounded-lg ring-1 ring-foreground/10">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-muted text-left">
              <tr>
                {d.tableau.colonnes.map((c) => (
                  <th key={c} className="px-2 py-1">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.tableau.lignes.map((l, i) => (
                <tr key={i} className="border-t">
                  {l.map((v, j) => (
                    <td key={j} className="px-2 py-1 tabular-nums">
                      {display(v)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {d.requetes.length ? (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">SQL exécuté ({d.requetes.length})</summary>
          {d.requetes.map((q, i) => (
            <pre key={i} className="mt-1 overflow-x-auto rounded bg-muted p-2">
              {q}
            </pre>
          ))}
        </details>
      ) : (
        <p className="text-xs text-muted-foreground">Aucune requête exécutée.</p>
      )}
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <Button type="button" size="sm" variant="outline" onClick={copier}>
          {copie ? "Copié" : "Copier"}
        </Button>
        {d.tableau && d.tableau.colonnes.length ? (
          <Button type="button" size="sm" variant="outline" onClick={() => exportCsv(d.tableau!)}>
            Exporter CSV
          </Button>
        ) : null}
        <span>
          {d.etapes} étape(s) · {d.cout_usd.toFixed(4)} $ {d.incomplet ? "· réponse incomplète" : ""}
        </span>
      </div>
    </div>
  );
}

export function AnalysteChat() {
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const busy = messages.some((m) => m.etat === "attente");

  async function ask(q: string) {
    const text = q.trim();
    if (!text || busy) return;
    const id = Date.now();
    setMessages((m) => [{ id, question: text, etat: "attente" }, ...m]);
    setQuestion("");
    let next: Message;
    try {
      const res = await fetch("/api/analyste", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: text }) });
      const body = await res.json().catch(() => null);
      next = res.ok && body?.ok ? { id, question: text, etat: "ok", data: body as Reponse } : { id, question: text, etat: "erreur", erreur: body?.error ?? `Erreur ${res.status}.` };
    } catch {
      next = { id, question: text, etat: "erreur", erreur: "Serveur injoignable. Réessayez." };
    }
    setMessages((m) => m.map((x) => (x.id === id ? next : x)));
  }

  return (
    <div className="flex flex-col gap-4">
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(question);
        }}
      >
        <label htmlFor="question" className="text-sm font-medium">
          Votre question
        </label>
        <textarea
          id="question"
          rows={3}
          maxLength={1000}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void ask(question);
          }}
          placeholder="Ex. : combien de CA est à risque cette semaine ?"
          className="rounded-lg border p-2 text-sm dark:bg-input/30"
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={busy || !question.trim()}>
            {busy ? "Analyse en cours…" : "Demander"}
          </Button>
          {EXEMPLES.map((ex) => (
            <button key={ex} type="button" onClick={() => setQuestion(ex)} className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground hover:bg-muted">
              {ex}
            </button>
          ))}
        </div>
      </form>
      {messages.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">Aucune question pour l&apos;instant : essayez un des exemples ci-dessus.</p>
      ) : (
        <ol className="flex flex-col gap-3">
          {messages.map((m) => (
            <li key={m.id} className="rounded-xl p-4 ring-1 ring-foreground/10">
              <p className="mb-2 text-sm font-medium">{m.question}</p>
              {m.etat === "attente" ? (
                <p role="status" className="text-sm text-muted-foreground">
                  L&apos;analyste interroge la base…
                </p>
              ) : m.etat === "erreur" ? (
                <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                  {m.erreur}
                </p>
              ) : (
                <Resultat d={m.data!} />
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
