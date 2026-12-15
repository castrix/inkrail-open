export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: false },
  modules: ['@nuxtjs/tailwindcss'],
  css: ['~/assets/css/main.css', '~/assets/css/room.css', '~/assets/css/shelves.css', '~/assets/css/mobile.css', '~/assets/css/title-index.css'],
  runtimeConfig: {
    ownerPassword: '',
    ownerSessionSecret: '',
    authBypass: process.env.AUTH_BYPASS === 'true',
    remoteBrowserControl: process.env.REMOTE_BROWSER_CONTROL === 'true',
    codexTranslationModel: process.env.CODEX_TRANSLATION_MODEL || '',
    codexTranslationReasoningEffort: process.env.CODEX_TRANSLATION_REASONING_EFFORT || 'low',
    translationTargetLanguage: process.env.TRANSLATION_TARGET_LANGUAGE || 'English',
    dataDir: process.env.DATA_DIR || './data',
    public: {
      appName: process.env.NUXT_PUBLIC_APP_NAME || 'Inkrail'
    }
  },
  nitro: {
    ...(process.env.INKRAIL_BUILD_OUTPUT ? { output: { dir: process.env.INKRAIL_BUILD_OUTPUT } } : {}),
    // The HTTP Tailscale endpoint serves the client bundle directly.
    compressPublicAssets: { gzip: true, brotli: false },
    experimental: { websocket: true }
  },
  vite: {
    server: { allowedHosts: true }
  },
  app: {
    head: {
      title: 'Inkrail — Library',
      htmlAttrs: { lang: 'en' },
      link: [
        { rel: 'manifest', href: '/manifest.webmanifest' },
        { rel: 'icon', type: 'image/x-icon', href: '/favicon.ico?v=ink2' },
        { rel: 'icon', type: 'image/svg+xml', href: '/icon.svg?v=ink2' },
        { rel: 'apple-touch-icon', sizes: '180x180', href: '/apple-touch-icon.png?v=ink2' }
      ],
      meta: [
        { name: 'description', content: 'A self-hosted novel and manga library with installable sources.' },
        { name: 'theme-color', content: '#171620' },
        { name: 'color-scheme', content: 'dark' }
      ]
    }
  },
  typescript: { strict: true, typeCheck: true }
})
