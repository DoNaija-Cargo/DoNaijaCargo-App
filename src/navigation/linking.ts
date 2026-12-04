import type { LinkingOptions } from "@react-navigation/native";
import type { AuthStackParamList, MainTabParamList } from "./types";

/** Shared by both trees. app.json declares the matching native `scheme`. */
const prefixes = ["donaijacargo://", "https://donaijacargo.web.app"];

/**
 * URL routing.
 *
 * Without this every screen lives at `/`: the browser Back button does
 * nothing, a refresh dumps the user back at the start, and no page can be
 * linked to or bookmarked. On the web that is the difference between a
 * phone app running in a tab and an actual web app.
 *
 * Paths are chosen to read like a website rather than mirroring the
 * navigator tree — `/track/DNC12345`, not `/TrackingTab/Track`.
 *
 * Screens whose params cannot be reconstructed from a URL are deliberately
 * NOT given paths. GetEstimate carries a whole priced quote, and Chat
 * carries a rider object; a URL can only supply strings, so linking
 * straight to them would restore a screen with missing data. They stay
 * reachable by navigating, and a refresh there lands on the parent screen —
 * correct, if slightly abrupt.
 */
/**
 * Two configs, because RootNavigator swaps the whole tree on auth state.
 * One combined config would describe screens that are not mounted, which
 * React Navigation warns about and which makes path matching ambiguous.
 */
export const authLinking: LinkingOptions<AuthStackParamList> = {
  prefixes,
  config: {
    screens: {
      Splash: "",
      SignIn: "sign-in",
      SignUp: "sign-up",
    },
  },
};

export const mainLinking: LinkingOptions<MainTabParamList> = {
  prefixes,
  config: {
    screens: {
      HomeTab: {
        path: "",
        screens: {
          Home: "",
          MyShipments: "shipments",
          Haulage: "haulage",
          Shop: "shop",
        },
      },
      ShipTab: {
        path: "ship",
        screens: {
          Ship: "",
          // GetEstimate and Confirmed omitted: a quote cannot be rebuilt
          // from a URL, and a tracking ref alone is the Track screen's job.
        },
      },
      // A plain screen, not a stack — TrackScreen sits directly on the tab.
      TrackingTab: "track",
      RidingTab: {
        path: "ride",
        screens: {
          Ride: "",
          RideActive: "active/:rideId",
        },
      },
      AccountTab: {
        path: "account",
        screens: {
          Account: "",
          PaymentMethods: "payment-methods",
          Settings: "settings",
          OrderHistory: "orders",
        },
      },
    },
  },
};
