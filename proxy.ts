/**
 * Next 16 : « proxy » (ex-middleware). Toute page de l'app sans session est redirigée (307) vers /login.
 * Les routes /api gèrent elles-mêmes leur accès (401), /login et les fichiers statiques sont publics.
 */
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";

export const proxy = auth((req) => {
  if (!req.auth?.user) {
    const url = new URL("/login", req.nextUrl.origin);
    if (req.nextUrl.pathname !== "/") url.searchParams.set("from", req.nextUrl.pathname);
    return NextResponse.redirect(url, 307);
  }
});

export const config = {
  matcher: ["/((?!api|login|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|ico|webp)$).*)"],
};
