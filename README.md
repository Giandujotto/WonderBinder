# WonderBinder

App Android-first per catalogare i raccoglitori di carte collezionabili. Basata su Expo SDK 58, React Native e TypeScript.

## Avvio in sviluppo

```bash
npm install
npx expo start
```

Apri il progetto con Expo Go su un dispositivo Android oppure avvia un emulatore dal terminale Expo. La fotocamera e SQLite sono moduli Expo inclusi nell'ambiente supportato; per funzionalità native personalizzate usa un development build.

## Build Android con Expo Application Services

Serve un account Expo e il progetto deve essere collegato a un progetto Expo. Per creare un APK di anteprima:

```bash
npx eas-cli@latest build --platform android --profile preview
```

Per una build Android destinata alla pubblicazione su Google Play:

```bash
npx eas-cli@latest build --platform android --profile production
```

La prima esecuzione può chiedere di configurare/collegare il progetto EAS e le credenziali Android. Nessuna credenziale è inclusa nel repository.

## Funzionalità della bozza

- Collezione locale su SQLite: aggiunta manuale, quantità, set, numero collezionista e condizione.
- Filtri e ricerca per Magic, Pokémon, Yu-Gi-Oh! e One Piece.
- Raccoglitore visualizzabile a griglia compatta a quattro colonne (carta intera) o in elenco; filtri per rarità ed espansione e, per Magic, identità colore e tipo carta.
- Scatto e conservazione locale della foto della carta.
- Struttura a provider per aggiungere cataloghi/valori di altri giochi.
- Ricerca live nei cataloghi Scryfall (Magic) e YGOPRODeck (Yu-Gi-Oh!): seleziona la carta, poi un set reale e l'eventuale ristampa/versione; vengono mostrate le immagini catalogo e il numero/codice viene ricavato dalla stampa scelta.

La fotocamera acquisisce e salva l'immagine, ma non identifica automaticamente la carta: il riconoscimento del nome dalla foto è un passo successivo. Pokémon e One Piece mantengono l'inserimento manuale finché non viene scelto un catalogo autorizzato.

## API e prezzi

- **Scryfall / Magic:** l'app cerca i nomi italiani (`lang:it`) dopo una breve pausa nella digitazione e memorizza localmente query e stampe per 24 ore; se non trova risultati italiani riprova senza filtro lingua. I prezzi non vengono richiesti all'utente durante l'inserimento della carta.
- **YGOPRODeck / Yu-Gi-Oh!:** la ricerca usa l'API pubblica YGOPRODeck v7 in italiano (`language=it`); set, codici stampa e immagini provengono dal catalogo e le risposte sono memorizzate localmente per 24 ore. Su Android l'immagine selezionata viene scaricata nella memoria dell'app quando salvi la carta; sul web resta utilizzato l'URL del catalogo.
- **Cardmarket e CardTrader:** non è attivo alcun collegamento diretto in questa versione. Prima di mostrare prezzi di questi marketplace occorre verificare accesso, condizioni d'uso e endpoint API disponibili per il proprio account/progetto. Non fare scraping del sito. Le credenziali private non devono essere inserite nell'app mobile: se richieste, vanno custodite su un backend.
- I dati della collezione e le foto sono memorizzati sul dispositivo; non c'è sincronizzazione cloud. Per Pokémon e One Piece, set e numero restano manuali finché non viene collegato un catalogo autorizzato.

## Verifiche

```bash
npm run typecheck
npx expo-doctor
```
