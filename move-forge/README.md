# Move Forge

Ideen, Sounds, Grooves, Song-Fahrplan, Vocal-Slicer mit Auto-Tune/Vocoder und Video-Master für Ableton Move – als passwortgeschützte Offline-Web-App.
Unabhängig von Southbound: eigener Service Worker mit Scope `/move-forge/`, eigenes Manifest.

- Live: https://michigblino.github.io/Southbound/move-forge/
- Installieren: Seite am Handy öffnen → Passwort → „Zum Home-Bildschirm“ (iPhone) bzw. „App installieren“ (Android).
- Offline: In der App oben „Für offline laden“ tippen (lädt die Vocal-Trennung, ca. 80–110 MB). Danach läuft alles ohne Netz.

## Schutz
App-Code (`app.enc`) und Vocal-Modell (`model/*.enc`) liegen nur verschlüsselt im Repository (AES-256-GCM,
Schlüssel per PBKDF2-SHA256 aus dem Passwort). Ohne Passwort sind sie nicht nutzbar.
Offen liegen nur die Login-Seite, die Rechen-Skripte (`sep.js`, `sepworker.js`, `gainfix.js`, `vmworker.js`, `voxfx.js`, `voxworker.js`, `beatfx.js`), ONNX Runtime Web (MIT-Lizenz, `ort/`)
und ffmpeg.wasm (`ffmpeg/`, @ffmpeg/core 0.12.10, GPL-2.0-or-later, Quellcode: https://github.com/ffmpegwasm/ffmpeg.wasm).

## Updates
Die Dateien werden außerhalb des Repos gebaut und verschlüsselt. Nach einem Update in `sw.js` die CORE-Version erhöhen.
