import type { ReadingTheme } from "@local-ai-reader/domain";

export interface ThemePalette {
  bg: string;
  surface: string;
  surfaceMuted: string;
  surfaceElevated: string;
  border: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  accentDark: string;
  accentSoft: string;
  accentHighlightBg: string;
  accentHighlightBorder: string;
  danger: string;
  dangerSoft: string;
  warning: string;
  warningSoft: string;
}

export const THEME_PALETTES: Record<ReadingTheme, ThemePalette> = {
  light: {
    bg: "#F6F7F5",
    surface: "#FFFFFF",
    surfaceMuted: "#EEF1EE",
    surfaceElevated: "#FFFFFF",
    border: "#E3E8E4",
    textPrimary: "#1A221E",
    textSecondary: "#526059",
    textMuted: "#84928B",
    accent: "#3E6B5D",
    accentDark: "#2F5448",
    accentSoft: "#E6F0EC",
    accentHighlightBg: "#E3EFEA",
    accentHighlightBorder: "#3E6B5D",
    danger: "#C24646",
    dangerSoft: "#FBEAEA",
    warning: "#B0741E",
    warningSoft: "#FDF4E3"
  },
  paper: {
    bg: "#F5F1E8",
    surface: "#FAF7F0",
    surfaceMuted: "#EDE7D9",
    surfaceElevated: "#FFFDF8",
    border: "#E2DAC9",
    textPrimary: "#2A241B",
    textSecondary: "#615646",
    textMuted: "#8E8270",
    accent: "#3E6B5D",
    accentDark: "#2E5247",
    accentSoft: "#E5EDE6",
    accentHighlightBg: "#E1ECE4",
    accentHighlightBorder: "#3E6B5D",
    danger: "#B84242",
    dangerSoft: "#F8E5E5",
    warning: "#A66A17",
    warningSoft: "#F9EED7"
  },
  dark: {
    bg: "#121614",
    surface: "#1B211E",
    surfaceMuted: "#232B27",
    surfaceElevated: "#222A26",
    border: "#2D3832",
    textPrimary: "#E9EFEA",
    textSecondary: "#A5B5AC",
    textMuted: "#73847B",
    accent: "#5FA08B",
    accentDark: "#4B8673",
    accentSoft: "#1E332B",
    accentHighlightBg: "#1F362E",
    accentHighlightBorder: "#68B19A",
    danger: "#E06C6C",
    dangerSoft: "#361D1D",
    warning: "#E0A44D",
    warningSoft: "#352916"
  }
};
