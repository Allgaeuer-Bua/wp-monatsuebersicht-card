# WP Monatsübersicht Card

[![Open your Home Assistant instance and open a repository inside the Home Assistant Community Store.](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=DEIN-GITHUB-NAME&repository=wp-monatsuebersicht-card&category=plugin)

Eine eigenständige Home Assistant Lovelace-Karte für **Tageswerte, Monatsbilanzen, Archiv-Navigation und PNG-Export** von Wärmepumpen – ohne externe Bibliotheken, mit automatischem Hell-/Dunkel-Design und komplett flexibler Sensor-Konfiguration.

## Vorschau

| Helles Design | Dunkles Design |
| :---: | :---: |
| ![WP Monatsübersicht – Helles Design](images/preview-light.png) | ![WP Monatsübersicht – Dunkles Design](images/preview-dark.png) |

## Features

- **100 % flexibel:** Alle Sensoren sind optional. Leere Felder werden in den KPI-Kacheln, in der Tagestabelle und im PNG-Export automatisch ausgeblendet.
- **Hell- & Dunkel-Design:** Passt sich automatisch an dein Home-Assistant-Theme an (`auto`) oder lässt sich fest auf `light` bzw. `dark` einstellen – inklusive passendem PNG-Export.
- **Visueller Editor:** Alle Sensoren und Optionen lassen sich bequem per Dropdown direkt in der Home-Assistant-Oberfläche auswählen.
- **Herstellerunabhängig:** Unterstützt sowohl Umweltertrags-Sensoren (z. B. Vaillant) als auch Wärmemengenzähler (`energy_type: heat`).
- **Langzeitstatistiken & Verlauf:** Liest stündliche Home-Assistant-Langzeitstatistiken aus und nutzt bei Bedarf den Recorder-Verlauf als Fallback.
- **Screenshot & PNG-Export:** Erzeugt eine hochauflösende Monatsübersicht zum Teilen oder Archivieren direkt aus der Karte.

---

## Installation

### Über HACS (empfohlen)

Klicke einfach auf den blauen Button oben – Home Assistant öffnet das Repository direkt in HACS.

Alternativ manuell in HACS:
1. Öffne **HACS** in Home Assistant.
2. Klicke oben rechts auf das Drei-Punkte-Menü → **Benutzerdefinierte Repositories**.
3. Füge `https://github.com/DEIN-GITHUB-NAME/wp-monatsuebersicht-card` hinzu und wähle als Typ **Dashboard** (früher *Lovelace*).
4. Suche nach **WP Monatsübersicht Card** und klicke auf **Herunterladen**.
5. Lade das Frontend neu (Browser-Cache leeren).

### Manuelle Installation (ohne HACS)

1. Lade `wp-monatsuebersicht-card.js` aus dem [aktuellen Release](https://github.com/DEIN-GITHUB-NAME/wp-monatsuebersicht-card/releases) herunter und kopiere die Datei nach `/config/www/wp-monatsuebersicht-card.js`.
2. Füge unter **Einstellungen → Dashboards → Ressourcen** folgende Ressource hinzu:
   - **URL:** `/local/wp-monatsuebersicht-card.js`
   - **Ressourcentyp:** `JavaScript-Modul`

---

## Konfiguration

### Über die Oberfläche (UI)

Dashboard bearbeiten → **Karte hinzufügen** → **Benutzerdefiniert: WP Monatsübersicht** auswählen und die gewünschten Sensoren eintragen. Nicht benötigte Felder einfach leer lassen.

### Minimales YAML-Beispiel

```yaml
type: custom:wp-monatsuebersicht-card
title: WP Monatsübersicht
subtitle: Tageswerte und Monatsbilanz
theme: auto # auto | light | dark
energy_type: environment # environment (Umweltertrag) | heat (Wärmemengenzähler)
archive_start: "2024-01"
entities:
  electricity: sensor.wp_strom_gesamt
  heating: sensor.wp_umweltertrag_heizen
  hot_water: sensor.wp_umweltertrag_warmwasser
  runtime: sensor.wp_kompressor_laufzeit
  starts: sensor.wp_kompressor_starts
  temperature: sensor.aussentemperatur
