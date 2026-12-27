/**
 * Explore tous les ordres d'événements de la bascule de l'ouverture, sur le vrai script de la page.
 * Le mode d'emploi : .claude/skills/verify-bascule-ouverture/SKILL.md
 * node --run explore:opening [-- --variantes]
 *
 * Le code exploré est celui de Opening.astro et d'OpeningScroll.astro, lu dans les sources. Seul le
 * navigateur est un modèle : défilement, ancres, historique, rotation, chargement, images.
 */
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import ts from "typescript";

/* ── Le code de la page ─────────────────────────────────────────────────────────────────────────── */

const HEAD_FILE = "src/components/Opening.astro";
const SCROLL_FILE = "src/components/OpeningScroll.astro";

/** Le seul script du fichier qui porte cette balise ouvrante, sans ses types. */
function script(file: string, tag: string): string {
  const found = readFileSync(file, "utf8").split(`${tag}\n`);
  if (found.length !== 2) throw new Error(`${file} : ${found.length - 1} « ${tag} » au lieu d'un.`);
  return found[1]!.slice(0, found[1]!.indexOf("</script>"));
}
/** Le CSS que le modèle du navigateur suppose : s'il change, le modèle est à revoir avant le code. */
const ASSUMED_CSS = [
  "--travel: round(up, 125svh, 1px);",
  "position: sticky;",
  "top: calc(4rem + 2px);",
  ":root[data-travelling] .thesis ~ * {",
  ":root[data-arrived] {",
  "position: static;",
  "margin-top: var(--travel);",
];
function checkCss() {
  const css = readFileSync(HEAD_FILE, "utf8");
  for (const rule of ASSUMED_CSS.filter((rule) => !css.includes(rule))) {
    throw new Error(`${HEAD_FILE} ne dit plus « ${rule} » : revoir le modèle du navigateur.`);
  }
}
const compile = (source: string) =>
  ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
  }).outputText;

/**
 * Les variables que le script garde d'un événement à l'autre : elles font partie de l'état. Une
 * constante qui contient des données changeantes échapperait à l'état : on la refuse.
 */
function stateVariables(source: string): string[] {
  const names: string[] = [];
  const { statements } = ts.createSourceFile("script.ts", source, ts.ScriptTarget.ESNext);
  for (const { declarationList } of statements.filter(ts.isVariableStatement)) {
    const constant = declarationList.flags & ts.NodeFlags.Const;
    for (const { name, initializer } of declarationList.declarations) {
      const container =
        initializer &&
        (ts.isNewExpression(initializer) ||
          ts.isArrayLiteralExpression(initializer) ||
          ts.isObjectLiteralExpression(initializer));
      if (!ts.isIdentifier(name) || (constant && container)) {
        throw new Error(`${SCROLL_FILE} garde un état que l'exploration ne sait pas suivre.`);
      }
      if (!constant) names.push(name.text);
    }
  }
  return names;
}

/* ── Le navigateur, en modèle ───────────────────────────────────────────────────────────────────── */

/** Un téléphone droit, puis couché. `travel` est round(up, 125svh, 1px), d'Opening.astro. */
const VIEWS = [
  { name: "droit", travel: 1055, height: 844 },
  { name: "couché", travel: 488, height: 390 },
];
/** Une position par intervalle entre les seuils `travel` et `travel + innerHeight` des deux vues. */
const P7 = 6000;
const PLACES = [0, 488, 879, 1055, P7];
/** Sans ancre, un paragraphe qui existe, une ancre qui n'existe pas. */
const HASHES = ["", "#p7", "#inconnue"];
/** `main` commence sous la pastille : `top: calc(4rem + 2px)`. */
const PINNED = 66;
const SCROLL_MARGIN = 96;

type Callback = () => void;
type State = {
  view: number;
  /** Où en est le chargement : l'événement `load` est encore à venir, ou non. */
  loaded: boolean;
  type: "navigate" | "reload";
  hash: string;
  /** Le lecteur a suivi une ancre dans cette page : il peut revenir en arrière. */
  followed: boolean;
  y: number;
  /** Le navigateur défile de lui-même vers cette position : ancre, retour, rechargement. */
  glide: number | null;
  attributes: string[];
  session: Record<string, string>;
  variables: unknown[];
  /** Les événements dus. */
  scroll: boolean;
  resize: boolean;
  hashchange: number;
  frames: Callback[];
};
type Page = {
  listeners: Map<string, Callback[]>;
  read(): unknown[];
  write(values: unknown[]): void;
};
type Node = { state: State; page: Page; from?: Node; step: string; reader: string };

