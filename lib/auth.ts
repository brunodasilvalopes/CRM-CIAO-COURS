/**
 * Auth.js (next-auth v5) : connexion par email + mot de passe, utilisateurs de lib/users.ts, session JWT
 * qui porte le rôle. AUTH_SECRET obligatoire en production ; secret de développement fixe sinon.
 */
import NextAuth, { type DefaultSession } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { isRole, type Role } from "./roles";
import { loadUsers, verifyCredentials } from "./users";

declare module "next-auth" {
  interface Session {
    user: { role: Role } & DefaultSession["user"];
  }
  interface User {
    role?: Role;
  }
}

const DEV_SECRET = "ciao-pro-secret-de-developpement-uniquement-jamais-en-production";

export function authSecret(env: Record<string, string | undefined> = process.env): string | undefined {
  if (env.AUTH_SECRET) return env.AUTH_SECRET;
  return env.NODE_ENV === "production" ? undefined : DEV_SECRET;
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  secret: authSecret(),
  trustHost: true,
  session: { strategy: "jwt", maxAge: 12 * 3600 },
  pages: { signIn: "/login" },
  providers: [
    Credentials({
      credentials: { email: { label: "Email" }, password: { label: "Mot de passe", type: "password" } },
      async authorize(credentials) {
        const { users } = loadUsers();
        const email = typeof credentials?.email === "string" ? credentials.email : "";
        const password = typeof credentials?.password === "string" ? credentials.password : "";
        const u = await verifyCredentials(email, password, users);
        return u ? { id: u.email, email: u.email, name: u.name, role: u.role } : null;
      },
    }),
  ],
  callbacks: {
    jwt({ token, user }) {
      if (user?.role) token.role = user.role;
      return token;
    },
    session({ session, token }) {
      if (isRole(token.role)) session.user.role = token.role;
      return session;
    },
  },
});
