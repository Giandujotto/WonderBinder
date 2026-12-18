# WonderBinder — istruzioni del workspace

- App mobile Expo SDK 58, React Native e TypeScript; mantieni compatibilità Android ed Expo/EAS.
- Usa Expo Router: schermate in `app/`, logica condivisa in `src/`.
- Usa `npx expo install` per aggiungere moduli Expo compatibili con lo SDK installato.
- Le carte e le foto sono locali per impostazione predefinita. Non introdurre account o sincronizzazione senza richiesta esplicita.
- Non fare scraping di marketplace. Integra API solo tramite endpoint e modalità d'accesso autorizzati; non inserire segreti nell'app client.
- Per API di catalogo crea un provider per gioco, indipendente dal modello SQLite del raccoglitore.
- Prima di dichiarare completato un cambiamento, esegui `npm run typecheck` e `npx expo-doctor`.
