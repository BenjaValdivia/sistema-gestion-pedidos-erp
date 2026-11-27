/** Tokens de la paleta blanco/celeste (inspiración Gemini Light). @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        cloud: '#F8FAFD',     // Fondo principal
        surface: '#FFFFFF',   // Superficie elevada
        ice: '#F0F4F9',       // Superficie secundaria (sidebar, headers de tabla)
        sapphire: '#0B57D0',  // Acento primario
        celeste: '#D3E3FD',   // Acento secundario / hover / activo
        skyglow: '#7CACF8',   // Acento luminoso (inputs activos, progreso)
        ink: '#1F1F1F',       // Texto principal
        muted: '#444746',     // Texto secundario
        hairline: '#E1E3E1',  // Bordes sutiles
        ok: { bg: '#E6F4EA', fg: '#137333' },
        info: { bg: '#E8F0FE', fg: '#1967D2' },
        bad: { bg: '#FCE8E6', fg: '#C5221F' },
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      boxShadow: {
        card: '0 1px 3px rgba(11, 87, 208, 0.06)',
      },
      backgroundImage: {
        gemini: 'linear-gradient(135deg, #0B57D0 0%, #38BDF8 100%)',
      },
      transitionDuration: {
        DEFAULT: '180ms',
      },
    },
  },
  plugins: [],
}
