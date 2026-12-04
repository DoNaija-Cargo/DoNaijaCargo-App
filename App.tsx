import "./global.css";
import { useCallback } from "react";
import { NavigationContainer } from "@react-navigation/native";
import { StatusBar } from "expo-status-bar";
import * as SplashScreenModule from "expo-splash-screen";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import {
  useFonts,
  Outfit_400Regular,
  Outfit_500Medium,
  Outfit_600SemiBold,
  Outfit_700Bold,
  Outfit_800ExtraBold,
  Outfit_900Black,
} from "@expo-google-fonts/outfit";
import { AuthNavigator } from "./src/navigation/AuthNavigator";
import { MainTabNavigator } from "./src/navigation/MainTabNavigator";
import { AuthProvider, useAuth } from "./src/auth/AuthContext";
import { authLinking, mainLinking } from "./src/navigation/linking";
import { AppShell } from "./src/ui/AppShell";
import { SetupRequiredScreen } from "./src/ui/SetupRequiredScreen";
import { firebaseConfigValid, missingFirebaseVars } from "./src/lib/firebase";
import { SettingsProvider } from "./src/settings/SettingsContext";

SplashScreenModule.preventAutoHideAsync();

/**
 * NavigationContainer takes the linking config for whichever tree is
 * mounted. Remounting it on auth change (via `key`) is deliberate: the
 * container reads `linking` once, so swapping configs without a remount
 * would leave the browser URL being matched against the wrong tree.
 */
function NavigationRoot() {
  const { isAuthenticated, isInitializing } = useAuth();
  if (isInitializing) return null;

  // Two elements rather than one with a swapped prop: the linking config is
  // generic over its own param list, so a single container cannot be typed
  // for both trees. The distinct keys also force the remount described above.
  const documentTitle = {
    formatter: (options?: { title?: string }) =>
      options?.title ? `${options.title} · D.O Naija Cargo` : "D.O Naija Cargo",
  };

  return isAuthenticated ? (
    <NavigationContainer key="main" linking={mainLinking} documentTitle={documentTitle}>
      <StatusBar style="dark" />
      <AppShell>
        <MainTabNavigator />
      </AppShell>
    </NavigationContainer>
  ) : (
    <NavigationContainer key="auth" linking={authLinking} documentTitle={documentTitle}>
      <StatusBar style="dark" />
      <AppShell>
        <AuthNavigator />
      </AppShell>
    </NavigationContainer>
  );
}

export default function App() {
  const [fontsLoaded] = useFonts({
    Outfit_400Regular,
    Outfit_500Medium,
    Outfit_600SemiBold,
    Outfit_700Bold,
    Outfit_800ExtraBold,
    Outfit_900Black,
  });

  const onLayout = useCallback(async () => {
    if (fontsLoaded) {
      await SplashScreenModule.hideAsync();
    }
  }, [fontsLoaded]);

  if (!fontsLoaded) {
    return null;
  }

  // Before the providers: AuthProvider talks to Firebase on mount, so with
  // no config it would fail again behind this screen.
  if (!firebaseConfigValid) {
    return (
      <GestureHandlerRootView style={{ flex: 1 }} onLayout={onLayout}>
        <SafeAreaProvider>
          <SetupRequiredScreen missing={missingFirebaseVars} />
        </SafeAreaProvider>
      </GestureHandlerRootView>
    );
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }} onLayout={onLayout}>
      <SafeAreaProvider>
        <SettingsProvider>
          <AuthProvider>
            <NavigationRoot />
          </AuthProvider>
        </SettingsProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
