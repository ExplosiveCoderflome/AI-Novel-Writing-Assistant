import tailwindcss from "tailwindcss";
import autoprefixer from "autoprefixer";

// Run after Tailwind expands utilities and @apply. Relative sizes already inherit
// the scale, and rem-based spacing and control dimensions must stay unchanged.
const uiFontScale = {
  postcssPlugin: "ui-font-scale",
  OnceExit(root) {
    if (root.source?.input.file?.includes("node_modules")) return;
    root.walkDecls("font-size", (decl) => {
      if (/^[\d.]+(?:rem|px)$/.test(decl.value)) {
        decl.value = `calc(${decl.value} * var(--ui-font-scale, 1))`;
      }
    });
  },
};

export default {
  plugins: [tailwindcss(), autoprefixer(), uiFontScale],
};
