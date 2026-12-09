/**
 * `pnpm user:add <email> <role> [nom]` : demande le mot de passe, affiche la ligne JSON (hash bcrypt)
 * à ajouter au tableau TEAM_USERS_JSON. Rien n'est écrit sur disque.
 */
import bcrypt from "bcryptjs";
import { createInterface } from "node:readline";
import { consoleIo, isMain, runMain, type Io } from "../lib/cli";
import { isRole, ROLES } from "../lib/roles";
import { isValidEmail } from "../lib/rules/quality";
import type { TeamUser } from "../lib/users";

export async function buildUserLine(input: { email: string; role: string; password: string; name?: string }): Promise<TeamUser> {
  const email = input.email.trim().toLowerCase();
  if (!isValidEmail(email)) throw new Error(`email invalide : ${input.email}`);
  if (!isRole(input.role)) throw new Error(`rôle inconnu « ${input.role} » (attendu : ${ROLES.join(", ")})`);
  if (input.password.length < 8) throw new Error("mot de passe trop court (8 caractères minimum)");
  const name = input.name?.trim() || email.split("@")[0];
  return { email, name, role: input.role, passwordHash: await bcrypt.hash(input.password, 10) };
}

/**
 * Lit la première ligne du flux. On résout AVANT rl.close() : close() émet « close » tout de suite, et
 * l'ancien code résolvait alors "" avant la ligne lue (mot de passe toujours vide).
 */
export function readPasswordFrom(input: NodeJS.ReadableStream, prompt: NodeJS.WritableStream): Promise<string> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value: string) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    const rl = createInterface({ input, terminal: false });
    prompt.write("Mot de passe (8 caractères minimum) : ");
    rl.once("line", (line) => {
      finish(line);
      rl.close();
    });
    rl.once("close", () => finish(""));
  });
}

const readPasswordFromStdin = () => readPasswordFrom(process.stdin, process.stderr);

export async function runUserAdd(
  args: string[],
  io: Io & { readPassword: () => Promise<string> } = { ...consoleIo, readPassword: readPasswordFromStdin },
): Promise<number> {
  const [email, role, ...name] = args;
  if (!email || !role) {
    io.error(`Usage : pnpm user:add <email> <${ROLES.join("|")}> [nom]`);
    return 1;
  }
  try {
    const line = await buildUserLine({ email, role, name: name.join(" "), password: await io.readPassword() });
    io.log("Ajoutez cet objet au tableau TEAM_USERS_JSON :");
    io.log(JSON.stringify(line));
    return 0;
  } catch (e) {
    io.error(`Erreur : ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}

if (isMain(import.meta.url)) runMain(() => runUserAdd(process.argv.slice(2)));
