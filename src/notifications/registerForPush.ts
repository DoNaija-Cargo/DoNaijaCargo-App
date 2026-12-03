import { Platform } from "react-native";
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "../lib/firebase";

/**
 * How a notification behaves when it arrives with the app in the foreground.
 *
 * SDK 57 note: `shouldShowAlert` is deprecated in favour of the explicit
 * `shouldShowBanner` / `shouldShowList` pair.
 */
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

const ANDROID_CHANNEL_ID = "shipment-updates";

/**
 * Android 13+ will not show the permission prompt unless a channel exists
 * first, so this must run before requesting permission or fetching a token.
 */
async function ensureAndroidChannel(): Promise<void> {
  if (Platform.OS !== "android") return;

  await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL_ID, {
    name: "Shipment updates",
    importance: Notifications.AndroidImportance.DEFAULT,
    vibrationPattern: [0, 250, 250, 250],
    lightColor: "#1B4332",
  });
}

function projectId(): string | undefined {
  // easConfig is populated in EAS builds; expoConfig.extra.eas covers local
  // dev builds. getExpoPushTokenAsync rejects outright without one.
  return (
    Constants.easConfig?.projectId ??
    (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId
  );
}

export type PushRegistrationResult =
  | { status: "registered"; token: string }
  | { status: "denied" }
  | { status: "unsupported"; reason: string };

/**
 * Register this device for push and store the token against the user.
 *
 * Never throws. Push is a nice-to-have: a user who declines, or runs in a
 * simulator, or hits a network blip fetching the token, must still get a
 * fully working app.
 */
export async function registerForPush(uid: string): Promise<PushRegistrationResult> {
  // Simulators and emulators have no push transport. Expo Go on Android
  // lost remote push in SDK 53, so a development build is required.
  if (!Device.isDevice) {
    return { status: "unsupported", reason: "Push needs a physical device." };
  }

  try {
    await ensureAndroidChannel();

    const existing = await Notifications.getPermissionsAsync();
    let granted = existing.granted;

    if (!granted && existing.canAskAgain) {
      const requested = await Notifications.requestPermissionsAsync();
      granted = requested.granted;
    }

    if (!granted) return { status: "denied" };

    const id = projectId();
    if (!id) {
      return { status: "unsupported", reason: "No EAS projectId configured." };
    }

    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: id });

    // Keyed by token, not by device: one user may have several devices, and
    // re-registering the same device must not create duplicates.
    await setDoc(
      doc(db, "users", uid, "pushTokens", token),
      {
        token,
        platform: Platform.OS,
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );

    return { status: "registered", token };
  } catch (error) {
    console.warn("[push] registration failed:", error);
    return { status: "unsupported", reason: "Could not reach the push service." };
  }
}

/** Call on sign-out so a shared device stops receiving the old user's alerts. */
export async function unregisterPush(uid: string): Promise<void> {
  try {
    if (!Device.isDevice) return;
    const id = projectId();
    if (!id) return;
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: id });
    await setDoc(
      doc(db, "users", uid, "pushTokens", token),
      { revokedAt: serverTimestamp(), active: false },
      { merge: true },
    );
  } catch (error) {
    console.warn("[push] unregister failed:", error);
  }
}
