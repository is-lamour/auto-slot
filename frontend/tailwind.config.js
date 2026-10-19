/** Цвета берутся из CSS-переменных (см. src/index.css) — так тему СТО можно подменить
 *  на лету, не пересобирая стили. Каналы HSL без hsl(): нужны для прозрачности (bg-brand/10). */
const token = (name) => `hsl(var(--${name}) / <alpha-value>)`;

/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        background: token("background"),
        surface: token("surface"),
        foreground: token("foreground"),
        muted: token("muted"),
        "muted-foreground": token("muted-foreground"),
        border: token("border"),
        brand: token("brand"),
        "brand-foreground": token("brand-foreground"),
        danger: token("danger"),
        success: token("success"),
      },
      borderRadius: {
        DEFAULT: "var(--radius)",
        lg: "var(--radius)",
        md: "calc(var(--radius) * 0.7)",
        sm: "calc(var(--radius) * 0.45)",
      },
      fontFamily: {
        sans: ['"Onest Variable"', "system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"],
      },
      // Тени задаются переменными: вне клиентской части (.client-ui) они равны none и админка не меняется
      boxShadow: {
        card: "var(--shadow-card, none)",
        lift: "var(--shadow-lift, none)",
        btn: "var(--shadow-btn, none)",
      },
      keyframes: {
        "step-in": {
          from: { opacity: "0", transform: "translateX(var(--step-from, 12px))" },
          to: { opacity: "1", transform: "translateX(0)" },
        },
        "fade-up": {
          from: { opacity: "0", transform: "translateY(8px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
        pop: {
          "0%": { transform: "scale(0.6)", opacity: "0" },
          "60%": { transform: "scale(1.12)", opacity: "1" },
          "100%": { transform: "scale(1)" },
        },
        "delayed-in": {
          from: { opacity: "0" },
          to: { opacity: "1" },
        },
      },
      animation: {
        "step-in": "step-in 220ms cubic-bezier(0.2, 0.7, 0.2, 1)",
        "fade-up": "fade-up 320ms cubic-bezier(0.2, 0.7, 0.2, 1) backwards",
        pop: "pop 260ms cubic-bezier(0.2, 0.9, 0.3, 1.2)",
        // Задержка 300 мс: на быстрой сети индикатор загрузки страницы не успевает мелькнуть
        "delayed-in": "delayed-in 200ms ease-out 300ms backwards",
      },
    },
  },
  plugins: [],
};