/** L'état que les objets du navigateur lisent et changent pendant un pas. */
let now: State;

const cssTravel = () => VIEWS[now.view]!.travel;
const has = (name: string) => now.attributes.includes(name);
function toggle(name: string, on: boolean) {
  now.attributes = now.attributes.filter((other) => other !== name);
  if (on) now.attributes = [...now.attributes, name].sort();
}
function moveTo(y: number) {
  if (y === now.y) return;
  now.y = y;
  now.scroll = true;
}
/** Un style écrit par le script n'entre pas dans l'état : le lire fausserait l'exploration. */
const writeOnlyStyle = new Proxy(
  { removeProperty() {}, setProperty() {} } as Record<string, unknown>,
  {
    get(target, name) {
      if (name in target) return target[name as string];
      throw new Error(`le script lit style.${String(name)}, que le modèle ne suit pas`);
    },
    set: () => true,
  },
);
const attributeOf = (name: string) =>
  `data-${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;

/** Charge la page : exécute le script de <head>, puis celui d'OpeningScroll. */
function loadPage(source: Source): Page {
  const listeners = new Map<string, Callback[]>();
  class HTMLElement {
    offsetTop = 0;
    offsetParent: HTMLElement | null = null;
  }
  const root = {
    style: writeOnlyStyle,
    dataset: new Proxy(
      {},
      {
        get: (_, name) => (has(attributeOf(String(name))) ? "" : undefined),
        set: (_, name) => (toggle(attributeOf(String(name)), true), true),
        deleteProperty: (_, name) => (toggle(attributeOf(String(name)), false), true),
      },
    ),
    hasAttribute: has,
    toggleAttribute: (name: string, on = !has(name)) => (toggle(name, on), on),
    setAttribute: (name: string) => toggle(name, true),
    removeAttribute: (name: string) => toggle(name, false),
  };
  const reading = new HTMLElement();
  const main = Object.defineProperty(new HTMLElement(), "offsetTop", {
    /* Arrivée, `margin-top: --travel` ; sinon `position: sticky`, qui suit le défilement. */
    get: () => PINNED + (has("data-arrived") ? cssTravel() : Math.min(now.y, cssTravel())),
  });
  const paragraph = Object.defineProperty(new HTMLElement(), "offsetTop", {
    get: () => P7 + SCROLL_MARGIN - PINNED - cssTravel(),
  });
  paragraph.offsetParent = main;
  const known = (what: string, value: unknown) => {
    if (value === undefined) throw new Error(`le modèle ne connaît pas ${what}`);
    return value;
  };
  const sandbox = {
    HTMLElement,
    document: {
      documentElement: root,
      get readyState() {
        return now.loaded ? "complete" : "interactive";
      },
      querySelector: (selector: string) =>
        known(
          `querySelector("${selector}")`,
          { ".reading": reading, ":target": now.hash === "#p7" ? paragraph : null }[selector],
        ),
    },
    getComputedStyle: (element: unknown) =>
      element === reading
        ? { getPropertyValue: () => `${cssTravel()}px` }
        : { scrollMarginTop: `${SCROLL_MARGIN}px` },
    addEventListener: (type: string, listener: Callback) =>
      listeners.set(type, [...(listeners.get(type) ?? []), listener]),
    /* Dû deux fois dans la même image, un même rappel n'est gardé qu'une fois : sinon la file grandit sans fin. */
    requestAnimationFrame: (callback: Callback) => {
      if (!now.frames.some((due) => String(due) === String(callback))) now.frames.push(callback);
    },
    scrollTo: ({ top }: { top: number }) => {
      now.glide = null;
      moveTo(Math.max(0, top));
    },
    performance: { getEntriesByType: () => [{ type: now.type }] },
    sessionStorage: {
      getItem: (key: string) => now.session[key] ?? null,
      setItem: (key: string, value: string) => (now.session = { ...now.session, [key]: value }),
      removeItem: (key: string) => {
        const { [key]: _, ...rest } = now.session;
        now.session = rest;
      },
    },
    location: {
      get hash() {
        return now.hash;
      },
    },
    CSS: { supports: () => true },
    matchMedia: () => ({ matches: true }),
    get scrollY() {
      return now.y;
    },
    get innerHeight() {
      return VIEWS[now.view]!.height;
    },
  };
  const context = vm.createContext(sandbox);
  vm.runInContext(`"use strict";${compile(source.head)}`, context, { filename: HEAD_FILE });
  vm.runInContext(`"use strict";${compile(source.scroll)}`, context, { filename: SCROLL_FILE });
  const names = stateVariables(source.scroll).join(",");
  const access = vm.runInContext(
    `({ read: () => [${names}], write: (values) => { [${names}] = values; } })`,
    context,
  ) as Pick<Page, "read" | "write">;
  now.variables = [...access.read()];
  const seen = new Set(["load", "scroll", "resize", "hashchange", "pagehide"]);
  for (const type of listeners.keys()) {
    if (!seen.has(type)) throw new Error(`le modèle n'envoie jamais l'événement ${type}`);
  }
  return { listeners, ...access };
}

/* ── La propriété ───────────────────────────────────────────────────────────────────────────────── */

const atRest = ({ loaded, glide, scroll, resize, hashchange, frames }: State) =>
  loaded && glide === null && !scroll && !resize && hashchange === 0 && frames.length === 0;

/** Au repos, la mise en page est celle de l'endroit où se trouve le lecteur. */
function harm({ attributes, y, view }: State): string | undefined {
  const { travel } = VIEWS[view]!;
  if (attributes.includes("data-arrived") && y < travel) {
    return `data-arrived est posé alors que scrollY = ${y} < travel = ${travel} : du blanc à la place du titre.`;
  }
  if (attributes.includes("data-travelling") && y >= travel) {
    return `data-travelling est posé alors que scrollY = ${y} ≥ travel = ${travel} : la fin de la page reste invisible.`;
  }
  return undefined;
}

/* ── L'exploration ──────────────────────────────────────────────────────────────────────────────── */

const keyOf = ({ frames, ...state }: State) => JSON.stringify([state, frames.map(String)]);

type Source = { head: string; scroll: string };
type Result = { failures: { reader: string; story: string }[]; summary: string };

/** Parcourt tous les états, ou s'arrête au premier contre-exemple. */
function explore(source: Source, firstOnly = false): Result {
  const pages = new Map<string, { page: Page; state: State }>();
  const nodes = new Map<string, Node>();
  const queue: Node[] = [];
  /* En largeur : le premier nœud fautif d'un geste en est le plus court chemin. */
  const failures = new Map<string, Node>();
  let steps = 0;
  let rests = 0;

  function reach(state: State, page: Page, step: string, reader: string, from?: Node) {
    steps++;
    const key = keyOf(state);
    if (nodes.has(key)) return;
    const node: Node = { state, page, step, reader, ...(from && { from }) };
    nodes.set(key, node);
    queue.push(node);
    if (!atRest(state)) return;
    rests++;
    const broken = harm(state);
    const failure = `${reader} · ${broken?.split(" ")[0]}`;
    if (broken && !failures.has(failure)) failures.set(failure, node);
  }

  /** Une page neuve. Le même chargement donne le même départ : on ne l'exécute qu'une fois. */
  function open(start: Pick<State, "view" | "type" | "hash" | "session">, restored: number | null) {
    const key = JSON.stringify(start);
    let opened = pages.get(key);
    if (!opened) {
      now = {
        ...start,
        loaded: false,
        followed: false,
        y: 0,
        glide: null,
        attributes: [],
        variables: [],
        scroll: false,
        resize: false,
        hashchange: 0,
        frames: [],
      };
      const page = loadPage(source);
      opened = { page, state: now };
      pages.set(key, opened);
    }
    const glide = restored ?? (start.hash === "#p7" ? P7 : null);
    return {
      page: opened.page,
      state: { ...opened.state, frames: [...opened.state.frames], glide },
    };
  }

  /** Un pas : repart de l'état du nœud, le change, et range l'état obtenu. */
  function act(node: Node, step: string, change: () => void, reader = node.reader) {
    now = { ...node.state, frames: [...node.state.frames] };
    node.page.write(now.variables);
    change();
    now.variables = [...node.page.read()];
    reach(now, node.page, step, reader, node);
  }

  for (const view of VIEWS.keys()) {
    for (const hash of HASHES) {
      const { page, state } = open({ view, type: "navigate", hash, session: {} }, null);
      const step = `Le lecteur ouvre /${hash}, téléphone ${VIEWS[view]!.name}.`;
      reach(state, page, step, "ouvrir");
    }
  }

  /* La file s'allonge pendant le parcours. */
  for (const node of queue) {
    if (firstOnly && failures.size > 0) break;
    const { state, page } = node;
    const send = (type: string) => page.listeners.get(type)?.forEach((listener) => listener());

    /* Ce que fait le lecteur, à tout moment. */
    for (const place of PLACES.filter((place) => place !== state.y)) {
      act(
        node,
        `Le lecteur défile jusqu'à scrollY = ${place}.`,
        () => {
          now.glide = null;
          moveTo(place);
        },
        "défiler",
      );
    }
    if (state.hashchange < 2) {
      for (const hash of HASHES.filter((hash) => hash !== "" && hash !== state.hash)) {
        act(
          node,
          `Le lecteur suit ${hash}.`,
          () => {
            now.followed = true;
            now.hash = hash;
            now.hashchange++;
            if (hash === "#p7") now.glide = P7;
          },
          `suivre ${hash}`,
        );
      }
      /* Il avait pu quitter l'entrée précédente à n'importe quelle position : on les essaie toutes. */
      for (const hash of state.followed ? HASHES.filter((hash) => hash !== state.hash) : []) {
        for (const place of PLACES) {
          act(
            node,
            `Le lecteur revient en arrière à /${hash}, qu'il avait quitté à scrollY = ${place}.`,
            () => {
              now.hash = hash;
              now.hashchange++;
              now.glide = place === state.y ? null : place;
            },
            "revenir en arrière",
          );
        }
      }
    }
    act(
      node,
      "Le lecteur tourne son téléphone.",
      () => {
        now.view = 1 - state.view;
        now.resize = true;
      },
      "tourner le téléphone",
    );
    for (const type of ["reload", "navigate"] as const) {
      now = { ...state, frames: [] };
      page.write(state.variables);
      send("pagehide");
      const { session } = now;
      const hash = type === "reload" ? state.hash : "";
      const step =
        type === "reload"
          ? `Le lecteur recharge la page à scrollY = ${state.y}.`
          : "Le lecteur quitte la page et rouvre /.";
      /* Le navigateur rend l'ancienne position à une page rechargée, ou ne le fait pas. */
      for (const restored of type === "reload" && state.y > 0 ? [null, state.y] : [null]) {
        const next = open({ view: state.view, type, hash, session }, restored);
        reach(next.state, next.page, step, type === "reload" ? "recharger" : "rouvrir", node);
      }
    }

    /* Ce que fait le navigateur. */
    const { glide } = state;
    if (glide !== null) {
      const between = PLACES.filter((place) => (place - state.y) * (place - glide) < 0);
      for (const place of [...between, glide]) {
        act(node, `Le navigateur défile de lui-même jusqu'à scrollY = ${place}.`, () => {
          if (place === glide) now.glide = null;
          moveTo(place);
        });
      }
    }
    if (!state.loaded) {
      act(node, "load", () => {
        now.loaded = true;
        send("load");
      });
    }
    if (state.hashchange > 0) {
      act(node, `hashchange, à scrollY = ${state.y}`, () => {
        now.hashchange--;
        send("hashchange");
      });
    }
    if (state.resize || state.scroll || state.frames.length > 0) {
      const due = [
        state.resize && "resize",
        state.scroll && "scroll",
        state.frames.length > 0 && "requestAnimationFrame",
      ].filter((name) => name !== false);
      /* Dans une image, l'ordre est celui de la norme HTML, et rien ne s'intercale. */
      act(node, `Nouvelle image : ${due.join(", puis ")}, à scrollY = ${state.y}`, () => {
        if (now.resize) {
          now.resize = false;
          send("resize");
        }
        if (now.scroll) {
          now.scroll = false;
          send("scroll");
        }
        const frames = now.frames;
        now.frames = [];
        for (const frame of frames) frame();
      });
    }
  }

  return {
    failures: [...failures.values()].map((node) => ({ reader: node.reader, story: tell(node) })),
    summary: `${count(nodes.size)} états, ${count(steps)} pas, ${count(rests)} états au repos`,
  };
}

