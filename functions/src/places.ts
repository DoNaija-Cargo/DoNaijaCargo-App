import { HttpsError, onCall } from "firebase-functions/v2/https";
import { defineSecret, defineString } from "firebase-functions/params";
import { randomUUID } from "node:crypto";

/**
 * Server key for the Google Maps Platform APIs (Places + Routes).
 *
 *   firebase functions:secrets:set GOOGLE_MAPS_SERVER_KEY
 *
 * Deliberately a SERVER key, held here and never shipped to the app. An
 * app-embedded Maps key is extractable from any build and bills to your
 * account until someone notices, so all Places/Routes traffic is proxied
 * through these callables instead. Restrict it in Google Cloud Console to
 * the Places API and Routes API only.
 */
export const GOOGLE_MAPS_SERVER_KEY = defineSecret("GOOGLE_MAPS_SERVER_KEY");

/**
 * Bias autocomplete toward one country. Nigeria by default — it keeps
 * results relevant and cuts the result set the user has to read.
 */
const PLACES_REGION = defineString("PLACES_REGION", { default: "ng" });

const PLACES_API = "https://places.googleapis.com/v1";

export type PlaceSuggestion = {
  placeId: string;
  /** "Ikeja City Mall" */
  primaryText: string;
  /** "Obafemi Awolowo Way, Ikeja, Lagos" */
  secondaryText: string;
};

type AutocompleteResponse = {
  suggestions?: Array<{
    placePrediction?: {
      placeId: string;
      structuredFormat?: {
        mainText?: { text?: string };
        secondaryText?: { text?: string };
      };
    };
  }>;
};

type PlaceDetailsResponse = {
  id?: string;
  formattedAddress?: string;
  location?: { latitude: number; longitude: number };
};

export type ResolvedPlace = {
  placeId: string;
  address: string;
  lat: number;
  lng: number;
};

/**
 * Resolve a place id to a verified address and coordinates.
 *
 * Called server-side before pricing, so the address a shipment is priced
 * and booked against is one Google confirmed — not a string the client
 * typed. A client that could supply its own coordinates could quote itself
 * a 1km price for a 1,000km delivery.
 */
export async function resolvePlace(placeId: string, apiKey: string): Promise<ResolvedPlace> {
  const response = await fetch(`${PLACES_API}/places/${encodeURIComponent(placeId)}`, {
    headers: {
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask": "id,formattedAddress,location",
    },
  });

  if (!response.ok) {
    throw new HttpsError("invalid-argument", `Could not resolve that address (HTTP ${response.status}).`);
  }

  const body = (await response.json()) as PlaceDetailsResponse;
  if (!body.location || !body.formattedAddress) {
    throw new HttpsError("invalid-argument", "That address has no usable location.");
  }

  return {
    placeId: body.id ?? placeId,
    address: body.formattedAddress,
    lat: body.location.latitude,
    lng: body.location.longitude,
  };
}

// ---------------------------------------------------------------------------
// placesAutocomplete
// ---------------------------------------------------------------------------

type AutocompleteInput = {
  query: string;
  /**
   * Groups keystrokes into one billable session. Generate once when the
   * field gains focus and reuse it until a place is picked — Google bills a
   * session far more cheaply than per-keystroke requests.
   */
  sessionToken?: string;
};

export const placesAutocomplete = onCall<AutocompleteInput>(
  { secrets: [GOOGLE_MAPS_SERVER_KEY] },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Sign in required.");

    const query = request.data?.query?.trim();
    if (!query || query.length < 3) {
      return { suggestions: [] as PlaceSuggestion[] };
    }

    const apiKey = GOOGLE_MAPS_SERVER_KEY.value();
    if (!apiKey) {
      // Address search degrades to plain free text rather than erroring, so
      // the app still works before Maps billing is set up.
      return { suggestions: [] as PlaceSuggestion[], unavailable: true };
    }

    const response = await fetch(`${PLACES_API}/places:autocomplete`, {
      method: "POST",
      headers: { "X-Goog-Api-Key": apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        input: query,
        includedRegionCodes: [PLACES_REGION.value()],
        sessionToken: request.data?.sessionToken ?? randomUUID(),
      }),
    });

    if (!response.ok) {
      console.error("Places autocomplete failed", response.status, await response.text());
      throw new HttpsError("unavailable", "Address search is unavailable right now.");
    }

    const body = (await response.json()) as AutocompleteResponse;

    const suggestions: PlaceSuggestion[] = (body.suggestions ?? [])
      .map((s) => s.placePrediction)
      .filter((p): p is NonNullable<typeof p> => !!p?.placeId)
      .map((p) => ({
        placeId: p.placeId,
        primaryText: p.structuredFormat?.mainText?.text ?? "",
        secondaryText: p.structuredFormat?.secondaryText?.text ?? "",
      }));

    return { suggestions };
  },
);
