"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import type { ActionState } from "@/lib/action-state";
import { cn } from "@/lib/utils";

/**
 * Formulaire relié à une server action : affiche le message de succès ou d'erreur renvoyé.
 * `disabled` (base non configurée, rôle insuffisant) désactive tout le formulaire.
 */
export function ActionForm({
  action,
  submitLabel,
  children,
  disabled,
  className,
  resetOnSuccess = true,
}: {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
  submitLabel: string;
  children: React.ReactNode;
  disabled?: boolean;
  className?: string;
  resetOnSuccess?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className={cn("flex flex-col gap-3", className)} key={resetOnSuccess && state?.ok ? state.at : undefined}>
      <fieldset disabled={disabled || pending} className="contents">
        {children}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit">{pending ? "Enregistrement…" : submitLabel}</Button>
          {state ? (
            <p role={state.ok ? "status" : "alert"} className={cn("text-sm", state.ok ? "text-green-700 dark:text-green-400" : "text-destructive")}>
              {state.message}
            </p>
          ) : null}
        </div>
      </fieldset>
    </form>
  );
}

export function Field({ label, htmlFor, children, hint }: { label: string; htmlFor: string; children: React.ReactNode; hint?: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-sm font-medium">
        {label}
      </label>
      {children}
      {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
    </div>
  );
}