const count = (n: number) => n.toLocaleString("fr-FR");
function tell(node: Node) {
  const path: Node[] = [];
  for (let at: Node | undefined = node; at; at = at.from) path.unshift(at);
  const lines = path.map(({ step, state }, index) => {
    const layout = state.attributes.join(" ") || "aucun attribut";
    return `  ${index + 1}. ${step}\n     → scrollY = ${state.y}, ${layout}`;
  });
  return `${lines.join("\n")}\n  Au repos : ${harm(node.state)}`;
}

/* ── Le correctif proposé, et les variantes cassées ─────────────────────────────────────────────── */

type Edit = { from: string; to: string };
function edit(source: string, { from, to }: Edit): string {
  if (source.split(from).length !== 2) {
    throw new Error(
      `« ${from} » ne se lit plus une fois dans ${SCROLL_FILE} : variante à refaire.`,
    );
  }
  return source.replace(from, () => to);
}

/** Le constat connu : `hashchange` pose data-arrived, même quand l'ancre n'existe pas. */
const FIX: Edit = {
  from: `root.dataset.arrived = "";\n    goToTarget();\n`,
  to: `root.dataset.arrived = "";\n    goToTarget();\n    follow();\n`,
};
/** Chaque variante retire ou change une garde du vrai code. L'exploration doit toutes les refuser. */
const VARIANTS: Record<string, Edit> = {
  "resize ne remesure plus travel": {
    from: "    travel = measure();\n    follow();\n",
    to: "    follow();\n",
  },
  "resize n'appelle plus follow": {
    from: "    travel = measure();\n    follow();\n",
    to: "    travel = measure();\n",
  },
  "join n'appelle plus follow": {
    from: `root.style.removeProperty("scroll-behavior");\n    follow();\n`,
    to: `root.style.removeProperty("scroll-behavior");\n`,
  },
  "join oublie de finir (joining reste vrai)": { from: "    joining = false;\n", to: "" },
  "follow bascule trop tôt, avant travel": {
    from: "scrollY > travel + innerHeight",
    to: "scrollY > travel - innerHeight",
  },
  "follow garde data-travelling à travel": {
    from: "scrollY < travel);",
    to: "scrollY <= travel);",
  },
  "follow n'écoute plus scroll": {
    from: `  addEventListener("scroll", follow, { passive: true });\n`,
    to: "",
  },
};

