export const isAndroid =
  import.meta.env.TAURI_ENV_PLATFORM === 'android' ||
  (/Android/i.test(navigator.userAgent) && '__TAURI_INTERNALS__' in window);
