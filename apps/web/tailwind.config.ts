import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#20252B",
        brand: "#3F7199",
        "brand-soft": "#E6F0F8",
        "brand-tint": "#EAF2F8",
        leaf: "#2f6f4e",
        saffron: "#d58a1f",
        mist: "#F6F7F9"
      }
    }
  },
  plugins: []
};

export default config;

