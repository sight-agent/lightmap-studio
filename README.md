# LightMap Studio

Applicazione web (funziona subito su **Windows** con Chrome/Edge, anche da GitHub Pages senza installazione) per gestire **illuminazione dinamica 2D** su mappe (immagini statiche o **GIF animate**) con **due finestre indipendenti**:

- **Finestra A (Editor / Master)**:
  - Carica immagini (`PNG`, `JPG`, `WebP`, `GIF` animate) e file associati `.light.json` (anche tramite drag & drop).
  - Disegna **segmenti muro** e **segmenti concatenati** con **calamita sui vertici** (vertex snapping) per evitare spifferi di luce.
  - Inserisce **porte interattive** cliccabili per attivarle (chiuse = bloccano la luce) o disattivarle (aperte = lasciano passare la luce).
  - Piazza e sposta **fonti di luce** indipendenti, regolando posizione, raggio illuminato, intensità e **gradiente ON/OFF** (sfumato vs bordo netto).
  - Salva e ricarica il file associato `.light.json` (con supporto nativo al File System Access API su Chrome/Edge Windows).
  - Include **Undo/Redo** (`Ctrl+Z` / `Ctrl+Y`) e una **Mappa Demo GIF animata** integrata per provare subito tutto.

- **Finestra B (Schermo Giocatori / Display)**:
  - Finestra indipendente da trascinare sul **secondo monitor / TV / proiettore** (`F11` o pulsante *Schermo intero*).
  - Mostra in tempo reale solo la regione illuminata dell'immagine o della GIF animata, con buio totale oltre i segmenti bloccanti.
  - Sincronizzata in tempo reale tramite `BroadcastChannel` senza bisogno di alcun server.

## Avvio rapido su Windows

1. Apri la versione online su GitHub Pages (oppure avvia localmente con `npm install && npm run dev`).
2. Nella **Finestra A** clicca **🖥 Apri Schermo B**, trascina la seconda finestra sul secondo monitor e premi **F11**.
3. Carica la tua immagine/GIF (o usa **✨ Demo GIF**), disegna muri (`2`), porte (`3`) e luci (`4`), e clicca sulle porte in modalità Seleziona (`1`) per aprirle e chiuderle in tempo reale.

## Comandi di sviluppo e test

```bash
npm install
npm test        # Esegue la suite di test Vitest (geometria, visibilità, porte, serializzazione, GIF)
npm run dev     # Server locale di sviluppo
npm run build   # Type-check + build di produzione in dist/
```
