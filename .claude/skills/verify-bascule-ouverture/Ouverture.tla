----------------------------- MODULE Ouverture -----------------------------
(* La bascule de l'ouverture : quelle mise en page porte <html>, et où est le lecteur.
   Code : src/components/Opening.astro (script de <head>, CSS) et
   src/components/OpeningScroll.astro (second script). Un événement du navigateur est une action :
   un écouteur JavaScript s'exécute d'un bloc, rien ne s'y intercale. *)
EXTENDS Integers

CONSTANTS
  Rien,      \* null : pas de position
  Places,    \* une position par intervalle entre les seuils de Travel et Height
  MaxHashchange

\* Un téléphone droit, puis couché. Travel : --travel, round(up, 125svh, 1px). Height : innerHeight.
Vues == {"droit", "couche"}
Travel == [droit |-> 1055, couche |-> 488]
Height == [droit |-> 844, couche |-> 390]

\* Sans ancre, un paragraphe qui existe, une ancre qui n'existe pas.
Hashes == {"", "#p7", "#inconnue"}
P7 == 6000

VARIABLES
  vue,
  charge,      \* "load" à venir, "image" : join() attend son requestAnimationFrame, "fini"
  hash,        \* location.hash
  ancreSuivie, \* le lecteur peut revenir en arrière dans la même page
  scrollY,
  glisse,      \* le navigateur défile de lui-même vers cette position
  arrived,     \* data-arrived
  travelling,  \* data-travelling
  travel,      \* la variable du script, mesurée au chargement et à resize
  joining,
  saved,       \* sessionStorage "reading-position", tant que join() peut encore la lire
  scroll, resize, hashchange  \* les événements dus

vars == <<vue, charge, hash, ancreSuivie, scrollY, glisse, arrived, travelling, travel, joining,
          saved, scroll, resize, hashchange>>

---------------------------------------------------------------------------
(* follow(), quand joining est faux *)
FollowTravelling(y, t) == y < t
FollowArrived(y, t) == t > 0 /\ y > t + Height[vue]

(* goToTarget() : sans :target, elle ne défile pas *)
GoToTarget(y) == IF hash = "#p7" THEN P7 ELSE y

---------------------------------------------------------------------------
(* Le chargement : le script de <head>, puis celui d'OpeningScroll, avant tout événement.
   h : l'ancre ; s : la position gardée, lue seulement si le type n'est pas "navigate". *)
ChargementArrived(h, s) == h # "" \/ s # Rien

Init ==
  /\ vue \in Vues
  /\ hash \in Hashes
  /\ charge = "load"
  /\ ancreSuivie = FALSE
  /\ scrollY = 0
  /\ glisse = IF hash = "#p7" THEN P7 ELSE Rien
  /\ saved = Rien
  /\ arrived = ChargementArrived(hash, Rien)
  /\ travelling = ~ChargementArrived(hash, Rien)
  /\ joining = ChargementArrived(hash, Rien)
  /\ travel = Travel[vue]
  /\ scroll = FALSE /\ resize = FALSE /\ hashchange = 0

(* pagehide, puis une page neuve à la même adresse. *)
Recharge(s, restauree) ==
  /\ charge' = "load"
  /\ ancreSuivie' = FALSE
  /\ scrollY' = 0
  /\ saved' = s
  /\ arrived' = ChargementArrived(hash', s)
  /\ travelling' = ~ChargementArrived(hash', s)
  /\ joining' = ChargementArrived(hash', s)
  /\ travel' = Travel[vue]
  /\ glisse' = IF restauree # Rien THEN restauree ELSE IF hash' = "#p7" THEN P7 ELSE Rien
  /\ scroll' = FALSE /\ resize' = FALSE /\ hashchange' = 0
  /\ UNCHANGED vue

---------------------------------------------------------------------------
(* Ce que fait le lecteur, à tout moment *)

Defiler == \E place \in Places \ {scrollY} :
  /\ scrollY' = place
  /\ glisse' = Rien
  /\ scroll' = TRUE
  /\ UNCHANGED <<vue, charge, hash, ancreSuivie, arrived, travelling, travel, joining, saved,
                 resize, hashchange>>

SuivreUneAncre == \E h \in Hashes \ {"", hash} :
  /\ hashchange < MaxHashchange
  /\ hash' = h
  /\ ancreSuivie' = TRUE
  /\ hashchange' = hashchange + 1
  /\ glisse' = IF h = "#p7" THEN P7 ELSE glisse
  /\ UNCHANGED <<vue, charge, scrollY, arrived, travelling, travel, joining, saved, scroll, resize>>

