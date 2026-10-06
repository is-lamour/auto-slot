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
      keyframes: {
        "step-in": {
          from: { opacity: "0", transform: "translateX(var(--step-from, 12px))" },
          to: { opacity: "1", transform: "translateX(0)" },
        },
      },
      animation: { "step-in": "step-in 220ms cubic-bezier(0.2, 0.7, 0.2, 1)" },
    },
  },
  plugins: [],
};
