import type { Config } from 'tailwindcss'

export default <Partial<Config>>{
  content: [
    './components/**/*.{js,vue,ts}',
    './layouts/**/*.vue',
    './pages/**/*.vue',
    './composables/**/*.{js,ts}',
    './app.vue'
  ],
  theme: {
    extend: {
      colors: {
        ink: '#14131c',
        paper: '#faf5f1',
        moss: '#4d435f',
        rust: '#b85d3c',
        gold: 'rgb(var(--gold-rgb, 255 171 137) / <alpha-value>)'
      },
      fontFamily: {
        sans: ['Inter', 'Noto Sans', 'system-ui', 'sans-serif'],
        serif: ['Literata', 'Noto Serif TC', 'Georgia', 'serif']
      }
    }
  }
}
