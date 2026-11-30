import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#06070A",
        panel: "#0C0E14",
        panel2: "#11141B",
        line: "#1C202B",
        accent: "#C8F04B",
        ember: "#FF7A1A",
        fog: "#8B93A3",
        snow: "#F2F4F8",
      },
      fontFamily: {
        sans: [
          "ui-sans-serif",
          "-apple-system",
          "PingFang SC",
          "Hiragino Sans GB",
          "Microsoft YaHei",
          "Noto Sans SC",
          "sans-serif",
        ],
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
      boxShadow: {
        glow: "0 0 0 1px rgba(200,240,75,0.35), 0 0 48px rgba(200,240,75,0.10)",
      },
    },
  },
  plugins: [],
};

export default config;
