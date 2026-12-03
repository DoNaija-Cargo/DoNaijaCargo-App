import { useCallback, useEffect, useState } from "react";
import { collection, deleteDoc, doc, onSnapshot, orderBy, query } from "firebase/firestore";
import { db } from "../lib/firebase";
import { useAuth } from "../auth/AuthContext";

export type PaymentMethod = {
  id: string;
  last4: string;
  brand: string;
  expMonth: string;
  expYear: string;
  bank?: string;
};

/**
 * Cards saved from real completed payments.
 *
 * These are gateway authorization tokens plus display metadata — the app
 * never sees, sends or stores a card number. A card appears here after it
 * has successfully paid for something, which is why there is no "add card"
 * form: there is nothing safe for the app to collect.
 */
export function usePaymentMethods() {
  const { user } = useAuth();
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) {
      setMethods([]);
      setLoading(false);
      return;
    }

    const methodsQuery = query(
      collection(db, "users", user.uid, "paymentMethods"),
      orderBy("lastUsedAt", "desc"),
    );

    return onSnapshot(
      methodsQuery,
      (snap) => {
        setMethods(
          snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              last4: (data.last4 as string) ?? "••••",
              brand: (data.brand as string) ?? "card",
              expMonth: (data.expMonth as string) ?? "",
              expYear: (data.expYear as string) ?? "",
              ...(data.bank ? { bank: data.bank as string } : {}),
            };
          }),
        );
        setLoading(false);
      },
      (error) => {
        console.warn("[paymentMethods] listen failed:", error);
        setLoading(false);
      },
    );
  }, [user]);

  /** Forget a card. Removes our token for it; charges nothing. */
  const removeMethod = useCallback(
    async (id: string) => {
      if (!user) return;
      await deleteDoc(doc(db, "users", user.uid, "paymentMethods", id));
    },
    [user],
  );

  return { methods, loading, removeMethod };
}
