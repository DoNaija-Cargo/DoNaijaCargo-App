import { useCallback, useEffect, useState } from "react";
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  Timestamp,
  updateDoc,
  writeBatch,
} from "firebase/firestore";
import { db } from "../lib/firebase";
import { useAuth } from "../auth/AuthContext";

export type AppNotification = {
  id: string;
  title: string;
  body: string;
  /** "tracking", "ride", "order", … drives the icon shown in the panel. */
  type: string;
  read: boolean;
  /** Relative, e.g. "2h ago". */
  time: string;
};

const FEED_LIMIT = 30;

function relativeTime(value: Timestamp | null): string {
  if (!value) return "just now";
  const seconds = Math.max(0, (Date.now() - value.toMillis()) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/**
 * The user's real notification feed, written by the backend alongside every
 * push (see functions/src/push.ts).
 *
 * Replaces the hardcoded sample array the header used to show. An empty
 * feed is now a truthful empty state rather than three invented events.
 */
export function useNotifications() {
  const { user } = useAuth();
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) {
      setNotifications([]);
      setLoading(false);
      return;
    }

    const feedQuery = query(
      collection(db, "users", user.uid, "notifications"),
      orderBy("createdAt", "desc"),
      limit(FEED_LIMIT),
    );

    return onSnapshot(
      feedQuery,
      (snap) => {
        setNotifications(
          snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              title: (data.title as string) ?? "",
              body: (data.body as string) ?? "",
              type: (data.type as string) ?? "general",
              read: data.read === true,
              time: relativeTime((data.createdAt as Timestamp | null) ?? null),
            };
          }),
        );
        setLoading(false);
      },
      (error) => {
        console.warn("[notifications] listen failed:", error);
        setLoading(false);
      },
    );
  }, [user]);

  const unreadCount = notifications.filter((n) => !n.read).length;

  const markAllRead = useCallback(async () => {
    if (!user) return;
    const unread = notifications.filter((n) => !n.read);
    if (!unread.length) return;

    try {
      const batch = writeBatch(db);
      for (const n of unread) {
        batch.update(doc(db, "users", user.uid, "notifications", n.id), { read: true });
      }
      await batch.commit();
    } catch (error) {
      console.warn("[notifications] markAllRead failed:", error);
    }
  }, [user, notifications]);

  const markRead = useCallback(
    async (id: string) => {
      if (!user) return;
      try {
        await updateDoc(doc(db, "users", user.uid, "notifications", id), { read: true });
      } catch (error) {
        console.warn("[notifications] markRead failed:", error);
      }
    },
    [user],
  );

  return { notifications, unreadCount, loading, markAllRead, markRead };
}
