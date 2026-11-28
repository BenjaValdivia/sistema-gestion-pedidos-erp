/** Tokens ERP corporativo: blanco, celeste corporativo y pizarra. @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: '#F8FAFC',   // Fondo principal / sidebar
        surface: '#FFFFFF',  // Cards, tablas, drawers
        line: '#E2E8F0',     // Bordes de superficies
        subtle: '#F1F5F9',   // Encabezados de tabla, superficies secundarias
        field: '#CBD5E1',    // Borde de inputs
        accent: {
          DEFAULT: '#0369A1',
          hover: '#075985',
          soft: '#E0F2FE',
        },
        ink: '#0F172A',      // Texto principal
        muted: '#475569',    // Texto secundario
        // Estados (solo para badges e indicadores)
        ok: { bg: '#DCFCE7', fg: '#166534' },
        info: { bg: '#E0F2FE', fg: '#0369A1' },
        neutral: { bg: '#F1F5F9', fg: '#475569' },
        bad: { bg: '#FEE2E2', fg: '#B91C1C' },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      transitionDuration: {
        DEFAULT: '150ms',
      },
    },
  },
  plugins: [],
}
