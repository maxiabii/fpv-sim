# fpv-sim

FPV-Simulator Blockviertel - Drohnen-Sim im Browser (PWA).
Laeuft auf https://maxiabii.github.io/fpv-sim/

## Aufbau

- `index.html`, `sw.js`, `icon.png` - die ausgelieferte Fassung (index.html ist ein einziges Bundle, alles inline)
- `src/` - Quellcode: `index.html` (Entwicklung, laedt die js-Dateien einzeln), `build.py`, `js/*.js`
  - `math.js` Vektor-/Quaternion-Helfer, `atlas.js` Texturen, `world.js` Karte, `gl.js` WebGL-Renderer,
    `physics.js` Quad-Physik, `input.js` Controller/Tastatur/Touch, `audio.js` Sound, `main.js` Spielablauf und HUD

## Bauen

    cd src
    python3 build.py            # schreibt ./dist/index.html (alles inline)
    python3 build.py ..         # schreibt direkt in das Repo-Wurzelverzeichnis (Deploy)

Danach `index.html` und `sw.js` ins Repo legen. Der Service Worker laedt die App-Seite netz-zuerst,
damit Aenderungen sofort ankommen; ohne Netz kommt die gespeicherte Fassung.

## Steuerung

PS-/Xbox-Controller (Gamepad-API), Tastatur (W/S Gas, Pfeiltasten Neigen, A/D Gieren, Leertaste Arm)
oder Touch-Sticks auf dem iPad (links Gas/Yaw, rechts Neigen/Rollen). Gas liegt auf dem linken Stick,
Mitte = Schweben; R2 geht zusaetzlich. Arm per X oder dem ARM-Knopf; Gas ueber 55 % armt automatisch.
Pause-Menue -> Stick-Test zeigt die Rohwerte des Controllers.
