import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/page-placeholder";

export const metadata: Metadata = { title: "Comptes — Ciao Pro" };

export default function ComptesPage() {
  return <PagePlaceholder title={"Comptes"} description={"Table filtrable des comptes avec recherche."} />;
}
