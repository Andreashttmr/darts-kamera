# Darts Kamera – Anleitung

Private Darts-App für das iPhone. Die Kamera erkennt die Treffer, die App sagt sie auf Deutsch an, führt den Spielstand und zeigt sofort den Checkout-Weg.

* Läuft als Web-App in Safari und lässt sich auf den Home-Bildschirm legen. Es gibt keinen App Store, kein Konto und keinen Mac.
* Das Kamerabild wird nur auf dem iPhone ausgewertet. Es werden keine Bilder gespeichert oder übertragen. Gespeichert werden lokal nur Einstellungen, Kalibrierpunkte und der laufende Spielstand.

---

## 1. Installation auf dem iPhone

Safari erlaubt die Kamera nur über **HTTPS**. Die App besteht nur aus statischen Dateien, die irgendwo per HTTPS erreichbar sein müssen. Nach dem ersten Öffnen arbeitet sie auch offline.

### Weg A (empfohlen): GitHub Pages, ca. 10 Minuten

1. Auf github.com ein neues Repository anlegen, z. B. `darts-kamera`.
   * Mit kostenlosem Konto muss das Repository für Pages **öffentlich** sein. Der Code enthält keine persönlichen Daten. Die Adresse ist nirgends verlinkt, aber jeder, der sie kennt, kann sie öffnen.
   * Wer das nicht möchte, nimmt Weg B.
2. Den Inhalt des Ordners `darts-app` hochladen (Add file → Upload files, alle Dateien und Ordner hineinziehen).
3. Settings → Pages → Source: „Deploy from a branch“, Branch `main`, Ordner `/ (root)` → Save.
4. Nach 1–2 Minuten ist die App unter `https://<dein-name>.github.io/darts-kamera/` erreichbar.
5. Auf dem iPhone in **Safari** öffnen → Teilen-Symbol → **„Zum Home-Bildschirm“**.
6. Die App vom Home-Bildschirm starten und den Kamerazugriff erlauben.

### Weg B: Nur im eigenen WLAN, vom Windows-Laptop aus

Dafür braucht es ein eigenes Zertifikat, dem das iPhone vertraut. Das ist einmalig etwas Arbeit.

