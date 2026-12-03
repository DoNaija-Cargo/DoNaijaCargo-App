import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  addDoc,
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  Timestamp,
} from "firebase/firestore";
import { db } from "../lib/firebase";
import { useAuth } from "../auth/AuthContext";

export type ChatMessage = {
  id: string;
  from: "me" | "rider";
  text: string;
  time: string;
};

type ChatContextValue = {
  messages: ChatMessage[];
  unreadCount: number;
  /** Null until a ride is opened — nothing can be sent before then. */
  rideId: string | null;
  /** Point the provider at a ride's thread. Call when opening a chat. */
  openThread: (rideId: string | null) => void;
  sendMessage: (text: string) => Promise<void>;
  markRead: () => void;
};

const ChatContext = createContext<ChatContextValue | undefined>(undefined);

/** Enough for a single ride's conversation; threads are short-lived. */
const MESSAGE_LIMIT = 200;

function formatTime(value: Timestamp | null): string {
  const date = value?.toDate() ?? new Date();
  return date.toLocaleTimeString("en-NG", { hour: "numeric", minute: "2-digit" });
}

/**
 * Live chat for a ride, persisted in Firestore under
 * `rides/{rideId}/messages`.
 *
 * Replaces the previous client-side simulation (canned auto-replies on a
 * timer, lost on reload). Messages now survive restarts and are readable by
 * both parties to the ride.
 *
 * Note on who answers: there is no driver app yet, so nothing replies to
 * these messages. That is deliberate — a fake "rider" answering would be
 * worse than visible silence, because a customer would believe they had
 * reached someone. The thread is real and ready for a driver client to
 * write into.
 */
export function ChatProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [rideId, setRideId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [lastReadAt, setLastReadAt] = useState<number>(() => Date.now());

  const openThread = useCallback((nextRideId: string | null) => {
    setRideId(nextRideId);
    setMessages([]);
    setUnreadCount(0);
  }, []);

  useEffect(() => {
    if (!user || !rideId) {
      setMessages([]);
      setUnreadCount(0);
      return;
    }

    const messagesQuery = query(
      collection(db, "rides", rideId, "messages"),
      orderBy("createdAt", "asc"),
      limit(MESSAGE_LIMIT),
    );

    return onSnapshot(
      messagesQuery,
      (snap) => {
        const next: ChatMessage[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            // Anything not written by this user is the other party.
            from: data.senderUid === user.uid ? "me" : "rider",
            text: (data.text as string) ?? "",
            // Null while the serverTimestamp round-trips; fall back to now.
            time: formatTime((data.createdAt as Timestamp | null) ?? null),
          };
        });

        setMessages(next);

        const unread = snap.docs.filter((d) => {
          const data = d.data();
          if (data.senderUid === user.uid) return false;
          const createdAt = (data.createdAt as Timestamp | null)?.toMillis();
          return createdAt !== undefined && createdAt > lastReadAt;
        }).length;
        setUnreadCount(unread);
      },
      (error) => console.warn("[chat] listen failed:", error),
    );
  }, [user, rideId, lastReadAt]);

  const sendMessage = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || !user || !rideId) return;

      await addDoc(collection(db, "rides", rideId, "messages"), {
        senderUid: user.uid,
        text: trimmed,
        createdAt: serverTimestamp(),
      });
    },
    [user, rideId],
  );

  const markRead = useCallback(() => {
    setLastReadAt(Date.now());
    setUnreadCount(0);
  }, []);

  const value = useMemo(
    () => ({ messages, unreadCount, rideId, openThread, sendMessage, markRead }),
    [messages, unreadCount, rideId, openThread, sendMessage, markRead],
  );

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}

export function useChat() {
  const ctx = useContext(ChatContext);
  if (!ctx) throw new Error("useChat must be used within ChatProvider");
  return ctx;
}
