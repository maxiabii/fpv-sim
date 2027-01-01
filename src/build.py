#!/usr/bin/env python3
"""Baut aus diesem Ordner ein einzelnes index.html fuer GitHub Pages.

Aufruf:  python3 build.py [zielordner]
Ohne Zielordner landet das Ergebnis in ./dist.
Das Ergebnis besteht aus index.html (alles inline), sw.js und icon.png.
"""
import json, re, urllib.parse, pathlib, sys

SRC = pathlib.Path(__file__).resolve().parent
OUT = pathlib.Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else SRC / "dist"
OUT.mkdir(parents=True, exist_ok=True)

manifest = {
    "name": "FPV Sim - Blockviertel",
    "short_name": "FPV Sim",
    "description": "FPV-Drohnen-Simulator mit echter Flugphysik ueber einer Minecraft-Stadt.",
    "start_url": "./",
    "scope": "./",
    "display": "fullscreen",
    "display_override": ["fullscreen", "standalone"],
    "orientation": "landscape",
    "background_color": "#0b0f14",
    "theme_color": "#0b0f14",
    "icons": [
        {"src": "icon.png", "sizes": "512x512", "type": "image/png", "purpose": "any"},
        {"src": "icon.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"},
    ],
}

html = (SRC / "index.html").read_text()

pwa_head = (
    '<link rel="manifest" href="data:application/manifest+json;charset=utf-8,'
    + urllib.parse.quote(json.dumps(manifest), safe="")
    + '">\n'
    '<meta name="mobile-web-app-capable" content="yes">\n'
    '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">\n'
    '<meta name="apple-mobile-web-app-title" content="FPV Sim">\n'
    '<link rel="apple-touch-icon" href="icon.png">\n'
    '<link rel="icon" type="image/png" href="icon.png">\n'
)
assert '<meta name="theme-color"' in html
html = html.replace('<meta name="theme-color" content="#0b0f14">\n',
                    '<meta name="theme-color" content="#0b0f14">\n' + pwa_head, 1)

# JS inline
def inline(m):
    path = SRC / m.group(1)
    return "<script>\n" + path.read_text() + "\n</script>"

html, n = re.subn(r'<script src="(js/[a-z]+\.js)"></script>', inline, html)
if n != 8:
    sys.exit("erwartet 8 Skripte, ersetzt: %d" % n)

sw = """<script>
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  var hadController = !!navigator.serviceWorker.controller;
  var reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', function () {
    // neue Fassung uebernimmt: einmal neu laden, damit kein alter Stand stehen bleibt
    if (!hadController || reloading) return;
    reloading = true;
    location.reload();
  });
  window.addEventListener('load', function () {
    navigator.serviceWorker.register('sw.js').catch(function () { /* offline cache is optional */ });
  });
}
</script>
</body>"""
html = html.replace("</body>", sw, 1)

(OUT / "index.html").write_text(html)
print("built", OUT / "index.html", len(html), "bytes")

# sw.js mit neuer Cache-Version, damit der Fix sicher ankommt
swjs = (OUT / "sw.js")
if swjs.exists():
    txt = swjs.read_text()
    txt = re.sub(r'const CACHE = "[^"]+";', 'const CACHE = "fpv-sim-v3";', txt)
    swjs.write_text(txt)
    print("sw cache ->", re.search(r'const CACHE = "[^"]+"', txt).group(0))
