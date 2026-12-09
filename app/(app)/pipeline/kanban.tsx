"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { Options, ScoreBadge, selectClass } from "@/components/crm";
import { Button } from "@/components/ui/button";
import type { Score } from "@/lib/rules/score";
import { RAISON_PERTE_LABEL, STATUTS, STATUT_LABEL, type Statut } from "@/lib/rules/statuts";
import { cn } from "@/lib/utils";
import { moveCompteAction } from "../actions";

export type KanbanCard = { id: string; nom: string; ville: string; statut: string; score: Score | null; exclusion: string | null };

const COLUMN_TONE: Partial<Record<Statut, string>> = {
  recommande: "border-t-green-600",
  a_risque: "border-t-orange-500",
  perdu: "border-t-red-600",
};

/** Kanban minimal en glisser-déposer HTML5 natif. Déposer dans « Perdu » ouvre une modale : raison obligatoire. */
export function Kanban({ cards, canWrite, canPerdu }: { cards: KanbanCard[]; canWrite: boolean; canPerdu: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [perdu, setPerdu] = useState<KanbanCard | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  function move(card: KanbanCard, statut: string, raison: string | null) {
    startTransition(async () => {
      const r = await moveCompteAction(card.id, statut, raison);
      setMessage(r ? { ok: r.ok, text: r.ok ? `${card.nom} : ${r.message}` : r.message } : null);
      if (r?.ok) router.refresh();
    });
  }

  function onDrop(statut: Statut, e: React.DragEvent) {
    e.preventDefault();
    setOver(null);
    const card = cards.find((c) => c.id === e.dataTransfer.getData("text/plain"));
    if (!card || card.statut === statut) return;
    if (statut === "perdu") {
      if (!canPerdu) {
        setMessage({ ok: false, text: "Votre rôle ne permet pas de passer un compte en perdu." });
        return;
      }
      setPerdu(card);
      dialogRef.current?.showModal();
      return;
    }
    move(card, statut, null);
  }

  return (
    <div className="flex flex-col gap-3">
      {message ? (
        <p role={message.ok ? "status" : "alert"} className={cn("text-sm", message.ok ? "text-green-700 dark:text-green-400" : "text-destructive")}>
          {message.text}
        </p>
      ) : null}
      <div className="flex gap-3 overflow-x-auto pb-2" aria-busy={pending}>
        {STATUTS.map((s) => {
          const col = cards.filter((c) => c.statut === s);
          return (
            <section
              key={s}
              aria-label={STATUT_LABEL[s]}
              onDragOver={(e) => {
                if (!canWrite) return;
                e.preventDefault();
                setOver(s);
              }}
              onDragLeave={() => setOver((o) => (o === s ? null : o))}
              onDrop={(e) => canWrite && onDrop(s, e)}
              className={cn(
                "flex w-56 shrink-0 flex-col gap-2 rounded-xl border-t-4 bg-muted/40 p-2",
                COLUMN_TONE[s] ?? "border-t-muted-foreground/30",
                over === s && "ring-2 ring-ring",
              )}
            >
              <h2 className="flex justify-between px-1 text-sm font-medium">
                {STATUT_LABEL[s]} <span className="text-muted-foreground">{col.length}</span>
              </h2>
              {col.length === 0 ? <p className="px-1 text-xs text-muted-foreground">Aucun compte</p> : null}
              {col.map((c) => (
                <article
                  key={c.id}
                  draggable={canWrite}
                  onDragStart={(e) => e.dataTransfer.setData("text/plain", c.id)}
                  className={cn("rounded-lg bg-card p-2 text-sm ring-1 ring-foreground/10", canWrite && "cursor-grab")}
                >
                  <Link href={`/comptes/${c.id}`} className="font-medium hover:underline">
                    {c.nom}
                  </Link>
                  <div className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
                    <span>{c.ville}</span>
                    <ScoreBadge score={c.score} exclusion={c.exclusion} />
                  </div>
                </article>
              ))}
            </section>
          );
        })}
      </div>

      <dialog
        ref={dialogRef}
        onClose={() => setPerdu(null)}
        className="m-auto w-full max-w-sm rounded-xl bg-background p-4 text-foreground ring-1 ring-foreground/10 backdrop:bg-black/40"
      >
        <form
          method="dialog"
          onSubmit={(e) => {
            const raison = new FormData(e.currentTarget).get("raison_perte");
            if (!perdu || typeof raison !== "string" || !raison) {
              e.preventDefault();
              return;
            }
            move(perdu, "perdu", raison);
          }}
          className="flex flex-col gap-3"
        >
          <h2 className="font-semibold">Passer « {perdu?.nom} » en perdu</h2>
          <label htmlFor="raison_perte" className="text-sm">
            Raison de la perte (obligatoire)
          </label>
          <select id="raison_perte" name="raison_perte" required className={selectClass} defaultValue="">
            <Options map={RAISON_PERTE_LABEL} empty="Choisir une raison" />
          </select>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => dialogRef.current?.close()}>
              Annuler
            </Button>
            <Button type="submit">Confirmer</Button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
