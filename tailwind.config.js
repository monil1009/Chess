/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        chess: {
          light: '#F0D9B5',
          dark: '#B58863',
          green: '#4CAF50',
          red: '#F44336',
          blue: '#2196F3',
          accent: '#E8A020',
        },
        bg: {
          primary: '#161512',
          secondary: '#1E1C1A',
          tertiary: '#272421',
          card: '#1E1C1A',
          hover: '#272421',
        },
        text: {
          primary: '#FFFFFF',
          secondary: '#9E9B97',
          muted: '#6B6967',
          accent: '#E8A020',
        },
        border: {
          default: '#2A2825',
          subtle: '#1E1C1A',
        },
        rating: {
          best: '#00CC73',
          excellent: '#6FAA3E',
          good: '#96B73E',
          inaccuracy: '#E6C033',
          mistake: '#E87C3E',
          blunder: '#E85555',
        }
      },
      fontFamily: {
        sans: ['var(--font-inter)', 'system-ui', 'sans-serif'],
        display: ['var(--font-outfit)', 'system-ui', 'sans-serif'],
        mono: ['var(--font-mono)', 'Consolas', 'monospace'],
      },
      animation: {
        'fade-in': 'fadeIn 0.3s ease-out',
        'slide-up': 'slideUp 0.3s ease-out',
        'slide-down': 'slideDown 0.2s ease-out',
        'pulse-slow': 'pulse 3s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        'board-flash': 'boardFlash 0.5s ease-out',
        'rating-up': 'ratingUp 0.6s ease-out',
        'rating-down': 'ratingDown 0.6s ease-out',
        'piece-move': 'pieceMove 0.15s ease-out',
      },
      keyframes: {
        fadeIn: { from: { opacity: 0 }, to: { opacity: 1 } },
        slideUp: { from: { opacity: 0, transform: 'translateY(12px)' }, to: { opacity: 1, transform: 'translateY(0)' } },
        slideDown: { from: { opacity: 0, transform: 'translateY(-8px)' }, to: { opacity: 1, transform: 'translateY(0)' } },
        boardFlash: { '0%': { opacity: 1 }, '50%': { opacity: 0.6 }, '100%': { opacity: 1 } },
        ratingUp: { '0%': { color: '#fff' }, '50%': { color: '#00CC73' }, '100%': { color: '#00CC73' } },
        ratingDown: { '0%': { color: '#fff' }, '50%': { color: '#E85555' }, '100%': { color: '#E85555' } },
        pieceMove: { from: { transform: 'scale(1.1)' }, to: { transform: 'scale(1)' } },
      },
      boxShadow: {
        'board': '0 20px 60px rgba(0,0,0,0.6)',
        'card': '0 4px 20px rgba(0,0,0,0.3)',
        'glow-green': '0 0 20px rgba(0, 204, 115, 0.3)',
        'glow-accent': '0 0 20px rgba(232, 160, 32, 0.3)',
      }
    },
  },
  plugins: [],
}
