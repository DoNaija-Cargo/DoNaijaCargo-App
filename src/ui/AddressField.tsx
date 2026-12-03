import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { placesAutocomplete, type PlaceSuggestion } from "../places/api";

/**
 * A randomish session token. Google bills autocomplete far more cheaply when
 * the keystrokes leading to one pick share a token, so we mint one per
 * field-focus and retire it when a place is chosen.
 */
function newSessionToken(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const DEBOUNCE_MS = 300;
const MIN_QUERY_LENGTH = 3;

export type AddressValue = {
  /** What's shown in the field. Always present. */
  address: string;
  /**
   * Set only when the user picked a real suggestion. Free text leaves it
   * undefined, and the backend then prices without a distance component
   * rather than refusing the booking.
   */
  placeId?: string;
};

type AddressFieldProps = {
  placeholder: string;
  value: AddressValue;
  onChange: (value: AddressValue) => void;
};

export function AddressField({ placeholder, value, onChange }: AddressFieldProps) {
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [searching, setSearching] = useState(false);
  const [focused, setFocused] = useState(false);

  const sessionToken = useRef(newSessionToken());
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Guards against an older, slower request overwriting a newer one's results.
  const latestQuery = useRef("");

  useEffect(() => {
    return () => {
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
    };
  }, []);

  const search = useCallback((query: string) => {
    latestQuery.current = query;

    if (debounceTimer.current) clearTimeout(debounceTimer.current);

    if (query.trim().length < MIN_QUERY_LENGTH) {
      setSuggestions([]);
      setSearching(false);
      return;
    }

    setSearching(true);
    debounceTimer.current = setTimeout(async () => {
      const results = await placesAutocomplete({
        query,
        sessionToken: sessionToken.current,
      });
      // Discard if the user has typed on since this request went out.
      if (latestQuery.current !== query) return;
      setSuggestions(results);
      setSearching(false);
    }, DEBOUNCE_MS);
  }, []);

  const handleChangeText = (text: string) => {
    // Typing after a pick invalidates the placeId — the text no longer
    // describes the place that id points at.
    onChange({ address: text });
    search(text);
  };

  const handlePick = (suggestion: PlaceSuggestion) => {
    const address = [suggestion.primaryText, suggestion.secondaryText]
      .filter(Boolean)
      .join(", ");
    onChange({ address, placeId: suggestion.placeId });
    setSuggestions([]);
    latestQuery.current = address;
    // A token is spent once a place is selected.
    sessionToken.current = newSessionToken();
  };

  const showSuggestions = focused && suggestions.length > 0;

  return (
    <View>
      <View className="flex-row items-center gap-3 rounded-xl border-[1.322px] border-border-brand bg-surface px-[15px] py-[13px]">
        <Feather name="map-pin" size={18} color="#374151" />
        <TextInput
          className="flex-1 text-body font-outfit text-ink"
          placeholder={placeholder}
          placeholderTextColor="#99A1AF"
          value={value.address}
          onChangeText={handleChangeText}
          onFocus={() => {
            setFocused(true);
            sessionToken.current = newSessionToken();
          }}
          // Delayed so a tap on a suggestion registers before the list hides.
          onBlur={() => setTimeout(() => setFocused(false), 150)}
          autoCapitalize="words"
          autoCorrect={false}
        />
        {searching ? <ActivityIndicator size="small" color="#1B4332" /> : null}
        {value.placeId ? <Feather name="check-circle" size={16} color="#1B4332" /> : null}
      </View>

      {showSuggestions ? (
        <View className="mt-1 overflow-hidden rounded-xl border-[1.322px] border-border-brand bg-surface">
          {suggestions.map((suggestion, index) => (
            <Pressable
              key={suggestion.placeId}
              onPress={() => handlePick(suggestion)}
              className={`px-[15px] py-3 ${index > 0 ? "border-t-[0.661px] border-[rgba(27,67,50,0.08)]" : ""}`}
            >
              <Text className="font-outfit-semibold text-[13px] text-ink" numberOfLines={1}>
                {suggestion.primaryText}
              </Text>
              {suggestion.secondaryText ? (
                <Text className="pt-[2px] font-outfit text-[11px] text-muted" numberOfLines={1}>
                  {suggestion.secondaryText}
                </Text>
              ) : null}
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}
