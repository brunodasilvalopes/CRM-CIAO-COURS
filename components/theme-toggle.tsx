"use client";

import { Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Bascule clair/sombre. Le thème initial est posé avant l'affichage par le script de app/layout.tsx
 * (préférence enregistrée, sinon celle du système) : pas de flash ni d'écart d'hydratation.
 */
export function ThemeToggle() {
  function toggle() {
    const dark = !document.documentElement.classList.contains("dark");
    document.documentElement.classList.toggle("dark", dark);
    document.documentElement.style.colorScheme = dark ? "dark" : "light";
    try {
      localStorage.setItem("theme", dark ? "dark" : "light");
    } catch {
      // stockage indisponible (navigation privée) : le choix vaut pour la page.
    }
  }
  return (
    <Button type="button" variant="ghost" size="sm" onClick={toggle} aria-label="Basculer le mode sombre" title="Mode clair / sombre">
      <Sun className="hidden size-4 [:root.dark_&]:block" aria-hidden />
      <Moon className="size-4 [:root.dark_&]:hidden" aria-hidden />
    </Button>
  );
}
