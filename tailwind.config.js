/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './popup/popup.html',
    './popup/popup.js',
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Outfit', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      colors: {
        synergy: {
          bg:          '#1e1e2e',
          surface:     '#2a2a3e',
          border:      '#3a3a54',
          text:        '#cdd6f4',
          muted:       '#6c7086',
          accent:      '#7c6af7',
          'accent-dk': '#6b5ce7',
          success:     '#a6e3a1',
          error:       '#f38ba8',
          warning:     '#fab387',
        },
      },
    },
  },
  plugins: [],
};
