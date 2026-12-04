import { Platform, useWindowDimensions } from "react-native";

/**
 * Width of the app's content column.
 *
 * The screens were drawn against a 393px phone frame. Letting that stretch
 * across a 1280px monitor is what makes a ported mobile app read as a phone
 * app in a browser: a single email field spanning the whole display looks
 * like a mistake rather than a design.
 *
 * Constraining and centring the column is the honest fix for a mobile-first
 * product on desktop — the same approach Twitter, Instagram and most
 * ported apps take. A genuinely desktop-native layout (persistent side
 * nav, multi-column dashboards, data tables) is a redesign of every screen,
 * not a port, and is deliberately not attempted here.
 *
 * 520px keeps the phone proportions the design depends on while leaving the
 * controls comfortably tappable.
 */
export const CONTENT_MAX_WIDTH = 520;

/** Above this, show the page background around the column. */
export const WIDE_BREAKPOINT = 600;

/**
 * True when there is room beside the content column.
 *
 * Driven by window width rather than Platform.OS, so a narrow browser
 * window behaves exactly like a phone and a tablet gets the wide treatment.
 */
export function useIsWideScreen(): boolean {
  const { width } = useWindowDimensions();
  return width >= WIDE_BREAKPOINT;
}

/**
 * Style for a centred, width-capped column.
 *
 * On native this is a no-op (phones are never wider than the cap), so the
 * same component tree serves both platforms without branching.
 */
export function contentColumnStyle(isWide: boolean) {
  return isWide
    ? { width: "100%" as const, maxWidth: CONTENT_MAX_WIDTH, alignSelf: "center" as const }
    : undefined;
}

/**
 * Page background behind the column on wide screens.
 *
 * Without it the centred content floats on white with no sense of a page;
 * a faint tint reads as deliberate layout instead of a rendering bug.
 */
export const PAGE_BACKGROUND = "#EEF1EF";

/** Web-only shadow lifting the column off the page background. */
export const columnShadow = Platform.select({
  web: {
    boxShadow: "0 0 0 1px rgba(27,67,50,0.06), 0 2px 24px rgba(27,67,50,0.07)",
  },
  default: {},
}) as object;