/* ── La commande ────────────────────────────────────────────────────────────────────────────────── */

async function main() {
  const asked = process.argv.slice(2);
  if (asked.some((argument) => argument !== "--variantes")) {
    console.error("Usage : node --run explore:opening [-- --variantes]");
    process.exitCode = 2;
    return;
  }
  checkCss();
  const source: Source = {
    head: script(HEAD_FILE, "<script is:inline>"),
    scroll: script(SCROLL_FILE, "<script>"),
  };
  /* Le code corrigé s'explore en même temps, tant que le correctif n'est pas dans la page. */
  const corrected =
    source.scroll.includes(FIX.to) || !source.scroll.includes(FIX.from)
      ? undefined
      : { ...source, scroll: edit(source.scroll, FIX) };
  const inWorker = (workerData: Source) =>
    new Promise<Result>((resolve, reject) =>
      new Worker(import.meta.filename, { workerData })
        .once("message", resolve)
        .once("error", reject),
    );
  const [fixed, real] = await Promise.all([corrected && inWorker(corrected), explore(source)]);

  console.log(`Code de la page : ${real.summary}.`);
  for (const { reader, story } of real.failures) {
    console.log(`\nContre-exemple, dernier geste « ${reader} » :\n${story}`);
  }
  if (real.failures.length === 0) {
    console.log("VÉRIFIÉ : au repos, la mise en page est celle de la position du lecteur.");
  } else {
    process.exitCode = 1;
    if (fixed?.failures.length === 0) {
      console.log(
        `\nCONSTAT CONNU, et lui seul : avec follow() à la fin de hashchange, tout passe (${fixed.summary}).`,
      );
    } else {
      console.log("\nCASSE NOUVELLE : le correctif du constat connu ne suffit pas.");
      for (const { story } of fixed?.failures ?? []) console.log(`\nMalgré lui :\n${story}`);
    }
  }

  if (asked.length === 0) return;
  const base = real.failures.length === 0 ? source : corrected;
  if (!base || (fixed && base === corrected && fixed.failures.length > 0)) {
    console.log("\nVariantes non jouées : il faut d'abord un code de départ qui passe.");
    return;
  }
  console.log("\nVariantes cassées :");
  for (const [name, change] of Object.entries(VARIANTS)) {
    const [failure] = explore({ ...base, scroll: edit(base.scroll, change) }, true).failures;
    if (!failure) process.exitCode = 1;
    console.log(failure ? `\n✓ refusée : ${name}\n${failure.story}` : `\n✗ NON VUE : ${name}`);
  }
}

if (isMainThread) await main();
else parentPort!.postMessage(explore(workerData as Source));