1. Auf dem Laptop [Node.js](https://nodejs.org) (LTS) und [mkcert](https://github.com/FiloSottile/mkcert/releases) installieren.
2. In PowerShell im Ordner `darts-app`:
   ```powershell
   mkcert -install
   ipconfig            # IPv4-Adresse des Laptops notieren, z. B. 192.168.178.23
   mkdir certs
   mkcert -cert-file certs/cert.pem -key-file certs/key.pem 192.168.178.23 localhost
   node tools/serve.mjs --https
   ```
3. Die Datei `rootCA.pem` an das iPhone schicken, z. B. per Mail an sich selbst. Den Ordner zeigt `mkcert -CAROOT` an.
   * Auf dem iPhone öffnen → Einstellungen → „Profil geladen“ → Installieren.
   * Danach unter Einstellungen → Allgemein → Info → **Zertifikatsvertrauenseinstellungen** das mkcert-Zertifikat aktivieren.
4. In Safari `https://192.168.178.23:8443` öffnen → Teilen → „Zum Home-Bildschirm“.
5. Nach dem ersten Laden startet die App auch ohne laufenden Laptop. Für Updates muss der Laptop wieder laufen.

> Bitte keine Datei aus dem Ordner `certs` weitergeben oder hochladen.

---

## 2. Handy aufstellen (Menü „Kamera einrichten“)

Die App zeigt live **Helligkeit, Lichter, Schärfe und Stabilität** an. Alle vier sollten grün sein.

| Punkt | Empfehlung |
|---|---|
| Halterung | Stativ oder Wandhalterung, **Querformat**, Rückkamera. Das Handy darf sich im Spiel nicht bewegen. |
| Position | **Seitlich versetzt**, ca. 30–45° zur Boardachse, etwa auf Bull-Höhe. Nicht in der Wurflinie. |
| Abstand | ca. 50–80 cm. Das ganze Board mit Zahlenring soll **gut zwei Drittel der Bildhöhe** füllen. Kein Digitalzoom. |
| Licht | Hell und gleichmäßig, ideal ist ein **LED-Ringlicht** um das Board. Kein Fenster oder Gegenlicht im Bild. Harte Schatten (z. B. eine einzelne Deckenlampe) verschlechtern die Erkennung. |
| Strom | Ladekabel anschließen. Die App hält den Bildschirm an. Ausschalten der Bildschirmsperre hilft zusätzlich. |
| Kamera | Bei mehreren Rückkameras die normale **Weitwinkel-(1×)-Kamera** wählen, nicht die Ultraweitwinkel. |
| Auswertung | „Hoch (1280 px)“. Läuft es ruckelig (unter ca. 8 fps im Menü), „Normal (960 px)“ wählen. |

**Warum seitlich?** Von schräg ragen die Darts als deutliche Linien aus dem Board. Die App erkennt dann, welches Ende die Spitze ist: Die Darts zeigen zur Kamera, und die Flights sind breiter. Von genau vorne wäre jeder Dart nur ein Fleck.

---

## 3. Board kalibrieren

1. **Board leer räumen.**
2. Nacheinander **5 Punkte antippen**. Die kleine Skizze zeigt, welcher Punkt dran ist:
   1. äußerer Rand des Doppelrings, Draht zwischen **20 und 1** (oben)
   2. äußerer Rand des Doppelrings, Draht zwischen **6 und 10** (rechts)
   3. äußerer Rand des Doppelrings, Draht zwischen **3 und 19** (unten)
   4. äußerer Rand des Doppelrings, Draht zwischen **11 und 14** (links)
   5. Mitte des **Bullseye**
3. Die App legt nun farbige Linien über das Bild: türkis für den Doppelring, gelb für den Triple-Ring, grün und rot für den Bull, weiß für die Segmentdrähte und die Zahlen. **Die 20 ist gelb.**
4. Die Punkte so lange **ziehen**, bis alle Linien genau auf den Drähten liegen. Beim Ziehen zeigt eine **Lupe** die Stelle 5-fach vergrößert.
5. Liegt die gelbe 20 falsch, mit **„20 ⟲/⟳ Segment“** um ein Segment drehen. Mit **„⟲/⟳ 0,5°“** lässt sich fein drehen.
6. Oben steht die Qualität, z. B. „Abweichung 0,8 px · Board 620 px · Winkel 38°“.
   * **Grün** ist gut.
   * **Board unter ca. 300 px:** Handy näher heran, sonst sind Doppel und Triple nur wenige Pixel breit.
   * **Winkel über 65°:** zu flach. Handy weiter zur Mitte stellen.
7. **„Board ist leer – übernehmen“** tippen. Dabei nimmt die App das Referenzbild auf, deshalb muss das Board leer sein.

Die Kalibrierung bleibt gespeichert. Beim nächsten Spielstart zeigt die App sie zur Kontrolle noch einmal an, weil sich das Handy seit dem letzten Mal bewegt haben kann. Einmal auf „übernehmen“ tippen reicht dann.

---

## 4. Spielen

* **Start:** Spieler und Namen eintragen, 301/501/701, Double oder Straight Out, Legs zum Sieg. Standard ist 501 Double Out mit 2 Spielern.
* **Werfen:** Jeder Dart wird erkannt, sobald das Bild kurz ruhig ist. Das dauert etwa eine Drittelsekunde. Danach wird er angesagt, z. B. „Triple 20, 60 Punkte“, und abgezogen.
* **Unsicherer Treffer:** Liegt ein Treffer an einer Feldgrenze oder ist die Spitze verdeckt, **rät die App nicht**. Sie zeigt einen vergrößerten Ausschnitt mit Markierung und die möglichen Felder. Mit einem Tipp bestätigen, „Anderes Feld…“ wählen oder „Fehlwurf“.
* **Nach drei Darts, Bust oder Checkout:** Die App sagt den nächsten Spieler an und wartet, bis die **Darts gezogen** sind. Erst danach zählt sie wieder. Alternativ **„Freigeben“** tippen.
* **Fehlwurf:** Für Darts, die abprallen oder das Board verfehlen. Ohne steckenden Dart sieht die Kamera nichts.
* **Korrigieren:** Ändert einen Dart der laufenden oder gerade beendeten Aufnahme (oben den Dart wählen).
* **Rückgängig:** Nimmt den letzten Wurf zurück.
* Korrektur und Rückgängig rechnen den Spielstand komplett neu: Rest, Bust, Spielerwechsel, Leg und Checkout.
* **＋:** Treffer per Hand eingeben, z. B. wenn die Kamera aus ist.
* **Kamerabild antippen:** groß oder klein. Die erkannten Treffer der Aufnahme sind darin markiert.
* **Menü ☰:** Ansagen an/aus, neu kalibrieren, aktuelles Bild als Referenz übernehmen (z. B. nach einer Lichtänderung), Spiel beenden.
* **Kamera bewegt:** Erkennt die App eine Verschiebung, erscheint ein roter Hinweis „Bitte neu kalibrieren“.

---

## 5. Testablauf am echten Board (bitte einmal durchgehen)

Am besten mit zwei Spielern, 501 Double Out. Hinter jedem Punkt notieren: ✔ passt / ✘ falsch (was wurde angezeigt?).

1. **Einrichtung:** Alle vier Werte grün? Wie viele fps zeigt das Menü während des Spiels?
2. **Kalibrierung:** Liegen alle Linien auf den Drähten, auch am Rand gegenüber der Kamera? Welche Abweichung, Boardgröße und welcher Winkel stehen oben?
3. **Drei Darts nacheinander** in verschiedene Felder (z. B. 20, 5, 1). Jeder genau einmal gezählt? Richtig angesagt?
4. **Eng gruppiert:** drei Darts in die Triple 20. Richtig gezählt, oder kommt bei verdeckter Spitze eine Rückfrage? Ein *falscher* Treffer ohne Rückfrage ist ein Fehler.
5. **Grenzen:** Darts knapp an Triple- und Doppeldraht und an Segmentdrähten. Erwartet: richtig, oder Rückfrage mit dem richtigen Feld als Vorschlag.
6. **Doppel und Bull:** D16, D20, Bull (25), Bullseye. Außerhalb des Doppelrings muss **0** kommen.
7. **Verdeckung:** Nach dem 1. Dart die Hand ein bis zwei Sekunden vor das Board halten. Es darf nichts gezählt werden.
8. **Entfernen:** Nach drei Darts zeigt die App „Darts ziehen“. Ziehen, und der nächste Spieler wird angesagt. Werden Darts, die noch stecken, nicht doppelt gezählt?
9. **Korrektur:** Bei einer Rückfrage „Anderes Feld…“ wählen. Und einmal „Korrigieren“ auf einen richtig erkannten Dart, z. B. S20 → T20. Stimmen danach Rest, Checkout-Anzeige und Spielerwechsel?
10. **Checkout:** Auf z. B. 80 Rest spielen. Wird „T20 → D10“ angezeigt? T20 verfehlen (S20): Kommt sofort der neue Weg „S20 → D20“ bzw. „D20“?
11. **Bust:** Bei 40 Rest eine T20 werfen. „Überworfen“, Rest zurück auf 40, Spielerwechsel?
12. **Kamera stoßen:** Das Handy leicht anstoßen. Kommt der Hinweis zum Neukalibrieren?
13. **Lichtwechsel:** Eine Lampe an- oder ausschalten. Gibt es Fehlzählungen?

Gerne die Liste mit ✔/✘ zurückschicken. Bei Fehlern hilft ein **Bildschirmfoto der Rückfrage** oder des Kamerabilds (antippen = groß) sehr. Die App selbst speichert keine Bilder.

---

## 6. Technik und Aufbau

```
index.html, css/, manifest.webmanifest, sw.js   Web-App (PWA)
src/core/     Spiellogik – ohne Kamera, einzeln testbar
  board.js        Board-Geometrie, Feldzuordnung, Grenzabstände
  homography.js   Kalibrierung (Homographie), Posenschätzung
  rules.js        X01-Regeln, Bust, Double/Straight Out, Legs; Rückgängig und Korrektur
  checkout.js     bester Checkout-Weg, Stellwurf
  announce.js     deutsche Ansagetexte
src/vision/   Kameraerkennung – ohne Spielregeln
  detector.js     Differenzbild, Dart-Achse, Spitze, Unsicherheit, Entfernen, Kamerabewegung
  camera.js       Kamerazugriff, Bildqualität
src/ui/       Oberfläche, Kalibrier-Werkzeug, Sprachausgabe
tests/        automatische Tests (node --test)
tools/        Test-Renderer (synthetische Kamerabilder), Testvideo, Browser-Test, Webserver
```

Tests ausführen (Node.js 20 oder neuer):

```
node --test tests/*.test.mjs                       # Regeln, Checkout, Kalibrierung, Erkennung
node tools/make-video.mjs video.y4m                # synthetisches Kameravideo
node tools/e2e.mjs video.y4m shots                 # Browser-Test (braucht Playwright + Chromium)
```
