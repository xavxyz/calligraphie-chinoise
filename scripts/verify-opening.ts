/**
 * Vérifie avec TLC le modèle TLA+ de la bascule de l'ouverture.
 * Le mode d'emploi : .claude/skills/verify-bascule-ouverture/SKILL.md
 * node --run verify:opening [-- --variantes]
 */
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const SKILL = ".claude/skills/verify-bascule-ouverture";
const COVERED = ["src/components/Opening.astro", "src/components/OpeningScroll.astro"];
const HOME = resolve(".verify/tla");
const TLC = {
  url: "https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar",
  sha256: "936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88",
  file: join(HOME, "tla2tools-1.7.4.jar"),
};
const JAVA = process.env["JAVA"] || "java";

type Edit = [from: string, to: string];
const FOLLOW: Edit[] = [
  ["travelling' = FollowTravelling(scrollY', travel')", "travelling' = travelling"],
  ["arrived' = FollowArrived(scrollY', travel')", "arrived' = arrived"],
];
/** Le correctif du constat connu : follow() à la fin de l'écouteur hashchange. */
const FIX: Edit[] = [
  ["arrived' = TRUE\n", "arrived' = (joining \\/ FollowArrived(scrollY', travel))\n"],
  [
    "travelling' = travelling\n",
    "travelling' = IF joining THEN travelling ELSE FollowTravelling(scrollY', travel)\n",
  ],
];
/** Chaque variante retire ou change une garde du code. TLC doit toutes les refuser. */
const VARIANTS: Record<string, Edit[]> = {
  "resize ne remesure plus travel": [["IF resize THEN Travel[vue] ELSE travel", "travel"]],
  "resize n'appelle plus follow": [["/\\ IF joining\n", "/\\ IF joining \\/ ~scroll\n"]],
  "join n'appelle plus follow": FOLLOW,
  "join oublie de finir (joining reste vrai)": [
    ...FOLLOW,
    ["joining' = FALSE\n", "joining' = joining\n"],
  ],
  "follow bascule trop tôt, avant travel": [["y > t + Height[vue]", "y > t - Height[vue]"]],
  "follow garde data-travelling à travel": [["== y < t\n", "== y <= t\n"]],
  "follow n'écoute plus scroll": [["/\\ IF joining\n", "/\\ IF joining \\/ ~resize\n"]],
};
function edit(spec: string, edits: Edit[]): string {
  return edits.reduce((text, [from, to]) => {
    if (text.split(from).length !== 2) {
      throw new Error(`« ${from.trim()} » ne se lit plus une fois dans Ouverture.tla.`);
    }
    return text.replace(from, () => to);
  }, spec);
}

async function prepare() {
  mkdirSync(HOME, { recursive: true });
  try {
    execFileSync(JAVA, ["-version"], { stdio: "ignore" });
  } catch {
    throw new Error(
      "Java ne répond pas : installer un JDK 11 ou plus, ou donner son chemin dans JAVA.",
    );
  }
  const intact = (data: Uint8Array) =>
    createHash("sha256").update(data).digest("hex") === TLC.sha256;
  if (existsSync(TLC.file) && intact(readFileSync(TLC.file))) return;
  const response = await fetch(TLC.url);
  if (!response.ok) throw new Error(`TLC : ${response.status} ${TLC.url}`);
  const jar = new Uint8Array(await response.arrayBuffer());
  if (!intact(jar)) throw new Error("tla2tools.jar n'a pas l'empreinte attendue.");
  writeFileSync(TLC.file, jar);
}

type Result = { broken?: string; story: string; states: string };

/** Un seul fil : TLC va alors en largeur, et le contre-exemple est le plus court. */
function check(name: string, spec: string): Promise<Result> {
  const folder = join(HOME, name);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "Ouverture.tla"), spec);
  writeFileSync(join(folder, "Ouverture.cfg"), readFileSync(join(SKILL, "Ouverture.cfg")));
  const args = ["-XX:+UseParallelGC", "-Xmx1500m", "-cp", TLC.file, "tlc2.TLC", "-workers", "1"];
  return new Promise((done, fail) =>
    execFile(JAVA, [...args, "Ouverture"], { cwd: folder, maxBuffer: 2 ** 26 }, (error, output) => {
      writeFileSync(join(folder, "tlc.out"), output);
      const broken = /Invariant (\w+) is violated/.exec(output)?.[1];
      const passed = output.includes("No error has been found");
      if (!broken && !passed) {
        return fail(new Error(`TLC s'est arrêté (${error?.message}) : ${folder}/tlc.out`));
      }
      const states = [...output.matchAll(/([\d,]+) distinct states found/g)].at(-1)?.[1] ?? "?";
      done({ ...(broken && { broken }), story: tell(output), states });
    }),
  );
}

