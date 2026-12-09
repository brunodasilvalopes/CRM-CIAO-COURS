import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/page-placeholder";

export const metadata: Metadata = { title: "Aujourd'hui — Ciao Pro" };

export default function AujourdhuiPage() {
  return <PagePlaceholder title={"Aujourd'hui"} description={"File unique triée par urgence : actions d'agents à valider, leads récents, comptes A, relances du jour."} />;
}
