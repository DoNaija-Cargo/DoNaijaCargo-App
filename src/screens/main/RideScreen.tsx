import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { Feather, MaterialCommunityIcons } from "@expo/vector-icons";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import type { RidingStackParamList } from "../../navigation/types";
import { AppHeader } from "../../ui/AppHeader";
import { MapIllustration } from "../../ui/MapIllustration";
import { BobbingPin } from "../../ui/BobbingPin";
import { Button } from "../../ui/Button";
import { SafeAreaView } from "react-native-safe-area-context";
import { requestRide, VEHICLE_RATE_PREVIEW } from "../../rides/api";
import { AddressField, type AddressValue } from "../../ui/AddressField";
import { useSettings } from "../../settings/SettingsContext";
import { formatCurrency } from "../../lib/currency";

type Props = NativeStackScreenProps<RidingStackParamList, "Ride">;

const VEHICLES = [
  { key: "bike", icon: "moped", label: "Bike", desc: "Small items" },
  { key: "tricycle", icon: "rickshaw", label: "Tricycle", desc: "Medium loads" },
  { key: "van", icon: "van-utility", label: "Van", desc: "Heavy cargo" },
] as const;

const NEARBY_RIDERS = [
  { left: "16%", top: "14%", delay: 0 },
  { left: "47%", top: "9%", delay: 200 },
  { left: "67%", top: "24%", delay: 450 },
  { left: "29%", top: "28%", delay: 100 },
  { left: "75%", top: "11%", delay: 350 },
] as const;

export function RideScreen({ navigation }: Props) {
  const { currency } = useSettings();
  const [vehicle, setVehicle] = useState<(typeof VEHICLES)[number]["key"]>("bike");
  // No pre-filled demo address: an address the user didn't enter is one
  // they might not notice before requesting a rider to it.
  const [pickup, setPickup] = useState<AddressValue>({ address: "" });
  const [destination, setDestination] = useState<AddressValue>({ address: "" });
  const [error, setError] = useState("");
  const [requesting, setRequesting] = useState(false);

  const preview = VEHICLE_RATE_PREVIEW[vehicle];

  const handleRequest = async () => {
    if (!pickup.address.trim()) {
      setError("Enter a pickup location.");
      return;
    }
    if (!destination.address.trim()) {
      setError("Enter a delivery destination.");
      return;
    }
    setError("");
    setRequesting(true);
    try {
      const { id } = await requestRide({
        pickup: pickup.address.trim(),
        dropoff: destination.address.trim(),
        vehicleType: vehicle,
        // Place ids let the backend price by road distance and rank
        // drivers by how close they actually are.
        pickupPlaceId: pickup.placeId,
        dropoffPlaceId: destination.placeId,
      });
      navigation.navigate("RideActive", { rideId: id });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't request a rider. Please try again.");
    } finally {
      setRequesting(false);
    }
  };

  return (
    <View className="flex-1 bg-[#C8DCC5]">
      <View className="absolute inset-0 h-[420px]">
        <MapIllustration width="100%" height={420} />
      </View>
      {NEARBY_RIDERS.map((r, i) => (
        <View key={i} className="absolute" style={{ left: r.left, top: r.top }}>
          <BobbingPin delay={r.delay} />
        </View>
      ))}
      <SafeAreaView edges={["top"]}>
        <AppHeader />
      </SafeAreaView>


      <View className="absolute inset-x-0 bottom-0 rounded-t-3xl bg-white px-[18px] pb-4 pt-5 shadow-lg">
        <View className="items-center">
          <View className="h-1 w-9 rounded-full bg-[#D1D5DB]" />
        </View>
        <Text className="pt-4 text-headline font-outfit-semibold text-ink">Book a Rider</Text>

        <View className="mt-[14px] gap-2">
          <AddressField placeholder="Pickup location" value={pickup} onChange={setPickup} />
          <AddressField
            placeholder="Delivery destination"
            value={destination}
            onChange={(v) => {
              setDestination(v);
              setError("");
            }}
          />
        </View>
        {error ? <Text className="pt-2 text-footnote font-outfit-semibold text-[#DC2626]">{error}</Text> : null}

        <Text className="pt-4 font-outfit-semibold text-[11px] tracking-[0.55px] text-muted">VEHICLE TYPE</Text>
        <View className="mt-2 flex-row gap-2">
          {VEHICLES.map((v) => {
            const active = vehicle === v.key;
            return (
              <Pressable
                key={v.key}
                onPress={() => setVehicle(v.key)}
                className={`flex-1 items-center gap-1 rounded-xl border-[1.984px] px-[6px] py-[10px] active:opacity-70 ${
                  active ? "border-brand bg-[rgba(27,67,50,0.06)]" : "border-border-brand bg-surface"
                }`}
              >
                <MaterialCommunityIcons name={v.icon as any} size={22} color={active ? "#1B4332" : "#374151"} />
                <Text className={`font-outfit-bold text-[11px] ${active ? "text-brand" : "text-body"}`}>{v.label}</Text>
                <Text className="font-outfit text-[9.5px] text-muted">{v.desc}</Text>
              </Pressable>
            );
          })}
        </View>

        <View className="mt-[14px] flex-row items-center justify-between rounded-xl border-[0.661px] border-[rgba(27,67,50,0.07)] bg-surface px-[14px] py-3">
          <View>
            <Text className="font-outfit-semibold text-[10px] tracking-[0.4px] text-muted">PRICE ESTIMATE</Text>
            <Text className="font-outfit-extrabold text-[20px] text-ink">{formatCurrency(preview.priceEstimate, currency)}</Text>
          </View>
          <View className="items-end">
            <Text className="font-outfit-semibold text-[10px] tracking-[0.4px] text-muted">ETA</Text>
            <Text className="font-outfit-bold text-[16px] text-brand">~{preview.etaMin} min</Text>
          </View>
        </View>

        <View className="pt-[14px]">
          <Button label="Request Rider" onPress={handleRequest} loading={requesting} />
        </View>
      </View>
    </View>
  );
}
