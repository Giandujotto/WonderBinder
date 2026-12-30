/**
 * Where the app downloads the Yu-Gi-Oh! search index built by `.github/workflows/yugioh-index.yml`.
 * The file must be publicly reachable (the GitHub repository is private, so raw.githubusercontent.com
 * only works once the `ygo-data` branch lives in a public repository or another public host).
 * Override without touching code with EXPO_PUBLIC_YGO_INDEX_URL in a `.env` file.
 */
export const YGO_INDEX_URL =
  process.env.EXPO_PUBLIC_YGO_INDEX_URL ??
  'https://raw.githubusercontent.com/Giandujotto/WonderBinder/ygo-data/ygo-index.json';

/** One Piece banned cards and blocks, published with the index above by the same workflow. */
/** Cardmarket prices of Magic tokens, rebuilt every day by .github/workflows/magic-token-prices.yml. */
export const MAGIC_TOKEN_PRICES_URL = 'https://raw.githubusercontent.com/Giandujotto/WonderBinder/magic-data/magic-token-prices.json';

export const ONEPIECE_RULES_URL = 'https://raw.githubusercontent.com/Giandujotto/WonderBinder/ygo-data/onepiece-rules.json';

/** How old the local Yu-Gi-Oh! index may get before the app fetches a new one. */
export const YGO_INDEX_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
