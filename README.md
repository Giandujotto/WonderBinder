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

## Funzionalità

- Collezione locale su SQLite: nome italiano e inglese, set, numero, rarità, lingua della copia, quantità e condizione (M → PO).
- Home con un raccoglitore per gioco (Magic, Yu-Gi-Oh!, One Piece, Pokémon): ogni riquadro mostra le ultime carte aggiunte.
- Raccoglitore con ricerca (anche per nome inglese o numero), filtri per rarità, set, tipo e, per Magic, colore; vista griglia o elenco. Tocca per modificare, tieni premuto per rimuovere (la foto salvata viene cancellata).
- Aggiunta carta: cerca per nome in italiano o inglese, poi scegli set e versione; in alternativa inserimento manuale. La foto scattata dal modulo torna al modulo senza perdere i dati.

## Cataloghi (gratuiti, senza chiavi)

| Gioco | Fonte | Lingue |
|---|---|---|
| Magic | [Scryfall](https://scryfall.com/docs/api) | italiano + inglese, ricerca live |
| Yu-Gi-Oh! | indice notturno da [excavate-database-process](https://github.com/SantiagoRivera92/excavate-database-process) (MIT), immagini [YGOPRODeck](https://ygoprodeck.com/api-guide/) | italiano + inglese, ricerca offline |
| Pokémon | [TCGdex](https://tcgdex.dev) | italiano + inglese, ricerca live |
| One Piece | [OPTCG API](https://optcgapi.com) | inglese (non esiste un'edizione italiana) |

Le risposte vengono memorizzate sul dispositivo per 24 ore.

### Indice Yu-Gi-Oh!

YGOPRODeck non ha i nomi italiani delle carte recenti, quindi l'app usa un indice compatto (circa 3 MB, 0,9 MB compresso) generato ogni notte da `.github/workflows/yugioh-index.yml` con `scripts/build-yugioh-index.mjs` e pubblicato sul branch `ygo-data`.

- L'app lo scarica da `EXPO_PUBLIC_YGO_INDEX_URL` (vedi `src/catalog/config.ts`), lo salva in SQLite e lo aggiorna ogni 3 giorni.
- **L'URL deve essere pubblico.** Con il repository privato `raw.githubusercontent.com` non è raggiungibile: pubblica il branch `ygo-data` in un repository pubblico (o su un altro host) e imposta l'URL in un file `.env`.
- Finché l'indice non è disponibile la ricerca usa YGOPRODeck online (meno nomi italiani recenti).
- Per generarlo a mano: `node scripts/build-yugioh-index.mjs` (scarica il dump, ~160 MB, e scrive `ygo-index.json`).

### Prezzi (facoltativi)

Con un token personale CardTrader (Impostazioni ⚙ nella home) i raccoglitori mostrano il prezzo minimo in vendita. Il token resta cifrato sul dispositivo. Non si fa scraping di marketplace.

## Verifiche

```bash
npm run typecheck
npm run lint
npx expo-doctor
```
