/**
 * Dates calendaires en Europe/Paris.
 *
 * Les jours se comptent comme `dateDiff('day', a, b)` de ClickHouse sur des colonnes
 * DateTime64(3, 'Europe/Paris') (vue v_rythme) : nombre de changements de date à Paris entre a et b,
 * pas des tranches de 24 h. Ex. : 23 h → 1 h le lendemain = 1 jour ; 1 h → 23 h le même jour = 0 jour.
 */
const TZ = "Europe/Paris";
const DAY_MS = 86_400_000;

const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const wallFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/** Jour (YYYY-MM-DD) à Paris de l'instant donné. */
export function parisDay(d: Date): string {
  return dayFmt.format(d);
}

function dayToUtcMs(day: string): number {
  const [y, m, dd] = day.split("-").map(Number);
  return Date.UTC(y, m - 1, dd);
}

/** Nombre de jours calendaires (à Paris) de a à b ; négatif si b est avant a. */
export function calendarDaysBetween(a: Date, b: Date): number {
  return Math.round((dayToUtcMs(parisDay(b)) - dayToUtcMs(parisDay(a))) / DAY_MS);
}

/** Jour YYYY-MM-DD + n jours. */
export function addDays(day: string, n: number): string {
  return new Date(dayToUtcMs(day) + n * DAY_MS).toISOString().slice(0, 10);
}

/** Décalage de Paris par rapport à UTC (ms) à l'instant donné. */
function parisOffset(ms: number): number {
  const p: Record<string, number> = {};
  for (const part of wallFmt.formatToParts(new Date(ms))) if (part.type !== "literal") p[part.type] = Number(part.value);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3})\d*)?)?)?$/;

/** Heure murale de Paris (sans fuseau) → instant. null si la date n'existe pas (ex. 30 février). */
function parseParisLocal(s: string): Date | null {
  const m = LOCAL_RE.exec(s);
  if (!m) return null;
  const [y, mo, d, h = 0, mi = 0, se = 0] = m.slice(1, 7).map((x) => (x === undefined ? 0 : Number(x)));
  const ms = m[7] ? Number(m[7].padEnd(3, "0")) : 0;
  const naive = Date.UTC(y, mo - 1, d, h, mi, se, ms);
  const check = new Date(naive);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d || h > 23 || mi > 59 || se > 59) {
    return null;
  }
  let t = naive - parisOffset(naive);
  t = naive - parisOffset(t);
  return new Date(t);
}

/**
 * Lit une date venant de la base, d'un formulaire ou du code : Date, epoch ms (nombre ou texte), ISO avec fuseau,
 * ou texte ClickHouse sans fuseau (« 2026-12-09 11:00:00.000 », heure de Paris). null si vide ou illisible.
 */
export function toDate(v: unknown): Date | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v === "number") return Number.isFinite(v) ? new Date(v) : null;
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (!s) return null;
  if (/^\d{10,}$/.test(s)) return new Date(Number(s));
  if (/(Z|[+-]\d{2}:?\d{2})$/.test(s) && s.includes("T")) {
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return parseParisLocal(s);
}

/**
 * Date choisie dans un formulaire (YYYY-MM-DD, jour à Paris) → instant : maintenant si c'est aujourd'hui,
 * sinon midi à Paris ce jour-là. null si le format ou la date est invalide.
 */
export function parisDateToInstant(day: string, now: Date): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  if (day === parisDay(now)) return now;
  return parseParisLocal(`${day} 12:00:00`);
}
