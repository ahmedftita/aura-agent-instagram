/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        ivory: {
          50: '#FFFFFF',
          100: '#F8F5EF',
          200: '#F1ECE2',
        },
        beige: {
          100: '#EFE8DC',
          200: '#E8DFD2',
          300: '#DACDBE',
        },
        champagne: {
          100: '#F1E6D6',
          200: '#E5D3B8',
          300: '#D8C3A5',
          400: '#CBB18D',
        },
        gold: {
          300: '#D4B988',
          400: '#C7A974',
          500: '#B99A62',
          600: '#9E7F47',
          700: '#7D6333',
        },
        charcoal: {
          50: '#F4F2EE',
          200: '#D6D1C8',
          400: '#887F74',
          500: '#6B6257',
          600: '#4F4940',
          700: '#3B3730',
          800: '#292722',
          900: '#292722',
        },
      },
      fontFamily: {
        serif: ['"Cormorant Garamond"', 'Georgia', 'serif'],
        sans: ['"Plus Jakarta Sans"', 'system-ui', '-apple-system', 'sans-serif'],
      },
      boxShadow: {
        luxury: '0 8px 30px -12px rgba(31, 29, 26, 0.08), 0 2px 6px -2px rgba(184, 147, 85, 0.06)',
        'luxury-hover': '0 14px 36px -14px rgba(31, 29, 26, 0.13), 0 4px 10px -2px rgba(184, 147, 85, 0.10)',
        gold: '0 8px 24px -8px rgba(184, 147, 85, 0.35)',
      },
    },
  },
  plugins: [],
};
