import { FieldValue, getFirestore } from "firebase-admin/firestore";

const EXPO_PUSH_API = "https://exp.host/--/api/v2/push/send";

/** Expo accepts at most 100 messages per request. */
const BATCH_SIZE = 100;

export type PushMessage = {
  title: string;
  body: string;
  /** Delivered to the app as notification.request.content.data. */
  data?: Record<string, unknown>;
};

type ExpoTicket = {
  status: "ok" | "error";
  id?: string;
  message?: string;
  details?: { error?: string };
};

type ExpoPushResponse = { data?: ExpoTicket[] };

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Write the event into the user's in-app notification feed.
 *
 * `type` drives the icon and any tap-through on the client, so it is read
 * off the push payload's data rather than guessed from the title.
 */
async function recordNotification(uid: string, message: PushMessage): Promise<void> {
  try {
    await getFirestore()
      .collection("users")
      .doc(uid)
      .collection("notifications")
      .add({
        title: message.title,
        body: message.body,
        type: (message.data?.type as string) ?? "general",
        data: message.data ?? {},
        read: false,
        createdAt: FieldValue.serverTimestamp(),
      });
  } catch (error) {
    console.warn("[push] could not record notification:", error);
  }
}

async function tokensFor(uid: string): Promise<string[]> {
  const snap = await getFirestore()
    .collection("users")
    .doc(uid)
    .collection("pushTokens")
    .get();

  return snap.docs
    .filter((d) => d.data().active !== false)
    .map((d) => d.data().token as string)
    .filter(Boolean);
}

/**
 * Remove tokens Expo reports as dead.
 *
 * Without this, uninstalled apps accumulate forever and every send carries
 * a growing tail of failures.
 */
async function pruneDeadTokens(tokens: string[], tickets: ExpoTicket[]): Promise<void> {
  const db = getFirestore();
  const dead = tokens.filter(
    (_, i) => tickets[i]?.details?.error === "DeviceNotRegistered",
  );
  if (!dead.length) return;

  // Token is the document id, but we don't know the uid here, so find them.
  const writes = dead.map(async (token) => {
    const matches = await db.collectionGroup("pushTokens").where("token", "==", token).get();
    await Promise.all(matches.docs.map((d) => d.ref.update({ active: false })));
  });

  await Promise.all(writes);
}

/**
 * Send a notification to every device a user has registered.
 *
 * Never throws. A failed notification must not roll back the state change
 * that triggered it — a shipment still advanced even if the alert didn't land.
 */
export async function sendPushToUser(uid: string, message: PushMessage): Promise<void> {
  // Persist first, and regardless of whether a push can be delivered. The
  // in-app notification feed must show the event even when the user has
  // declined notifications, has no registered device, or was offline —
  // otherwise the feed silently disagrees with what actually happened.
  await recordNotification(uid, message);

  try {
    const tokens = await tokensFor(uid);
    if (!tokens.length) return;

    for (const group of chunk(tokens, BATCH_SIZE)) {
      const response = await fetch(EXPO_PUSH_API, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(
          group.map((to) => ({
            to,
            title: message.title,
            body: message.body,
            data: message.data ?? {},
            sound: "default",
            channelId: "shipment-updates",
          })),
        ),
      });

      if (!response.ok) {
        console.warn("[push] Expo returned", response.status, await response.text());
        continue;
      }

      const body = (await response.json()) as ExpoPushResponse;
      await pruneDeadTokens(group, body.data ?? []);
    }
  } catch (error) {
    console.warn("[push] send failed:", error);
  }
}
