import { httpsCallable } from "firebase/functions";
import { functions } from "../lib/firebase";

export type PlaceSuggestion = {
  placeId: string;
  primaryText: string;
  secondaryText: string;
};

type AutocompleteInput = { query: string; sessionToken?: string };
type AutocompleteOutput = { suggestions: PlaceSuggestion[]; unavailable?: boolean };

const placesAutocompleteCallable = httpsCallable<AutocompleteInput, AutocompleteOutput>(
  functions,
  "placesAutocomplete",
);

/**
 * Address suggestions, proxied through our backend so the Maps key stays
 * server-side.
 *
 * Returns an empty list rather than throwing when address search is
 * unavailable — the caller falls back to plain free-text entry.
 */
export async function placesAutocomplete(input: AutocompleteInput): Promise<PlaceSuggestion[]> {
  try {
    const { data } = await placesAutocompleteCallable(input);
    return data.suggestions ?? [];
  } catch (error) {
    console.warn("[places] autocomplete failed:", error);
    return [];
  }
}
