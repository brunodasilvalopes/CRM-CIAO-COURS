"use client";

import { Button } from "@/components/ui/button";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-3">
      <h1 className="text-xl font-semibold">Une erreur est survenue</h1>
      <p className="text-sm text-muted-foreground">
        L&apos;écran n&apos;a pas pu se charger{error.digest ? ` (référence ${error.digest})` : ""}.
      </p>
      <Button onClick={reset}>Réessayer</Button>
    </div>
  );
}
