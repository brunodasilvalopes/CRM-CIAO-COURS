/** Petit graphique SVG (barres ou ligne), sans dépendance : au plus 30 points, couleur du thème (clair/sombre). */
export function MiniChart({ type, labels, values, title }: { type: "bar" | "line"; labels: string[]; values: number[]; title: string }) {
  const n = Math.min(labels.length, values.length, 30);
  if (n === 0) return null;
  const xs = labels.slice(0, n);
  const ys = values.slice(0, n).map((v) => (Number.isFinite(v) ? v : 0));
  const W = 400;
  const H = 160;
  const pad = 4;
  const max = Math.max(...ys, 0);
  const min = Math.min(...ys, 0);
  const span = max - min || 1;
  const y = (v: number) => pad + (H - 2 * pad) * (1 - (v - min) / span);
  const step = (W - 2 * pad) / n;
  return (
    <figure className="flex flex-col gap-1">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title} className="h-40 w-full text-primary">
        <line x1={pad} x2={W - pad} y1={y(0)} y2={y(0)} className="stroke-muted-foreground/40" strokeWidth={1} />
        {type === "bar" ? (
          ys.map((v, i) => (
            <rect key={i} x={pad + i * step + step * 0.15} width={step * 0.7} y={Math.min(y(v), y(0))} height={Math.max(1, Math.abs(y(v) - y(0)))} fill="currentColor" rx={2}>
              <title>{`${xs[i]} : ${v}`}</title>
            </rect>
          ))
        ) : (
          <polyline fill="none" stroke="currentColor" strokeWidth={2} points={ys.map((v, i) => `${pad + i * step + step / 2},${y(v)}`).join(" ")} />
        )}
      </svg>
      <figcaption className="flex justify-between text-[0.7rem] text-muted-foreground">
        <span className="truncate">{xs[0]}</span>
        <span>{title}</span>
        <span className="truncate">{xs[n - 1]}</span>
      </figcaption>
    </figure>
  );
}
