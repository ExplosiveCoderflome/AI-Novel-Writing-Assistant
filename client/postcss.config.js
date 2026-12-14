import tailwindcss from "tailwindcss";
import autoprefixer from "autoprefixer";

// Run after Tailwind expands utilities and @apply. Scale explicit rem/px font-size
// and line-height together so enlarged text keeps comfortable leading, while leaving
// unitless line-heights, em/% sizes, and layout geometry untouched.
const uiFontScale = {
  postcssPlugin: "ui-font-scale",
  OnceExit(root) {
    if (root.source?.input.file?.includes("node_modules")) return;
    root.walkDecls(/^(?:font-size|line-height)$/, (decl) => {
      if (/^[\d.]+(?:rem|px)$/.test(decl.value)) {
        decl.value = `calc(${decl.value} * var(--ui-font-scale, 1))`;
      }
    });
  },
};

export default {
  plugins: [tailwindcss(), autoprefixer(), uiFontScale],
};
