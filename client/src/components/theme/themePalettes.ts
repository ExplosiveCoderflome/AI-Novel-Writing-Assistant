export const THEME_PALETTES = [
  "ink",
  "paper",
  "night",
  "bamboo",
  "amber",
  "rosewood",
  "nord",
] as const;

export type ThemePalette = (typeof THEME_PALETTES)[number];

export interface ThemePaletteSwatch {
  bg: string;
  card: string;
  sidebar: string;
  primary: string;
  accent: string;
  fg: string;
  muted: string;
  border: string;
}

export interface ThemePaletteMeta {
  id: ThemePalette;
  light: ThemePaletteSwatch;
  dark: ThemePaletteSwatch;
}

export const THEME_PALETTE_META: readonly ThemePaletteMeta[] = [
  {
    id: "ink",
    light: {
      bg: "#ffffff",
      card: "#f8fafc",
      sidebar: "#f1f5f9",
      primary: "#0f172a",
      accent: "#e2e8f0",
      fg: "#0f172a",
      muted: "#64748b",
      border: "#e2e8f0",
    },
    dark: {
      bg: "#0f172a",
      card: "#162036",
      sidebar: "#1e293b",
      primary: "#f8fafc",
      accent: "#334155",
      fg: "#f8fafc",
      muted: "#94a3b8",
      border: "#2d3b52",
    },
  },
  {
    id: "paper",
    light: {
      bg: "#f9f7f2",
      card: "#fdfcf9",
      sidebar: "#efe9dd",
      primary: "#6b431f",
      accent: "#e8dcc8",
      fg: "#34281d",
      muted: "#7b6b5a",
      border: "#dfd4c3",
    },
    dark: {
      bg: "#1f1914",
      card: "#2b231c",
      sidebar: "#362b22",
      primary: "#e3a757",
      accent: "#4d3c2b",
      fg: "#f4efe6",
      muted: "#c2b6a6",
      border: "#57473a",
    },
  },
  {
    id: "night",
    light: {
      bg: "#f2f7f9",
      card: "#fafdfe",
      sidebar: "#dce8ee",
      primary: "#1a9374",
      accent: "#cde8e5",
      fg: "#0e1625",
      muted: "#4d627f",
      border: "#c2d4dc",
    },
    dark: {
      bg: "#0b1322",
      card: "#121d30",
      sidebar: "#1b283f",
      primary: "#20b591",
      accent: "#1d3d49",
      fg: "#f1f5f9",
      muted: "#94a3b8",
      border: "#2e3d54",
    },
  },
  {
    id: "bamboo",
    light: {
      bg: "#f2f8f4",
      card: "#fafdfb",
      sidebar: "#e2efe6",
      primary: "#215a40",
      accent: "#d1e7d9",
      fg: "#172b20",
      muted: "#516e5c",
      border: "#c9decf",
    },
    dark: {
      bg: "#111c17",
      card: "#192921",
      sidebar: "#22362c",
      primary: "#5ec492",
      accent: "#284738",
      fg: "#e9f3ec",
      muted: "#9eb8a7",
      border: "#364f42",
    },
  },
  {
    id: "amber",
    light: {
      bg: "#faf5ec",
      card: "#fffcf7",
      sidebar: "#f1e5d3",
      primary: "#a85219",
      accent: "#f3dec0",
      fg: "#2f2014",
      muted: "#7a5e47",
      border: "#e2cfb7",
    },
    dark: {
      bg: "#1c1612",
      card: "#28201b",
      sidebar: "#362b24",
      primary: "#efa74f",
      accent: "#4d3826",
      fg: "#f4ece2",
      muted: "#bfa993",
      border: "#514237",
    },
  },
  {
    id: "rosewood",
    light: {
      bg: "#faf4f5",
      card: "#fffbfc",
      sidebar: "#f1e4e6",
      primary: "#84293d",
      accent: "#ecd6db",
      fg: "#311b20",
      muted: "#775960",
      border: "#e0cdd1",
    },
    dark: {
      bg: "#1f1417",
      card: "#2b1c20",
      sidebar: "#38252b",
      primary: "#e38ca0",
      accent: "#522f39",
      fg: "#f5ebed",
      muted: "#c1a5ac",
      border: "#523c42",
    },
  },
  {
    id: "nord",
    light: {
      bg: "#f2f6fa",
      card: "#fafcff",
      sidebar: "#e1ebf4",
      primary: "#2a578f",
      accent: "#d5e4f5",
      fg: "#1a2433",
      muted: "#56687f",
      border: "#cad8e7",
    },
    dark: {
      bg: "#161b23",
      card: "#1f2631",
      sidebar: "#293240",
      primary: "#6db6e8",
      accent: "#293d54",
      fg: "#eaeff5",
      muted: "#9fb0c4",
      border: "#3d495b",
    },
  },
];

export function isThemePalette(value: unknown): value is ThemePalette {
  return typeof value === "string" && (THEME_PALETTES as readonly string[]).includes(value);
}
