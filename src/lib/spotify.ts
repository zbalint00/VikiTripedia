
const CLIENT_ID = import.meta.env.VITE_SPOTIFY_CLIENT_ID as string;

const REDIRECT_URI = `${window.location.origin}${import.meta.env.BASE_URL}`;

const AUTHORIZE_URL = "https://accounts.spotify.com/authorize";
const TOKEN_URL = "https://accounts.spotify.com/api/token";
const API_URL = "https://api.spotify.com/v1";

export const PLAYLIST_ID = "0gz6V5Sst8hn9Np8BDjLTr";
export const PLAYLIST_URI = `spotify:playlist:${PLAYLIST_ID}`;

const TOKEN_KEY = "vikitripedia_spotify_token";
const VERIFIER_KEY = "vikitripedia_spotify_verifier";
const STATE_KEY = "vikitripedia_spotify_state";

const SCOPES = [
  "streaming",
  "user-read-email",
  "user-read-private",
  "user-read-playback-state",
  "user-modify-playback-state",
  "playlist-read-private",
];

export interface SpotifyToken {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  token_type: string;
  scope: string;
}

function randomString(length: number): string {
  const possible =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

  const values = crypto.getRandomValues(new Uint8Array(length));

  return Array.from(values)
    .map((value) => possible[value % possible.length])
    .join("");
}

function base64UrlEncode(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";

  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });

  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

async function createCodeChallenge(verifier: string): Promise<string> {
  const data = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest("SHA-256", data);

  return base64UrlEncode(digest);
}

function saveToken(token: SpotifyToken): void {
  localStorage.setItem(TOKEN_KEY, JSON.stringify(token));
}

export function getStoredToken(): SpotifyToken | null {
  try {
    const raw = localStorage.getItem(TOKEN_KEY);

    if (!raw) return null;

    return JSON.parse(raw) as SpotifyToken;
  } catch {
    return null;
  }
}

export function disconnectSpotify(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(VERIFIER_KEY);
  localStorage.removeItem(STATE_KEY);
}

export async function loginToSpotify(): Promise<void> {
  if (!CLIENT_ID) {
    throw new Error("Hiányzik a VITE_SPOTIFY_CLIENT_ID változó.");
  }

  const verifier = randomString(64);
  const state = randomString(32);
  const challenge = await createCodeChallenge(verifier);

  sessionStorage.setItem(VERIFIER_KEY, verifier);
  sessionStorage.setItem(STATE_KEY, state);

  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: "code",
    redirect_uri: REDIRECT_URI,
    state,
    scope: SCOPES.join(" "),
    code_challenge_method: "S256",
    code_challenge: challenge,
  });

  window.location.assign(`${AUTHORIZE_URL}?${params.toString()}`);
}

async function exchangeCode(code: string): Promise<SpotifyToken> {
  const verifier = sessionStorage.getItem(VERIFIER_KEY);

  if (!verifier) {
    throw new Error("Hiányzik a Spotify PKCE verifier. Próbáld újra a belépést.");
  }

  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: REDIRECT_URI,
    client_id: CLIENT_ID,
    code_verifier: verifier,
  });

  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error_description || "Spotify hitelesítési hiba.");
  }

  const token: SpotifyToken = {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: Date.now() + data.expires_in * 1000,
    token_type: data.token_type,
    scope: data.scope,
  };

  saveToken(token);

  sessionStorage.removeItem(VERIFIER_KEY);
  sessionStorage.removeItem(STATE_KEY);

  return token;
}

export async function handleSpotifyCallback(): Promise<boolean> {
  const url = new URL(window.location.href);
  const code = url.searchParams.get("code");
  const returnedState = url.searchParams.get("state");
  const error = url.searchParams.get("error");

  if (!code && !error) return false;

  if (error) {
    window.history.replaceState({}, document.title, REDIRECT_URI);
    throw new Error(
      error === "access_denied"
        ? "A Spotify-hozzáférést nem engedélyezted."
        : `Spotify hitelesítési hiba: ${error}`,
    );
  }

  const expectedState = sessionStorage.getItem(STATE_KEY);

  if (!returnedState || returnedState !== expectedState) {
    window.history.replaceState({}, document.title, REDIRECT_URI);
    throw new Error("Érvénytelen Spotify hitelesítési állapot.");
  }

  try {
    await exchangeCode(code!);
    return true;
  } finally {
    window.history.replaceState({}, document.title, REDIRECT_URI);
  }
}

async function refreshToken(token: SpotifyToken): Promise<SpotifyToken> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: token.refresh_token,
    client_id: CLIENT_ID,
  });

  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });

  const data = await response.json();

  if (!response.ok) {
    disconnectSpotify();
    throw new Error(
      data.error_description || "A Spotify-munkamenet lejárt. Jelentkezz be újra.",
    );
  }

  const updatedToken: SpotifyToken = {
    access_token: data.access_token,
    refresh_token: data.refresh_token || token.refresh_token,
    expires_at: Date.now() + data.expires_in * 1000,
    token_type: data.token_type || token.token_type,
    scope: data.scope || token.scope,
  };

  saveToken(updatedToken);

  return updatedToken;
}

let refreshPromise: Promise<SpotifyToken> | null = null;

export async function getAccessToken(): Promise<string> {
  const token = getStoredToken();

  if (!token) {
    throw new Error("Nincs Spotify-hitelesítés.");
  }

  if (token.expires_at > Date.now() + 60_000) {
    return token.access_token;
  }

  if (!refreshPromise) {
    refreshPromise = refreshToken(token).finally(() => {
      refreshPromise = null;
    });
  }

  const updatedToken = await refreshPromise;

  return updatedToken.access_token;
}

export async function spotifyApi(
  endpoint: string,
  options: RequestInit = {},
): Promise<Response> {
  const accessToken = await getAccessToken();

  const response = await fetch(`${API_URL}${endpoint}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      ...options.headers,
    },
  });

  if (response.status === 401) {
    disconnectSpotify();
    throw new Error("A Spotify-hitelesítés lejárt. Csatlakoztasd újra.");
  }

  if (!response.ok) {
    const data = await response.json().catch(() => null);

    throw new Error(
      data?.error?.message || `Spotify API hiba: ${response.status}`,
    );
  }

  return response;
}
