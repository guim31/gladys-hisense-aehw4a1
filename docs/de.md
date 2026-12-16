# Hisense AEH-W4A1

Steuere deine **Hisense**-Klimageräte aus Gladys über dein lokales Netzwerk:
Ein und Aus, Modus, Solltemperatur, Lüftergeschwindigkeit, Lamellen und
Energiesparen, dazu die Raumtemperatur. Die Integration funktioniert mit den
Geräten, deren WLAN-Modul ein **AEH-W4A1** ist (Hisense und Partnermarken mit
demselben Modul, eingerichtet mit der App Hi-Smart Life oder AC WiFi), dem
Modul, das die Home-Assistant-Integration `hisense_aehw4a1` steuert. Dazu kommen
ein Dashboard-Widget, ein Szenen-Auslöser und zwei Szenen-Aktionen. Kein
Konto und keine Cloud: Gladys spricht direkt mit jedem Modul, über TCP-Port 8888.

Neuere Hisense-Geräte, die in der App **ConnectLife** eingerichtet sind, nutzen
ein anderes Protokoll über die ConnectLife-Cloud: Installiere für sie die
Integration ConnectLife.

> **Ohne die Hardware entwickelt: Rückmeldungen willkommen.** Diese
> Integration wurde anhand der Bibliothek pyaehw4a1 (der von Home Assistant)
> geschrieben und gegen ein simuliertes Modul getestet, nicht gegen ein echtes
> Klimagerät. Wenn etwas nicht wie beschrieben funktioniert, sag es im
> [Gladys-Forum](https://community.gladysassistant.com) oder in den
> [Issues](https://github.com/guim31/gladys-hisense-aehw4a1/issues). Diese
> Integration ist nicht mit Hisense verbunden.

## Was du brauchst

- Gladys Assistant 5.1.0 oder neuer.
- Klimageräte mit WLAN-Modul AEH-W4A1, bereits mit der App des Herstellers mit
  deinem WLAN verbunden (diese Ersteinrichtung kann Gladys nicht).
- Die IP-Adresse jedes Moduls, in deinem Router reserviert (feste
  DHCP-Zuweisung): Gladys erkennt ein Gerät an seiner Adresse. Der TCP-Port
  8888 der Module muss von Gladys aus erreichbar sein.

## Einrichtung

1. Installiere die Integration aus dem Gladys-Katalog.
2. Gib im Tab **Konfiguration** die IP-Adressen der Module ein, durch Kommas
   getrennt, und speichere.
3. Du kennst die Adressen nicht? Nutze **Im Netzwerk suchen** unten im Tab
   Konfiguration. Gladys fragt jede Adresse des Netzwerks, ob sie ein
   AEH-W4A1-Modul ist. Lass **Zu durchsuchendes Netzwerk** leer, um das
   /24-Netzwerk der bereits eingegebenen Adressen zu durchsuchen, oder schreibe
   das Netzwerk, zum Beispiel `192.168.1.0/24` (von /22 bis /30). Ein /24
   dauert einige Sekunden. Die gefundenen Module werden gemerkt, du musst sie
   nicht eingeben.
4. Öffne den Tab **Entdecken** und füge die Klimageräte zu Gladys hinzu.

Die weiteren Einstellungen:

- **Aktualisierungsintervall**: wie oft jedes Klimagerät gelesen wird (10 bis
  60 Sekunden, standardmäßig 30), um zu verfolgen, was mit der Fernbedienung
  oder der App gemacht wird.
- **Sprache der Gerätenamen**: die Sprache der Funktionsnamen neuer Geräte
  (standardmäßig Französisch).

## Die Geräte in Gladys

Ein Gerät pro Modul, benannt „Hisense“ und seine Adresse (benenne es in Gladys
um):

- **Klimagerät**: ein oder aus.
- **Modus**: Kühlen, Heizen, Entfeuchten oder Lüften. Den Modus eines
  ausgeschalteten Geräts zu ändern, schaltet es ein. Die Modusbefehle des
  Moduls tragen eine Standard-Solltemperatur (26 °C beim Kühlen, 23 °C beim
  Heizen): Gladys sendet direkt danach die vorherige Solltemperatur erneut, wie
  eine Fernbedienung sie behält.
- **Solltemperatur**: 16 bis 32 °C, in ganzen Grad. Nur bei eingeschaltetem
  Gerät: Gladys lehnt sie ab, wenn es aus ist.
- **Innentemperatur**: die vom Gerät gemessene Raumtemperatur.
- **Lüftergeschwindigkeit**: Auto, Leise, Niedrig, Mittel, Hoch oder Turbo.
  Nur bei eingeschaltetem Gerät, im Modus Kühlen oder im Modus Lüften (alle außer Auto); beim Heizen und Entfeuchten wählt das Gerät, aber Turbo geht in jedem Modus.
- **Vertikale Lamellen** und **Horizontale Lamellen**: fest oder schwenkend (Gerät eingeschaltet).
- **Energiesparen**: die Eco-Voreinstellung des Geräts (schaltet es bei Bedarf
  ein).

Ein Gerät, das Fahrenheit anzeigt, wird in Gladys in Celsius gezeigt und in
Fahrenheit gesteuert. Antwortet ein Gerät nicht mehr, bleiben seine letzten
Werte, und Gladys zeigt es als nicht erreichbar.

## Dashboard-Widget

**Klimageräte** zeigt auf einer Karte alle zu Gladys hinzugefügten
Hisense-Klimageräte: was jedes tut (Modus, Solltemperatur, Raumtemperatur),
die ausgeschalteten oder nicht antwortenden, und eine Taste **Alle
ausschalten**, die eine Widget-Einstellung ausblendet.

## Szenen

### Auslöser

**Klimagerät außerhalb von Gladys geändert**: Jemand hat ein Gerät mit der
Fernbedienung oder der App ein- oder ausgeschaltet oder Modus oder
Solltemperatur geändert. Befehle von Gladys lösen ihn nie aus. Filtere ihn nach
einem Klimagerät und nach der Änderung: **Eingeschaltet**, **Ausgeschaltet**,
**Modus oder Solltemperatur geändert**. Die Variablen liefern die Änderung, den
Betrieb, den Modus (`cool`, `heat`, `dry`, `fan`), die Solltemperatur und die
Innentemperatur.

### Aktionen

- **Mit Einstellungen einschalten**: Schaltet ein Klimagerät mit einem Modus
  und optional Solltemperatur und Lüftergeschwindigkeit ein, gesendet in der
  Reihenfolge, die das Gerät annimmt. Eine Geschwindigkeit, die der Modus nicht
  erlaubt, bleibt dem Gerät überlassen. Ausgabe: die Innentemperatur.
- **Alle Klimageräte ausschalten**: Schaltet alle eingeschalteten
  Hisense-Klimageräte in Gladys aus, auch die, die nach dem Erstellen der Szene
  hinzugefügt wurden. Ausgabe: wie viele ausgeschaltet wurden.

### Szenen-Ideen

- Beim Verlassen des Hauses: **Alle Klimageräte ausschalten**.
- Sommerabend: um 18 Uhr, wenn die Innentemperatur über 27 °C liegt, **Mit
  Einstellungen einschalten** in Kühlen auf 25 °C.
- Jemand hat das Schlafzimmergerät nachts mit der Fernbedienung eingeschaltet:
  eine Nachricht senden (**Klimagerät außerhalb von Gladys geändert**,
  **Eingeschaltet**).

## Fehlerbehebung

- **Kein Modul antwortet**: Prüfe die Adresse im Router, ob das Gerät Strom hat
  und ob Gladys das Netzwerk der Module erreicht (ein getrenntes Gäste- oder
  IoT-WLAN blockiert es oft). Das Modul bedient nur einen Client gleichzeitig:
  Schließe die App auf deinem Handy, wenn sie offen bleibt.
- **Die Suche findet nichts**: Gib das Netzwerk selbst an (`192.168.1.0/24`).
  Die Integration läuft in einem Container: Ohne Netzwerk oder Adresse kennt
  sie dein Heimnetz nicht.
- **Ein Gerät hat die Adresse gewechselt**: Reserviere seine Adresse im Router.
  Mit einer neuen Adresse erscheint es als neues Gerät.
- **Ein Befehl wird abgelehnt**: Solltemperatur und Lüftergeschwindigkeit
  brauchen ein eingeschaltetes Gerät, die Geschwindigkeit zudem den Modus
  Kühlen oder Lüften, wie bei Home Assistant.
- Für mehr Details setze `LOG_LEVEL=debug` und lies die Protokolle der
  Integration.

## Grenzen

- Ohne die Hardware entwickelt, anhand der Bibliothek pyaehw4a1: Die Antwort
  eines echten Moduls auf einen Befehl ist nicht dokumentiert, und manche
  Modelle können abweichen.
- Das Protokoll liefert weder Seriennummer noch MAC-Adresse: Ein Gerät wird an
  seiner IP-Adresse erkannt.
- Nur Abfrage: Eine Änderung mit der Fernbedienung erscheint beim nächsten
  Lesen (standardmäßig 30 Sekunden).
- Nicht unterstützt: Schlaf-Voreinstellungen, Timer, Displaybeleuchtung,
  Außentemperatur und Energiezähler, die die Bibliothek nicht zuverlässig
  dekodiert.
- Der Auto-Modus mancher Fernbedienungen gehört nicht zu den vier Modi des
  Protokolls.
- Danksagung: Das Protokoll stammt aus
  [pyaehw4a1](https://github.com/bannhead/pyaehw4a1) von Davide Varricchio
  (Apache-2.0), die Zuordnung der Felder aus der Home-Assistant-Integration
  `hisense_aehw4a1` (Apache-2.0).
