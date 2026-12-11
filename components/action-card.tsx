"use client";

/**
 * Carte d'une action d'agent : le brouillon, son « pourquoi », et la décision humaine.
 * Raccourcis quand la carte a le focus : V = Valider, E = Modifier, R = Rejeter (Échap = annuler la modification).
 */
import { useRouter } from "next/navigation";
import { useState, type KeyboardEvent } from "react";
import { AgentBadge } from "@/components/agent-badge";
import { Button } from "@/components/ui/button";
import type { ActionView } from "@/lib/data/aujourdhui";
import { cn } from "@/lib/utils";

const TYPE_LABEL: Record<string, string> = {
  email_reponse: "Réponse à un lead",
  email_relance: "Relance stock",
  appel_suivi: "Suivi sans relevé",
  email_prospection: "Prospection : premier email",
  relance_prospection: "Prospection : relance",
  appel_prospection: "Prospection : appel",
  alerte: "Alerte",
};

export function ActionCard({ action, canDecide }: { action: ActionView; canDecide: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [objet, setObjet] = useState(action.objet ?? "");
  const [corps, setCorps] = useState(action.corps ?? "");
  const [pending, setPending] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const isAlerte = action.type === "alerte";

  async function decide(d: "valider" | "rejeter") {
    if (pending || !canDecide) return;
    setPending(true);
    setMsg(null);
    try {
      const edited = d === "valider" && (objet !== (action.objet ?? "") || corps !== (action.corps ?? ""));
      const res = await fetch(`/api/actions/${action.id}/${d}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(edited ? { objet: objet || undefined, corps: corps || undefined } : {}),
      });
      const body = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
      setMsg({ ok: res.ok, text: body.message ?? body.error ?? `Erreur ${res.status}` });
      if (res.ok) router.refresh();
    } catch {
      setMsg({ ok: false, text: "Réseau indisponible : rien n'a été envoyé." });
    } finally {
      setPending(false);
    }
  }

  function onKey(e: KeyboardEvent<HTMLElement>) {
    const target = e.target as HTMLElement;
    if (target.tagName === "TEXTAREA" || target.tagName === "INPUT") {
      if (e.key === "Escape") setEditing(false);
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === "v") decide("valider");
    else if (k === "r") decide("rejeter");
    else if (k === "e" && !isAlerte && action.corps !== null) setEditing(true);
    else return;
    e.preventDefault();
  }

  return (
    <article
      tabIndex={0}
      onKeyDown={onKey}
      aria-label={action.titre}
      className={cn("flex flex-col gap-3 rounded-xl p-4 ring-1 ring-foreground/10 outline-none focus-visible:ring-2 focus-visible:ring-ring", isAlerte && "bg-amber-50 dark:bg-amber-950/30")}
    >
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <AgentBadge agent={action.agent} />
            {TYPE_LABEL[action.type] ?? action.type}
          </span>
          <h2 className="text-base font-medium text-foreground">{action.titre}</h2>
        </div>
        <span className="text-xs text-muted-foreground tabular-nums">
          {action.cout_usd > 0 ? `${action.cout_usd.toFixed(4)} $` : ""}
          {action.trace_id ? ` · trace ${action.trace_id.slice(0, 8)}` : ""}
        </span>
      </header>

      {action.pourquoi.length ? (
        <ul className="list-disc pl-5 text-xs text-muted-foreground">
          {action.pourquoi.map((p, i) => (
            <li key={i}>{p}</li>
          ))}
        </ul>
      ) : null}

      {action.corps !== null ? (
        editing ? (
          <div className="flex flex-col gap-2">
            <input aria-label="Objet" className="h-8 rounded-lg border px-2 text-sm dark:bg-input/30" value={objet} onChange={(e) => setObjet(e.target.value)} />
            <textarea aria-label="Message" rows={8} className="rounded-lg border p-2 text-sm dark:bg-input/30" value={corps} onChange={(e) => setCorps(e.target.value)} />
          </div>
        ) : (
          <div className="rounded-lg bg-muted/50 p-3 text-sm">
            <p className="font-medium">
              {objet}
              {action.hypothese ? (
                <span className="ml-1 inline-flex rounded-full bg-amber-100 px-1.5 py-0.5 text-[0.7rem] font-medium text-amber-900 dark:bg-amber-900/40 dark:text-amber-200">hypothèse</span>
              ) : null}
            </p>
            <p className="mt-1 whitespace-pre-line">{corps}</p>
            <p className="mt-2 text-xs text-muted-foreground">
              {action.to ? `À : ${action.to} — le lien d'opposition est ajouté à l'envoi.` : "Aucun destinataire : message à utiliser à la main, rien ne sera envoyé."}
            </p>
          </div>
        )
      ) : null}

      {canDecide ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => decide("valider")} disabled={pending}>
            {isAlerte ? "Vu" : action.to ? "Valider et envoyer" : "Valider"} <kbd className="text-[0.7rem] opacity-70">V</kbd>
          </Button>
          {!isAlerte && action.corps !== null ? (
            <Button variant="outline" onClick={() => setEditing((v) => !v)} disabled={pending}>
              {editing ? "Aperçu" : "Modifier"} <kbd className="text-[0.7rem] opacity-70">E</kbd>
            </Button>
          ) : null}
          <Button variant="destructive" onClick={() => decide("rejeter")} disabled={pending}>
            Rejeter <kbd className="text-[0.7rem] opacity-70">R</kbd>
          </Button>
          {pending ? <span className="text-xs text-muted-foreground">Envoi…</span> : null}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Votre rôle ne permet pas de décider de cette action.</p>
      )}
      {msg ? (
        <p role="status" className={cn("text-sm", msg.ok ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400")}>
          {msg.text}
        </p>
      ) : null}
    </article>
  );
}
