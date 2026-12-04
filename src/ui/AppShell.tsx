import type { ReactNode } from "react";
import { View } from "react-native";
import {
  CONTENT_MAX_WIDTH,
  PAGE_BACKGROUND,
  columnShadow,
  useIsWideScreen,
} from "./layout";

/**
 * Centres the whole app in a phone-width column on wide viewports.
 *
 * Done once at the root rather than per screen, so every screen — including
 * the full-bleed map and chat screens that don't use ScreenContainer — gets
 * the same treatment, and the bottom tab bar stays attached to the column
 * it belongs to.
 *
 * On a phone this renders its children untouched, so native behaviour and
 * the mobile browser are byte-for-byte what they were.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const isWide = useIsWideScreen();

  if (!isWide) return <>{children}</>;

  return (
    <View style={{ flex: 1, backgroundColor: PAGE_BACKGROUND, alignItems: "center" }}>
      <View
        style={[
          {
            flex: 1,
            width: "100%",
            maxWidth: CONTENT_MAX_WIDTH,
            backgroundColor: "#FFFFFF",
            overflow: "hidden",
          },
          columnShadow,
        ]}
      >
        {children}
      </View>
    </View>
  );
}
