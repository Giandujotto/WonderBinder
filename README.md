# WonderBinder

App Android-first per catalogare i raccoglitori di carte collezionabili. Basata su Expo SDK 58, React Native e TypeScript.

## Avvio in sviluppo

```bash
npm install
npx expo start
```

Lo scanner legge il video della fotocamera con VisionCamera e Google ML Kit (`react-native-vision-camera` + `react-native-vision-camera-ocr-plus`), che non sono inclusi in Expo Go: per provarlo serve una build installata (`preview`, APK autonomo) o una development build (`npx eas-cli@latest build -p android --profile development`, poi `npx expo start`). Nel browser e in Expo Go il resto dell'app funziona, lo scanner no.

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

## Funzionalità

- Collezione locale su SQLite: nome italiano e inglese, set, numero, rarità, lingua della copia, quantità e condizione (M → PO).
- Home con un raccoglitore per gioco (Magic, Yu-Gi-Oh!, One Piece, Pokémon): ogni riquadro mostra 3 carte casuali della collezione e il valore stimato (prezzi CardTrader con il token, altrimenti Cardmarket), con il totale della collezione in alto.
- Raccoglitore con ricerca (anche per nome inglese o numero), filtri per rarità, set, tipo e, per Magic, colore; vista griglia o elenco. Tocca per modificare, tieni premuto per rimuovere (l'immagine salvata viene cancellata).
- Aggiunta carta: cerca per nome in italiano o inglese, poi scegli set e versione; in alternativa inserimento manuale.
- Scanner continuo (pulsante ◎): inquadra le carte una dopo l'altra, senza premere nulla, finché non tocchi "Fine". Le riconosce dal testo stampato, sul telefono e offline: Yu-Gi-Oh! dal codice del set (es. MAMS-IT040), Magic da set e numero in basso a sinistra (es. DMU • IT, 0123) o dal nome, One Piece dal codice (es. OP01-024), Pokémon dal nome. Legge direttamente i fotogrammi del video, più volte al secondo, vibra a ogni carta trovata e ha torcia, zoom e tocco per mettere a fuoco. Poi un riepilogo permette di correggere set, versione, lingua, condizione, finitura e quantità prima di inserirle tutte insieme. Nessuna foto viene scattata o salvata: nel raccoglitore va l'immagine del catalogo.
- Magic, spunta "Includi extra" nella ricerca: anche pedine, emblemi, ruoli, carte arte, minigiochi, dungeon e sticker. Scryfall li ha solo in inglese: i nomi italiani ("Tesoro", "Guerriero Elfo", "Emblema di Kaito Shizuki") vengono da `src/catalog/magicTokenNames.json`, generato con `node scripts/build-magic-token-names.mjs` da Scryfall e dalla [wiki italiana di Magic](https://magicthegathering.fandom.com/it) (CC BY-SA). Da rilanciare quando escono nuove pedine.
- Lingua della copia scelta all'inserimento; in modifica set e versione si scelgono solo dal catalogo (il numero non si scrive a mano).
- Filtri per rarità e colore a pulsanti; set, tipo e sottotipo (famiglia per One Piece, tipo mostro per Yu-Gi-Oh!) in menù a tendina con il numero di carte.
- Ordinamento per data, nome, prezzo, set o numero; quantità +/− nella vista elenco; selezione multipla tenendo premuta una carta. Una copia identica già presente aumenta la quantità invece di creare una nuova riga.
- Raccolte dentro ogni raccoglitore (deck, "Da scambiare"…): si creano con "＋ Raccolta" e si riempiono con "Scegli dalla collezione", dalla selezione multipla ("Aggiungi a…") o dalla scheda della carta. Ogni raccolta ha una parte principale e sezioni libere ("Comandante", "Side list", "Maybe list"…), ognuna con le sue copie; l'app indica quante copie mancano rispetto a quelle possedute. Eliminare una raccolta o una sezione non toglie le carte dal raccoglitore.

## Cataloghi (gratuiti, senza chiavi)

| Gioco | Fonte | Lingue |
|---|---|---|
| Magic | [Scryfall](https://scryfall.com/docs/api) | italiano + inglese, ricerca live |
| Yu-Gi-Oh! | indice notturno da [excavate-database-process](https://github.com/SantiagoRivera92/excavate-database-process) (MIT), immagini [YGOPRODeck](https://ygoprodeck.com/api-guide/) | italiano + inglese, ricerca offline |
| Pokémon | [TCGdex](https://tcgdex.dev) | italiano + inglese, ricerca live |
| One Piece | [OPTCG API](https://optcgapi.com); le DON!! che le mancano da [TCGCSV](https://tcgcsv.com), in `src/catalog/donCards.json` (da rigenerare a ogni nuovo set con `node scripts/build-don-cards.mjs`) | inglese (non esiste un'edizione italiana) |

Le risposte vengono memorizzate sul dispositivo per 24 ore.

### Indice Yu-Gi-Oh!

YGOPRODeck non ha i nomi italiani delle carte recenti, quindi l'app usa un indice compatto (circa 3 MB, 0,9 MB compresso) aggiornato una volta al mese (il giorno 1) da `.github/workflows/yugioh-index.yml` con `scripts/build-yugioh-index.mjs` e pubblicato sul branch `ygo-data`.

- L'app lo scarica da `EXPO_PUBLIC_YGO_INDEX_URL` (vedi `src/catalog/config.ts`), lo salva in SQLite e controlla se c'è un indice nuovo ogni 7 giorni.
- **L'URL deve essere pubblico.** Con il repository privato `raw.githubusercontent.com` non è raggiungibile: pubblica il branch `ygo-data` in un repository pubblico (o su un altro host) e imposta l'URL in un file `.env`.
- Ogni stampa ha set, rarità, lingua e illustrazione: nei set come i Rarity Collection lo stesso codice e la stessa rarità possono avere l'arte originale e una alternativa, che diventano due versioni distinte ("Arte alternativa 2"). L'immagine resta quella principale di YGOPRODeck. Un indice salvato prima di questa novità viene riscaricato da solo.
- Finché l'indice non è disponibile la ricerca usa YGOPRODeck online (meno nomi italiani recenti).
- Per generarlo a mano: `node scripts/build-yugioh-index.mjs` (scarica il dump, ~160 MB, e scrive `ygo-index.json`).

### Formati e carte bandite

Le legalità arrivano dai cataloghi, con due eccezioni:

- **One Piece**: carte bandite, coppie vietate e blocchi (lo Standard ammette dal blocco 2 da aprile 2026, uno in più ogni aprile; Extra li ammette tutti) sono in `src/catalog/onepieceRules.json`, letti dal [sito ufficiale](https://en.onepiece-cardgame.com/rules/restriction.html) con `node scripts/build-onepiece-rules.mjs`. Lo stesso workflow mensile dell’indice Yu-Gi-Oh! li pubblica sul branch `ygo-data`, da cui l’app prende quelli più recenti senza bisogno di una build.
- **Yu-Gi-Oh! Genesys**: i punti delle carte vengono da YGOPRODeck (`format=genesys`), il limite è 100.

### Prezzi

**Cardmarket** (sempre, senza token): il prezzo trend di Cardmarket ripubblicato dai cataloghi gratuiti, Scryfall per Magic (stampa inglese dello stesso numero, foil o normale), TCGdex per Pokémon (normale o holo) e YGOPRODeck per Yu-Gi-Oh! (un prezzo per carta: il minimo tra le stampe). Token, emblemi e dungeon di Magic non hanno prezzo su Scryfall: `scripts/build-magic-token-prices.mjs` li ricava ogni giorno dai listini pubblicati da Cardmarket (workflow `magic-token-prices.yml`, branch `magic-data`), al prezzo più basso tra i prodotti con quel token. Per One Piece, Lorcana e Riftbound si usano i listini giornalieri che Cardmarket stessa pubblica come file. Il listino di One Piece non dice quale prodotto è quale versione: `src/catalog/onepiecePrices.ts` lo ricava dal set inglese e dall’ordine dei prezzi, usando il prezzo americano solo come metro (non viene mai mostrato); se resta un dubbio il prezzo è marcato “versione stimata”. Le promo di One Piece non hanno prezzo Cardmarket. Cardmarket non ha un’API pubblica per app come questa, e le sue pagine non vengono lette.

**CardTrader** (facoltativo):

Con un token personale CardTrader (Impostazioni ⚙ nella home) i raccoglitori mostrano il prezzo dell’offerta più simile alla tua copia: stessa lingua, poi condizione più vicina, poi stessa finitura (foil/normale); se non ce ne sono, inglese e poi altre lingue. Fra offerte ugualmente simili vale la più economica; le copie gradate sono escluse. Quando l’offerta differisce, il prezzo è marcato con ≈ e la vista elenco dice cosa cambia (es. “inglese · SP”). Per Magic la stampa è riconosciuta esattamente tramite l’id Scryfall. Il token resta cifrato sul dispositivo. Non si fa scraping di marketplace.

Per Yu-Gi-Oh! CardTrader dà anche l’immagine della versione esatta, comprese le arti alternative: la carta nel raccoglitore la usa solo quando un solo blueprint corrisponde a set, numero, rarità e illustrazione; altrimenti resta l’immagine di YGOPRODeck.

I prezzi restano salvati sul telefono (24 ore, una voce per carta; quelli CardTrader più vecchi restano visibili fino a un mese mentre arrivano i nuovi): aggiungendo una carta si scarica solo il suo prezzo. Il tasto “↻ Aggiorna” del raccoglitore richiede subito quelli delle carte aperte (raccoglitore, deck o gruppo) dalla fonte scelta, tranne quelli letti da meno di 10 minuti; se la richiesta non riesce restano i precedenti. CardTrader scarica al massimo due espansioni alla volta.

## Verifiche

```bash
npm run typecheck
npm run lint
npm test
npx expo-doctor
```
