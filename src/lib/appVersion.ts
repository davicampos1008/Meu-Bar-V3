export const WEB_APP_VERSION = '2.4.0';
export const DEFAULT_APP_ID = 'com.meubar.app';
export const DEFAULT_APP_NAME = 'Meu Bar';

// Slug opcional configurado por env no deploy (ex.: usuario/meu-bar)
export const CONFIGURED_GITHUB_REPO = String(
  import.meta.env.VITE_GITHUB_REPO_SLUG || ''
).trim();

// Timestamp do build na nuvem (fallback para data atual do carregamento)
export const WEB_BUILD_TIMESTAMP =
  typeof __BUILD_TIMESTAMP__ !== 'undefined' ? __BUILD_TIMESTAMP__ : new Date().toISOString();

declare const __BUILD_TIMESTAMP__: string | undefined;
