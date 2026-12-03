/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        display: ['Orbitron', 'monospace'],
        body: ['Inter', 'sans-serif'],
        mono: ['JetBrains Mono', 'monospace'],
      },
      colors: {
        cockpit: {
          bg: '#0a0c0f',
          surface: '#111318',
          card: '#161b22',
          border: '#1f2937',
          cyan: '#00d4ff',
          'cyan-dim': '#0099bb',
          amber: '#f59e0b',
          'amber-dim': '#b45309',
          red: '#ef4444',
          green: '#10b981',
          muted: '#6b7280',
        },
      },
      backgroundImage: {
        'carbon': "url(\"data:image/svg+xml,%3Csvg width='8' height='8' viewBox='0 0 8 8' xmlns='http://www.w3.org/2000/svg'%3E%3Cg fill='%23ffffff' fill-opacity='0.015'%3E%3Cpath d='M0 0h4v4H0zM4 4h4v4H4z'/%3E%3C/g%3E%3C/svg%3E\")",
      },
      animation: {
        'pulse-red': 'pulseRed 1.5s ease-in-out infinite',
        'needle': 'needleSweep 0.3s ease-out',
        'glow-cyan': 'glowCyan 2s ease-in-out infinite',
      },
      keyframes: {
        pulseRed: {
          '0%,100%': { boxShadow: '0 0 10px #ef4444, 0 0 20px #ef4444' },
          '50%': { boxShadow: '0 0 25px #ef4444, 0 0 50px #ef4444, 0 0 80px #ef444488' },
        },
        glowCyan: {
          '0%,100%': { boxShadow: '0 0 5px #00d4ff44' },
          '50%': { boxShadow: '0 0 15px #00d4ff88' },
        },
      },
      boxShadow: {
        'inner-cyan': 'inset 0 1px 0 0 rgba(0,212,255,0.1)',
        'glow-cyan': '0 0 15px rgba(0,212,255,0.3)',
        'glow-amber': '0 0 15px rgba(245,158,11,0.3)',
        'glow-red': '0 0 20px rgba(239,68,68,0.5)',
      },
    },
  },
  plugins: [],
};
