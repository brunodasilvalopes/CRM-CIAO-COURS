/** La vraie lecture du mot de passe (flux Readable), sans doublure de readPassword. */
import { PassThrough, Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { readPasswordFrom, runUserAdd } from "@/scripts/user-add";

const sink = () => new PassThrough();

describe("readPasswordFrom", () => {
  it("lit la première ligne d'un flux (cas du pipe ou du fichier)", async () => {
    expect(await readPasswordFrom(Readable.from(["MonMotDePasse!\n"]), sink())).toBe("MonMotDePasse!");
  });

  it("entrée qui arrive en retard, en plusieurs morceaux", async () => {
    const input = new PassThrough();
    const p = readPasswordFrom(input, sink());
    setTimeout(() => input.write("MonMot"), 20);
    setTimeout(() => input.end("DePasse!\nligne2\n"), 40);
    expect(await p).toBe("MonMotDePasse!");
  });

  it("dernière ligne sans saut de ligne : lue quand même", async () => {
    expect(await readPasswordFrom(Readable.from(["sanssautdeligne"]), sink())).toBe("sanssautdeligne");
  });

  it("entrée vide : chaîne vide", async () => {
    expect(await readPasswordFrom(Readable.from([]), sink())).toBe("");
  });

  it("runUserAdd de bout en bout avec la vraie lecture : code 0 et hash bcrypt", async () => {
    const out: string[] = [];
    const code = await runUserAdd(["bob@example.com", "ops", "Bob", "Test"], {
      log: (m) => out.push(m),
      error: (m) => out.push(m),
      readPassword: () => readPasswordFrom(Readable.from(["MonMotDePasse!\n"]), sink()),
    });
    expect(code).toBe(0);
    const user = JSON.parse(out[1]);
    expect(user).toMatchObject({ email: "bob@example.com", role: "ops", name: "Bob Test" });
    expect(user.passwordHash).toMatch(/^\$2[aby]\$10\$/);
  });
});
