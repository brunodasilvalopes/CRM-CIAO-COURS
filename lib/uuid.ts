/** UUID v5 (RFC 4122, SHA-1) avec crypto de Node : ids déterministes pour le seed et l'import. */
import { createHash } from "node:crypto";

/** Espace de noms fixe de Ciao Pro (UUID v4 tiré une fois). */
export const CIAO_NAMESPACE = "3f0c6a52-8a4e-4c2b-9d7e-5b1a2c3d4e5f";

export function uuidv5(name: string, namespace: string = CIAO_NAMESPACE): string {
  const ns = Buffer.from(namespace.replace(/-/g, ""), "hex");
  if (ns.length !== 16) throw new Error(`espace de noms invalide : ${namespace}`);
  const hash = createHash("sha1").update(ns).update(Buffer.from(name, "utf8")).digest();
  const b = Buffer.from(hash.subarray(0, 16));
  b[6] = (b[6] & 0x0f) | 0x50;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