/** Le chemin donné par TLC : l'action, puis ce que voit le lecteur. */
function tell(output: string): string {
  return [...output.matchAll(/State (\d+): <(\w+)[^>]*>\n((?:\/\\ .*\n)+)/g)]
    .map(([, number, action, values]) => {
      const value = (name: string) => new RegExp(`^/\\\\ ${name} = (.*)$`, "m").exec(values!)?.[1];
      const shown = ["scrollY", "vue", "hash", "arrived", "travelling"];
      const state = shown.map((name) => `${name} = ${value(name)}`).join(", ");
      return `  ${number}. ${action === "Initial" ? "Ouverture de la page" : action}\n     → ${state}`;
    })
    .join("\n");
}

/** Le code couvert a-t-il changé depuis le commit que décrit le modèle ? */
function drift(): string | undefined {
  const commit = /décrit le code : `([0-9a-f]{7,40})`/.exec(
    readFileSync(join(SKILL, "SKILL.md"), "utf8"),
  )?.[1];
  if (!commit) throw new Error("Le commit de synchronisation manque dans SKILL.md.");
  const changed = execFileSync("git", ["diff", "--name-only", commit, "--", ...COVERED], {
    encoding: "utf8",
  }).trim();
  return changed && `${changed.split("\n").join(", ")} : changé depuis ${commit}`;
}

async function main() {
  const asked = process.argv.slice(2);
  if (asked.some((argument) => argument !== "--variantes")) {
    throw new Error("Usage : node --run verify:opening [-- --variantes]");
  }
  await prepare();
  const spec = readFileSync(join(SKILL, "Ouverture.tla"), "utf8");
  /* Une fois le défaut corrigé dans le modèle, le correctif n'a plus à s'y lire. */
  const fixable = FIX.every(([from]) => spec.split(from).length === 2);
  const corrected = fixable ? edit(spec, FIX) : undefined;
  const [real, fixed] = await Promise.all([
    check("modele", spec),
    corrected ? check("corrige", corrected) : undefined,
  ]);

  let passes = !real.broken;
  if (!real.broken) {
    console.log(`VÉRIFIÉ : PasDeBlanc et FinVisible tiennent dans ${real.states} états.`);
  } else {
    console.log(`${real.broken} ne tient pas :\n${real.story}\n`);
    if (fixed && !fixed.broken) {
      console.log(
        `CONSTAT CONNU, et lui seul : avec follow() à la fin de hashchange, tout tient (${fixed.states} états).`,
      );
    } else {
      console.log("CASSE NOUVELLE : le correctif du constat connu ne suffit pas.");
      if (fixed) console.log(`Malgré lui, ${fixed.broken} ne tient pas :\n${fixed.story}`);
    }
  }
  const changed = drift();
  if (changed) {
    passes = false;
    console.log(
      `\nMODÈLE À REVOIR : ${changed}. Ce résultat décrit l'ancien code tant que Ouverture.tla n'est pas relu.`,
    );
  }

  if (asked.length > 0) {
    const base = real.broken ? corrected : spec;
    if (!base || (real.broken && fixed?.broken)) {
      throw new Error("Variantes non jouées : il faut d'abord un modèle de départ qui passe.");
    }
    console.log("\nVariantes cassées :");
    const variants = Object.entries(VARIANTS);
    /* Trois TLC à la fois, pour ne pas saturer la machine. */
    for (let i = 0; i < variants.length; i += 3) {
      const results = await Promise.all(
        variants.slice(i, i + 3).map(async ([name, edits], index) => ({
          name,
          ...(await check(`variante-${i + index + 1}`, edit(base, edits))),
        })),
      );
      for (const { name, broken, story } of results) {
        if (!broken) passes = false;
        console.log(
          broken ? `\n✓ refusée : ${name} (${broken})\n${story}` : `\n✗ NON VUE : ${name}`,
        );
      }
    }
  }
  if (!passes) process.exitCode = 1;
}

try {
  await main();
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 2;
}
