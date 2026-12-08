/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        bg: { DEFAULT: 'rgb(var(--bg) / <alpha-value>)', subtle: 'rgb(var(--bg-subtle) / <alpha-value>)' },
        surface: { DEFAULT: 'rgb(var(--surface) / <alpha-value>)', raised: 'rgb(var(--surface-raised) / <alpha-value>)', hover: 'rgb(var(--surface-hover) / <alpha-value>)' },
        line: { DEFAULT: 'rgb(var(--line) / <alpha-value>)', strong: 'rgb(var(--line-strong) / <alpha-value>)' },
        ink: { DEFAULT: 'rgb(var(--ink) / <alpha-value>)', muted: 'rgb(var(--ink-muted) / <alpha-value>)', faint: 'rgb(var(--ink-faint) / <alpha-value>)' },
        accent: { DEFAULT: 'rgb(var(--accent) / <alpha-value>)', soft: 'rgb(var(--accent-soft) / <alpha-value>)', ink: 'rgb(var(--accent-ink) / <alpha-value>)' },
        danger: 'rgb(var(--danger) / <alpha-value>)',
        warn: 'rgb(var(--warn) / <alpha-value>)',
        success: 'rgb(var(--success) / <alpha-value>)'
      },
      fontFamily: {
        sans: ['"Segoe UI Variable Text"', 'Segoe UI', 'system-ui', 'sans-serif'],
        display: ['"Segoe UI Variable Display"', 'Segoe UI', 'system-ui', 'sans-serif'],
        mono: ['"Cascadia Code"', 'Cascadia Mono', 'Consolas', 'ui-monospace', 'monospace']
      },
      fontSize: {
        '2xs': ['0.6875rem', { lineHeight: '1rem' }]
      },
      borderRadius: { xl2: '10px' },
      boxShadow: {
        panel: '0 1px 0 0 rgb(255 255 255 / 0.02) inset, 0 12px 32px -18px rgb(0 0 0 / 0.75)',
        pop: '0 24px 64px -24px rgb(0 0 0 / 0.85), 0 0 0 1px rgb(var(--line-strong))'
      },
      keyframes: {
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
        'slide-up': { from: { opacity: '0', transform: 'translateY(4px)' }, to: { opacity: '1', transform: 'translateY(0)' } },
        'pulse-soft': { '0%,100%': { opacity: '1' }, '50%': { opacity: '0.45' } }
      },
      animation: {
        'fade-in': 'fade-in 120ms ease-out',
        'slide-up': 'slide-up 140ms ease-out',
        'pulse-soft': 'pulse-soft 1.8s ease-in-out infinite'
      }
    }
  },
  plugins: []
};