(* Le lecteur avait pu quitter l'entrée précédente à n'importe quelle position : plus large que le réel. *)
RevenirEnArriere == \E h \in Hashes \ {hash}, place \in Places :
  /\ ancreSuivie
  /\ hashchange < MaxHashchange
  /\ hash' = h
  /\ hashchange' = hashchange + 1
  /\ glisse' = IF place = scrollY THEN Rien ELSE place
  /\ UNCHANGED <<vue, charge, ancreSuivie, scrollY, arrived, travelling, travel, joining, saved,
                 scroll, resize>>

Tourner ==
  /\ vue' \in Vues \ {vue}
  /\ resize' = TRUE
  /\ UNCHANGED <<charge, hash, ancreSuivie, scrollY, glisse, arrived, travelling, travel, joining,
                 saved, scroll, hashchange>>

(* Le navigateur rend l'ancienne position à une page rechargée, ou ne le fait pas. *)
Recharger ==
  /\ hash' = hash
  /\ \E restauree \in {Rien} \cup (IF scrollY > 0 THEN {scrollY} ELSE {}) :
       Recharge(IF scrollY >= travel THEN scrollY ELSE Rien, restauree)

Rouvrir ==
  /\ hash' = ""
  /\ Recharge(Rien, Rien)

---------------------------------------------------------------------------
(* Ce que fait le navigateur *)

Glisser == \E place \in Places \cup {glisse} :
  /\ glisse # Rien
  /\ place = glisse \/ (place - scrollY) * (place - glisse) < 0
  /\ scrollY' = place
  /\ scroll' = (scroll \/ place # scrollY)
  /\ glisse' = IF place = glisse THEN Rien ELSE glisse
  /\ UNCHANGED <<vue, charge, hash, ancreSuivie, arrived, travelling, travel, joining, saved,
                 resize, hashchange>>

Load ==
  /\ charge = "load"
  /\ charge' = IF joining THEN "image" ELSE "fini"
  /\ UNCHANGED <<vue, hash, ancreSuivie, scrollY, glisse, arrived, travelling, travel, joining,
                 saved, scroll, resize, hashchange>>

Hashchange ==
  /\ hashchange > 0
  /\ hashchange' = hashchange - 1
  /\ IF scrollY >= travel
       THEN UNCHANGED <<scrollY, glisse, arrived, travelling, scroll>>
       ELSE /\ scrollY' = GoToTarget(scrollY)
            /\ glisse' = IF hash = "#p7" THEN Rien ELSE glisse
            /\ scroll' = (scroll \/ scrollY' # scrollY)
            /\ arrived' = TRUE
            /\ travelling' = travelling
  /\ UNCHANGED <<vue, charge, hash, ancreSuivie, travel, joining, saved, resize>>

(* Une image du navigateur : resize, puis scroll, puis join(), sans rien entre eux (norme HTML). *)
Image ==
  /\ resize \/ scroll \/ charge = "image"
  /\ travel' = IF resize THEN Travel[vue] ELSE travel
  /\ resize' = FALSE
  /\ IF charge = "image"
       THEN \* join() : la position gardée, sinon l'ancre ; puis follow()
            /\ scrollY' = IF saved # Rien THEN saved ELSE GoToTarget(scrollY)
            /\ glisse' = IF saved # Rien \/ hash = "#p7" THEN Rien ELSE glisse
            /\ scroll' = (scrollY' # scrollY)
            /\ joining' = FALSE
            /\ travelling' = FollowTravelling(scrollY', travel')
            /\ arrived' = FollowArrived(scrollY', travel')
            /\ charge' = "fini"
            /\ saved' = Rien  \* pagehide la réécrit ou l'efface avant toute autre lecture
       ELSE /\ scroll' = FALSE
            /\ IF joining
                 THEN UNCHANGED <<arrived, travelling>>
                 ELSE /\ travelling' = FollowTravelling(scrollY, travel')
                      /\ arrived' = FollowArrived(scrollY, travel')
            /\ UNCHANGED <<scrollY, glisse, joining, charge, saved>>
  /\ UNCHANGED <<vue, hash, ancreSuivie, hashchange>>

Next ==
  \/ Defiler \/ SuivreUneAncre \/ RevenirEnArriere \/ Tourner \/ Recharger \/ Rouvrir
  \/ Glisser \/ Load \/ Hashchange \/ Image

Spec == Init /\ [][Next]_vars

---------------------------------------------------------------------------
(* La promesse : au repos, la mise en page est celle de l'endroit où se trouve le lecteur. *)
AuRepos == charge = "fini" /\ glisse = Rien /\ ~scroll /\ ~resize /\ hashchange = 0

\* Sinon : du blanc à la place du titre.
PasDeBlanc == AuRepos /\ arrived => scrollY >= Travel[vue]
\* Sinon : la fin du manifeste reste invisible.
FinVisible == AuRepos /\ travelling => scrollY < Travel[vue]
=============================================================================
