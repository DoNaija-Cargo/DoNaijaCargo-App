import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Feather, MaterialCommunityIcons } from "@expo/vector-icons";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import type { AccountStackParamList } from "../../navigation/types";
import { ScreenContainer } from "../../ui/ScreenContainer";
import { BackHeader } from "../../ui/BackHeader";
import { useWallet } from "../../wallet/useWallet";
import { usePaymentMethods, type PaymentMethod } from "../../wallet/usePaymentMethods";
import { useSettings } from "../../settings/SettingsContext";
import { formatCurrency } from "../../lib/currency";

type Props = NativeStackScreenProps<AccountStackParamList, "PaymentMethods">;

/** Brand strip colour. Falls back to the app green for anything unfamiliar. */
function brandColor(brand: string): string {
  const normalized = brand.toLowerCase();
  if (normalized.includes("master")) return "#EB001B";
  if (normalized.includes("visa")) return "#1A1F71";
  if (normalized.includes("verve")) return "#00425F";
  return "#1B4332";
}

function brandLabel(brand: string): string {
  if (!brand || brand.toLowerCase() === "card") return "CARD";
  return brand.toUpperCase().slice(0, 10);
}

export function PaymentMethodsScreen({ navigation }: Props) {
  const { wallet } = useWallet();
  const { currency } = useSettings();
  const { methods, loading, removeMethod } = usePaymentMethods();
  const [removing, setRemoving] = useState<string | null>(null);

  const handleRemove = async (method: PaymentMethod) => {
    setRemoving(method.id);
    try {
      await removeMethod(method.id);
    } finally {
      setRemoving(null);
    }
  };

  return (
    <ScreenContainer scroll>
      <BackHeader title="Payment Methods" subtitle="Cards, bank & wallet" onBack={() => navigation.goBack()} />

      <View className="mt-5 gap-3">
        <View className="flex-row items-center gap-3 rounded-2xl border-[1.322px] border-border-brand bg-surface px-4 py-[14px]">
          <View className="size-10 items-center justify-center rounded-xl bg-[rgba(27,67,50,0.08)]">
            <MaterialCommunityIcons name="wallet-outline" size={20} color="#1B4332" />
          </View>
          <View className="flex-1">
            <Text className="font-outfit-semibold text-[14px] text-ink">D.O Naija Wallet</Text>
            <Text className="font-outfit text-[11.5px] text-muted">
              {wallet ? `${formatCurrency(wallet.balance, currency)} available · ${wallet.walletId}` : "···"}
            </Text>
          </View>
        </View>

        {methods.map((method) => (
          <View
            key={method.id}
            className="flex-row items-center gap-3 rounded-2xl border-[1.322px] border-border-brand bg-white px-4 py-[14px]"
          >
            <View
              className="h-10 w-14 items-center justify-center rounded-lg"
              style={{ backgroundColor: brandColor(method.brand) }}
            >
              <Text className="font-outfit-extrabold text-[9px] text-white">{brandLabel(method.brand)}</Text>
            </View>
            <View className="flex-1">
              <Text className="font-outfit-semibold text-[14px] text-ink">•••• {method.last4}</Text>
              <Text className="font-outfit text-[11.5px] text-muted">
                {method.expMonth && method.expYear ? `Expires ${method.expMonth}/${method.expYear.slice(-2)}` : "Saved card"}
                {method.bank ? ` · ${method.bank}` : ""}
              </Text>
            </View>
            <Pressable
              onPress={() => void handleRemove(method)}
              disabled={removing === method.id}
              hitSlop={8}
              className="pl-1"
              testID={`remove-card-${method.id}`}
            >
              <Feather name="trash-2" size={17} color={removing === method.id ? "#D1D5DB" : "#9CA3AF"} />
            </Pressable>
          </View>
        ))}

        {!loading && methods.length === 0 ? (
          <View className="items-center rounded-2xl border-[1.322px] border-dashed border-border-brand px-5 py-7">
            <Feather name="credit-card" size={24} color="#8A9A92" />
            <Text className="pt-3 font-outfit-semibold text-[13px] text-ink">No saved cards yet</Text>
            <Text className="pt-1 text-center font-outfit text-[11.5px] text-muted">
              Cards are saved automatically after you pay. Top up your wallet and choose “save card” on the
              payment page.
            </Text>
          </View>
        ) : null}

        {/*
          There is deliberately no "add card" form here.

          Card details are entered on the payment gateway's own page during a
          real payment, and what comes back is a token — never a card number.
          Collecting a PAN in this app would put the whole codebase in
          PCI-DSS scope for no benefit, and the previous version of this
          screen only kept the numbers in local component state anyway, so
          they silently vanished on unmount.
        */}
        <View className="flex-row items-start gap-2 rounded-2xl bg-[#EEF1EF] px-4 py-3">
          <Feather name="shield" size={15} color="#1B4332" />
          <Text className="flex-1 font-outfit text-[11.5px] text-muted">
            Card details are handled by our payment provider and never stored in the app.
          </Text>
        </View>
      </View>
    </ScreenContainer>
  );
}
