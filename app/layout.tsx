import type { Metadata } from "next";
import { Geist, Libre_Franklin } from "next/font/google";
import Script from "next/script";
import "./globals.css";

const geist = Geist({ subsets: ["latin"], variable: "--font-geist", display: "swap" });
/** Substitut libre de la Franklin Gothic ATF noir italique des titres de ciaoenergy.com. */
const display = Libre_Franklin({ subsets: ["latin"], weight: ["800", "900"], style: ["italic"], variable: "--font-display", display: "swap" });

export const metadata: Metadata = {
  title: "Ciao Pro",
  description: "CRM agentique du canal pro de Ciao Energy",
};

/** Pose la classe `dark` avant l'affichage : choix enregistré, sinon préférence du système. */
const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem("theme");var d=t?t==="dark":window.matchMedia("(prefers-color-scheme: dark)").matches;var e=document.documentElement;e.classList.toggle("dark",d);e.style.colorScheme=d?"dark":"light";}catch(_){}})();`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // suppressHydrationWarning : la classe `dark` est posée par le script avant l'hydratation.
    <html lang="fr" className={`${geist.variable} ${display.variable} h-full antialiased`} suppressHydrationWarning>
      <body className="min-h-full flex flex-col bg-background font-sans text-foreground">
        <Script id="theme" strategy="beforeInteractive">
          {THEME_SCRIPT}
        </Script>
        {children}
      </body>
    </html>
  );
}
