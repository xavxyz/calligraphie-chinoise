---
name: verify-bascule-ouverture
description: Vérifie, dans tous les ordres d'événements, que la bascule de l'ouverture (data-arrived, data-travelling) laisse la bonne mise en page là où se trouve le lecteur. À employer après un changement de src/components/Opening.astro ou src/components/OpeningScroll.astro, ou pour un bug d'ancre, de retour en arrière, de rechargement ou de rotation qui laisse la page blanche ou sa fin invisible.
---

# Vérifier la bascule de l'ouverture

**La promesse.** Quand plus rien ne bouge, la mise en page posée sur `<html>` est celle de l'endroit où se trouve le lecteur.

**Si elle casse.** Le lecteur voit plus d'un écran de blanc à la place du titre (`data-arrived` posé alors que `scrollY < travel`), ou la fin du manifeste reste invisible (`data-travelling` posé alors que `scrollY >= travel`).

Le modèle TLA+ `Ouverture.tla`, à côté de ce fichier, décrit la bascule ; TLC en parcourt tous les ordres d'événements, dans les bornes de `Ouverture.cfg`. `PasDeBlanc` et `FinVisible` sont les deux moitiés de la promesse.

## Le changement touche-t-il ce code ?

Dernier commit où le modèle décrit le code : `1799285`. La commande compare elle-même, et répond `MODÈLE À REVOIR` si l'un des deux fichiers a changé depuis.

| Code couvert | Dans `Ouverture.tla` |
| --- | --- |
| `Opening.astro`, `<script is:inline>` : ce que posent une ancre ou un rechargement | `ChargementArrived`, `Init`, `Recharge` |
| `Opening.astro`, CSS de `--travel`, `[data-arrived]`, `[data-travelling]` | `Travel`, `PasDeBlanc`, `FinVisible` |
| `OpeningScroll.astro`, `follow` | `FollowTravelling`, `FollowArrived` |
| `OpeningScroll.astro`, `goToTarget` | `GoToTarget` |
| `OpeningScroll.astro`, `join`, et les écouteurs `scroll` et `resize` | `Load`, `Image` |
| `OpeningScroll.astro`, écouteur `hashchange` | `Hashchange` |
| `OpeningScroll.astro`, écouteur `pagehide` | `Recharger`, `Rouvrir` |

Chaque écouteur est une seule action, car JavaScript l'exécute d'un bloc. Le premier `<script is:inline>` d'`OpeningScroll.astro` (`fit`, l'échelle de départ) n'est pas couvert, mais y toucher demande aussi la relecture.

## Lancer

```sh
pnpm install --frozen-lockfile
node --run verify:opening                  # environ 2 s
node --run verify:opening -- --variantes   # les mêmes, plus sept versions cassées du modèle
node --run explore:opening                 # environ 10 s : le vrai code, sans TLA+
```

Il faut Java 11 ou plus (`brew install openjdk`) ; `JAVA=<chemin>` en désigne un autre. TLC 1.7.4 se télécharge une fois dans `.verify/tla`, et son empreinte est vérifiée.

`explore:opening` exécute le vrai script de la page dans un navigateur simulé, avec les mêmes bornes. Il dit si le modèle TLA+ raconte bien le code : les deux commandes doivent donner le même verdict.

## Après un changement du code couvert

1. `node --run verify:opening` répond `MODÈLE À REVOIR`.
2. Lire `git diff 1799285 -- src/components/Opening.astro src/components/OpeningScroll.astro`, et reporter le changement dans l'action que donne le tableau. Si le comportement ne change pas, il n'y a rien à reporter.
3. Relancer `node --run verify:opening -- --variantes` et `node --run explore:opening`. Les verdicts doivent s'accorder.
4. Garde changée ou nouvelle : refaire sa variante dans `VARIANTS`, dans `scripts/verify-opening.ts` et `scripts/explore-opening.ts`.
5. Avancer le commit écrit plus haut, seulement après avoir confirmé que le modèle décrit le code à ce nouveau commit.

## Lire le résultat

| Sortie | Sens |
| --- | --- |
| `VÉRIFIÉ` | aucun ordre d'événements ne casse la promesse, dans les bornes |
| `CONSTAT CONNU, et lui seul` | seul le défaut décrit plus bas est là |
| `CASSE NOUVELLE` | la promesse casse autrement : lire le chemin sous `Malgré lui`, sinon le premier |
| `MODÈLE À REVOIR` | le résultat au-dessus décrit l'ancien code : suivre la section précédente |
| `✗ NON VUE` | la vérification ne voit plus une panne qu'elle doit voir : la réparer avant de croire un `VÉRIFIÉ` |
| `ne se lit plus une fois dans…` | une variante ou le correctif ne correspond plus au texte : le refaire |

Code de sortie : 0 si tout tient et que le modèle est à jour, 1 pour un défaut ou un modèle à revoir, 2 si la commande n'a pas pu tourner.

