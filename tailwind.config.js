/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: { extend: { colors: { ink: "#20243a", muted: "#85899c", brand: "#6558d3", canvas: "#f7f8fc" }, boxShadow: { soft: "0 12px 35px rgba(32,36,58,.06)" } } },
  plugins: []
};
