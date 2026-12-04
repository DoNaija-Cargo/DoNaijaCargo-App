import { ScrollView, Text, View } from "react-native";

/**
 * Shown instead of a blank white page when Firebase config is missing.
 *
 * The app cannot do anything without it, but silently rendering nothing
 * tells the developer nothing either. This names the exact variables that
 * are absent and where to get them.
 */
export function SetupRequiredScreen({ missing }: { missing: string[] }) {
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: "#FFFFFF" }}
      contentContainerStyle={{ padding: 24, maxWidth: 560, alignSelf: "center" }}
    >
      <Text style={{ fontSize: 22, fontWeight: "700", color: "#111827", marginBottom: 8 }}>
        Firebase config missing
      </Text>

      <Text style={{ fontSize: 15, lineHeight: 22, color: "#374151", marginBottom: 20 }}>
        The app can't start without it. Create a file called{" "}
        <Text style={{ fontWeight: "700" }}>.env</Text> in the project root with these values, then
        restart the dev server.
      </Text>

      <View
        style={{
          backgroundColor: "#FEF3C7",
          borderRadius: 12,
          padding: 16,
          marginBottom: 20,
        }}
      >
        <Text style={{ fontSize: 13, fontWeight: "700", color: "#78350F", marginBottom: 8 }}>
          Not set:
        </Text>
        {missing.map((name) => (
          <Text
            key={name}
            style={{ fontSize: 13, fontFamily: "monospace", color: "#78350F", lineHeight: 20 }}
          >
            {name}
          </Text>
        ))}
      </View>

      <Text style={{ fontSize: 15, fontWeight: "700", color: "#111827", marginBottom: 8 }}>
        Where to find them
      </Text>
      <Text style={{ fontSize: 14, lineHeight: 21, color: "#374151", marginBottom: 20 }}>
        Firebase Console → Project settings → Your apps → the web app's SDK config. Copy each value
        into .env with the EXPO_PUBLIC_ prefix shown above — without that prefix the values never
        reach the browser.
      </Text>

      <View style={{ backgroundColor: "#F3F5F4", borderRadius: 12, padding: 16, marginBottom: 20 }}>
        <Text style={{ fontSize: 12, fontFamily: "monospace", color: "#374151", lineHeight: 19 }}>
          EXPO_PUBLIC_FIREBASE_API_KEY=...{"\n"}
          EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN=...{"\n"}
          EXPO_PUBLIC_FIREBASE_PROJECT_ID=...{"\n"}
          EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET=...{"\n"}
          EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=...{"\n"}
          EXPO_PUBLIC_FIREBASE_APP_ID=...
        </Text>
      </View>

      <Text style={{ fontSize: 13, lineHeight: 20, color: "#8A9A92" }}>
        Deploying? Set the same variables in your host's dashboard — Vercel under Settings →
        Environment Variables. They're read at build time, so a change needs a redeploy.
      </Text>
    </ScrollView>
  );
}