Lire tout résultat du modèle avec le skill `/statechart` de pstack (`/pstack:statechart`) : il donne le plus court chemin de chaque défaut en mots simples et, quand tout tient, dessine les états si le modèle est assez petit. La sortie brute de TLC est dans `.verify/tla/<essai>/tlc.out`.

### Constat connu

Le 2026-12-26, le code casse la promesse (issue #8). L'écouteur `hashchange` pose `data-arrived`, puis appelle `goToTarget()`. Si l'adresse n'a pas d'ancre, ou une ancre inconnue, `goToTarget()` ne défile pas : aucun `scroll` ne vient appeler `follow()`, et l'attribut reste.

1. Ouvrir `/libre/`, rester en haut.
2. Passer à `/libre/#inconnue` dans la barre d'adresse. Autre chemin : aller à `/libre/#p5`, remonter en haut, puis « Précédent ».
3. L'écran est blanc jusqu'au prochain défilement.

Vu dans Chrome en 1440 et en 390 px. Le correctif proposé est `follow();` à la fin de cet écouteur ; il est dans `FIX`, dans les deux scripts. Une fois la page corrigée, reporter le correctif dans l'action `Hashchange` : les deux commandes doivent répondre `VÉRIFIÉ`. Retirer alors cette section.

## Vrai bug ou erreur du modèle ?

Si `explore:opening` ne trouve pas le même défaut, le modèle TLA+ ou le simulateur raconte mal le code : comparer l'action fautive à l'écouteur. S'il le trouve, rejouer le contre-exemple dans Chrome. Écrire `.verify/rejeu.ts` (hors de git), en remplaçant les gestes par ceux du récit :

```ts
import { readFileSync } from "node:fs";
import { openBrowser, settle } from "../scripts/render.ts";

const { origin } = JSON.parse(readFileSync(".verify/instance.json", "utf8"));
const browser = await openBrowser();
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  reducedMotion: "no-preference",
});
const page = await context.newPage();
await page.goto(`${origin}/libre/`);
await settle(page);
/* Suivre une ancre : location.hash. Défiler : page.mouse.wheel. Tourner : page.setViewportSize.
   Revenir : page.goBack. Recharger : page.reload. */
await page.evaluate(() => void (location.hash = "inconnue"));
await page.waitForTimeout(1000);
console.log(
  await page.evaluate(() => ({
    scrollY,
    travel: getComputedStyle(document.querySelector(".reading")!).getPropertyValue(
      "--travel-length",
    ),
    arrived: document.documentElement.hasAttribute("data-arrived"),
    travelling: document.documentElement.hasAttribute("data-travelling"),
  })),
);
await browser.close();
```

```sh
node --run verify -- launch
node .verify/rejeu.ts
node --run verify -- stop
```

- Chrome finit dans le même état : c'est un vrai bug. Le rapporter avec le récit, sans affaiblir `PasDeBlanc`, `FinVisible` ni le modèle.
- Chrome finit autrement : un ordre très serré peut manquer au rejeu. Comparer pas à pas. Ne corriger le modèle que si Chrome ou la norme HTML interdit l'un des pas, et l'écrire en commentaire.

## Mettre à jour `explore:opening`

Il lit le code lui-même ; seul son navigateur simulé peut vieillir.

- `le modèle ne connaît pas…` : ajouter l'appel à `sandbox`, dans `loadPage`.
- `n'envoie jamais l'événement…` : l'envoyer dans `explore`, puis l'ajouter à `seen`.
- `ne dit plus…`, ou un seuil changé : revoir `VIEWS`, `PLACES`, `PINNED` et `ASSUMED_CSS`, avec `Travel`, `Height` et `Places` dans le modèle TLA+.

## Bornes

Un `VÉRIFIÉ` vaut pour ce modèle, pas pour tout le site :

- deux vues d'un même téléphone, droit (`travel` 1055, hauteur 844) et couché (488, 390) ; cinq positions, une par intervalle entre les seuils ;
- trois adresses : sans ancre, `#p7`, `#inconnue` ; au plus deux `hashchange` en attente ;
- une ancre suivie, un retour, un défilement, une rotation, un rechargement ou un départ à tout moment, même avant `load`, sans limite de nombre ;
- dans `explore:opening` seulement, deux rappels identiques dus dans la même image comptent pour un ;
- un retour en arrière peut rendre n'importe quelle position, même jamais visitée : c'est plus large que la réalité.

Hors de portée : la page pendant qu'elle charge ou défile, l'endroit exact où mène une ancre, la place rendue après un rechargement (parcours `reprise` de `verify-calligraphie-libre`), les ancres dans la pastille de langue, le changement de langue, le cache avant/arrière du navigateur, le stockage refusé, « réduire les animations » et les navigateurs sans `animation-timeline`.
