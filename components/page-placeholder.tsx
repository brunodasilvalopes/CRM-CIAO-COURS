import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

/** Écran pas encore construit : titre, rôle de l'écran et prochaine étape (jalons suivants). */
export function PagePlaceholder({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">{title}</h1>
      <Card>
        <CardHeader>
          <CardTitle>Écran en construction</CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          Cet écran arrive dans un prochain jalon. En attendant, la base se prépare avec
          <code className="mx-1 rounded bg-muted px-1">pnpm db:migrate</code> puis
          <code className="mx-1 rounded bg-muted px-1">pnpm db:seed</code>.
        </CardContent>
      </Card>
    </div>
  );
}
