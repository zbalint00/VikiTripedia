import { useCallback, useEffect, useRef, useState } from "react";
import { css } from "@emotion/css";
import {
  disconnectSpotify,
  getAccessToken,
  getStoredToken,
  handleSpotifyCallback,
  loginToSpotify,
  PLAYLIST_URI,
  spotifyApi,
} from "../../lib/spotify";

declare global {
  interface Window {
    Spotify?: {
      Player: new (options: {
        name: string;
        getOAuthToken: (callback: (token: string) => void) => void;
        volume?: number;
      }) => SpotifyPlayerInstance;
    };
    onSpotifyWebPlaybackSDKReady?: () => void;
  }
}

interface SpotifyTrack {
  name: string;
  artists: { name: string }[];
  album: {
    images: { url: string }[];
  };
}

interface SpotifyPlaybackState {
  paused: boolean;
  position: number;
  duration: number;
  track_window: {
    current_track: SpotifyTrack;
  };
}

interface SpotifyPlayerInstance {
  connect: () => Promise<boolean>;
  disconnect: () => void;
  addListener: (event: string, callback: (data: any) => void) => boolean;
  removeListener: (event: string) => boolean;
  getCurrentState: () => Promise<SpotifyPlaybackState | null>;
  togglePlay: () => Promise<void>;
  nextTrack: () => Promise<void>;
  previousTrack: () => Promise<void>;
  setVolume: (volume: number) => Promise<void>;
  seek: (position: number) => Promise<void>;
  pause: () => Promise<void>;
  resume: () => Promise<void>;
}

const PLAYER_SCRIPT = "https://sdk.scdn.co/spotify-player.js";

const wrapper = css`
  position: fixed;
  z-index: 1000;
  right: 20px;
  bottom: 20px;
  box-sizing: border-box;
  width: min(360px, calc(100vw - 32px));
  max-height: calc(100dvh - 40px);
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 14px;
  border: 1px solid rgba(115, 77, 52, 0.14);
  border-radius: 18px;
  background: rgba(255, 250, 245, 0.97);
  box-shadow: 0 8px 32px rgba(67, 43, 27, 0.16);
  color: #543b2c;
  font-family: "Outfit", system-ui, sans-serif;
  backdrop-filter: blur(14px);

  @media (max-width: 760px) {
    right: 12px;
    bottom: calc(12px + env(safe-area-inset-bottom));
    width: calc(100vw - 24px);
    max-height: calc(100dvh - 24px - env(safe-area-inset-bottom));
    padding: 12px;
    border-radius: 16px;
  }

  @media (max-width: 380px) {
    right: 10px;
    bottom: calc(10px + env(safe-area-inset-bottom));
    width: calc(100vw - 20px);
    padding: 10px;
  }
`;

const header = css`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
`;

const brand = css`
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #987052;
`;

const status = css`
  font-size: 11px;
  color: #967f6d;
`;

const trackRow = css`
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
`;

const cover = css`
  width: 54px;
  height: 54px;
  flex: 0 0 54px;
  border-radius: 9px;
  object-fit: cover;
  background: #eadfd4;
`;

const trackInfo = css`
  flex: 1;
  min-width: 0;
`;

const trackName = css`
  overflow: hidden;
  color: #513827;
  font-size: 14px;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const artistName = css`
  overflow: hidden;
  margin-top: 3px;
  color: #927762;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const controls = css`
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 18px;
  margin-top: 12px;

  @media (max-width: 760px) {
    gap: clamp(12px, 5vw, 22px);
    margin-top: 10px;
  }

  @media (max-width: 380px) {
    gap: 12px;
  }
`;

const controlButton = css`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 34px;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: #76533d;
  font-size: 19px;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;

  &:hover {
    background: #f0e5da;
  }

  &:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  @media (max-width: 380px) {
    flex-basis: 30px;
    width: 30px;
    height: 30px;
    font-size: 17px;
  }
`;

const playButton = css`
  width: 42px;
  height: 42px;
  flex-basis: 42px;
  background: #80583e;
  color: white;
  font-size: 19px;

  &:hover {
    background: #68452f;
  }

  @media (max-width: 380px) {
    width: 38px;
    height: 38px;
    flex-basis: 38px;
  }
`;

const activeButton = css`
  color: #b66c36;
  background: #f4e7da;
`;

const progressRow = css`
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  margin-top: 12px;
  color: #987e69;
  font-size: 10px;
  font-variant-numeric: tabular-nums;

  span {
    flex: 0 0 auto;
  }
`;

const progress = css`
  flex: 1 1 auto;
  min-width: 0;
  width: 100%;
  height: 5px;
  accent-color: #936342;
  cursor: pointer;
  touch-action: pan-y;
`;

const bottomRow = css`
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
  margin-top: 10px;
`;

const smallButton = css`
  border: 0;
  padding: 5px 8px;
  border-radius: 7px;
  background: transparent;
  color: #927762;
  font-size: 11px;
  cursor: pointer;

  &:hover {
    background: #f0e5da;
  }
`;

const collapsedLauncher = css`
  position: fixed;
  z-index: 1001;
  right: 20px;
  bottom: 20px;

  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;

  min-height: 46px;
  padding: 0 18px;

  border: 1px solid rgba(115, 77, 52, 0.2);
  border-radius: 24px;

  background: #80583e;
  color: white;

  box-shadow: 0 6px 24px rgba(67, 43, 27, 0.24);

  font-family: "Outfit", system-ui, sans-serif;
  font-size: 13px;
  font-weight: 600;

  cursor: pointer;
  transition:
    transform 0.2s ease,
    background 0.2s ease;

  &:hover {
    background: #68452f;
    transform: translateY(-2px);
  }

  &:active {
    transform: scale(0.96);
  }

  @media (max-width: 760px) {
    right: 14px;
    bottom: calc(14px + env(safe-area-inset-bottom));
    min-height: 44px;
    padding: 0 16px;
    font-size: 12px;
  }

  @media (prefers-reduced-motion: reduce) {
    transition: none;
  }
`;

const volume = css`
  width: 76px;
  max-width: 25vw;
  accent-color: #936342;
  cursor: pointer;
`;

function formatTime(ms: number): string {
  const seconds = Math.floor(ms / 1000);

  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function loadSpotifySdk(): Promise<void> {
  if (window.Spotify) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${PLAYER_SCRIPT}"]`,
    );

    const timeout = window.setTimeout(() => {
      reject(new Error("A Spotify lejátszó SDK nem töltődött be."));
    }, 15000);

    window.onSpotifyWebPlaybackSDKReady = () => {
      window.clearTimeout(timeout);
      resolve();
    };

    if (!existing) {
      const script = document.createElement("script");
      script.src = PLAYER_SCRIPT;
      script.async = true;
      script.onerror = () => {
        window.clearTimeout(timeout);
        reject(new Error("Nem sikerült betölteni a Spotify SDK-t."));
      };
      document.body.appendChild(script);
    }
  });
}

export default function SpotifyPlayer() {
  const playerRef = useRef<SpotifyPlayerInstance | null>(null);
  const deviceIdRef = useRef<string | null>(null);

  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [authorized, setAuthorized] = useState(!!getStoredToken());
  const [playing, setPlaying] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volumeValue, setVolumeValue] = useState(0.65);
  const [track, setTrack] = useState<SpotifyTrack | null>(null);
  const [message, setMessage] = useState("");
  const [showPlayer, setShowPlayer] = useState(true);

  const startPlaylist = useCallback(async () => {
    if (!deviceIdRef.current) {
      setMessage("A Spotify-lejátszó még nem áll készen.");
      return;
    }

    try {
      await spotifyApi("/me/player", {
        method: "PUT",
        body: JSON.stringify({
          device_ids: [deviceIdRef.current],
          play: false,
        }),
      });

      await spotifyApi("/me/player/play", {
        method: "PUT",
        body: JSON.stringify({
          context_uri: PLAYLIST_URI,
        }),
      });

      setMessage("");
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Nem sikerült elindítani a zenét.",
      );
    }
  }, []);

  const connectPlayer = useCallback(async () => {
    if (playerRef.current || connecting) return;

    setConnecting(true);
    setMessage("Spotify-lejátszó betöltése...");

    try {
      await loadSpotifySdk();

      const player = new window.Spotify!.Player({
        name: "VikiTripedia",
        getOAuthToken: (callback) => {
          getAccessToken()
            .then(callback)
            .catch((error) => {
              setMessage(
                error instanceof Error ? error.message : "Spotify token hiba.",
              );
            });
        },
        volume: volumeValue,
      });

      player.addListener(
        "ready",
        async ({ device_id }: { device_id: string }) => {
          deviceIdRef.current = device_id;
          setConnected(true);
          setMessage("Spotify csatlakoztatva. Playlist indítása...");

          await startPlaylist();
        },
      );

      player.addListener("not_ready", () => {
        deviceIdRef.current = null;
        setConnected(false);
        setMessage("A Spotify-lejátszó jelenleg nem elérhető.");
      });

      player.addListener(
        "player_state_changed",
        (state: SpotifyPlaybackState | null) => {
          if (!state) return;

          setPlaying(!state.paused);
          setPosition(state.position);
          setDuration(state.duration);
          setTrack(state.track_window.current_track);
        },
      );

      player.addListener(
        "initialization_error",
        ({ message }: { message: string }) => {
          setMessage(`Spotify inicializálási hiba: ${message}`);
        },
      );

      player.addListener(
        "authentication_error",
        ({ message }: { message: string }) => {
          disconnectSpotify();
          setAuthorized(false);
          setMessage(`Spotify hitelesítési hiba: ${message}`);
        },
      );

      player.addListener(
        "account_error",
        ({ message }: { message: string }) => {
          setMessage(`Spotify-fiók hiba: ${message}`);
        },
      );

      player.addListener(
        "playback_error",
        ({ message }: { message: string }) => {
          setMessage(`Lejátszási hiba: ${message}`);
        },
      );

      const success = await player.connect();

      if (!success) {
        throw new Error("Nem sikerült csatlakozni a Spotify-hoz.");
      }

      playerRef.current = player;
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Spotify csatlakozási hiba.",
      );
    } finally {
      setConnecting(false);
    }
  }, [connecting, volumeValue, startPlaylist]);

  useEffect(() => {
    let active = true;

    handleSpotifyCallback()
      .then((handled) => {
        if (!active) return;

        if (handled) {
          setAuthorized(true);
          setMessage("Spotify-fiók sikeresen csatlakoztatva.");
        }
      })
      .catch((error) => {
        if (active) {
          setMessage(
            error instanceof Error
              ? error.message
              : "Spotify hitelesítési hiba.",
          );
        }
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!authorized) return;

    connectPlayer();

    return () => {
      playerRef.current?.disconnect();
      playerRef.current = null;
      deviceIdRef.current = null;
      setConnected(false);
    };
  }, [authorized]);

  useEffect(() => {
    if (!playerRef.current) return;

    playerRef.current.setVolume(volumeValue).catch(console.error);
  }, [volumeValue]);

  useEffect(() => {
    if (!playerRef.current || !playing) return;

    const interval = window.setInterval(async () => {
      const state = await playerRef.current?.getCurrentState();

      if (state) {
        setPosition(state.position);
      }
    }, 1000);

    return () => window.clearInterval(interval);
  }, [playing]);

  useEffect(() => {
    return () => {
      playerRef.current?.disconnect();
    };
  }, []);

  async function toggleShuffle() {
    const next = !shuffle;

    if (!deviceIdRef.current) return;

    try {
      await spotifyApi(
        `/me/player/shuffle?state=${next}&device_id=${deviceIdRef.current}`,
        { method: "PUT" },
      );

      setShuffle(next);
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Nem sikerült módosítani a shuffle-t.",
      );
    }
  }

  async function togglePlayback() {
    try {
      await playerRef.current?.togglePlay();
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Nem sikerült vezérelni a lejátszást.",
      );
    }
  }

  async function skipNext() {
    await playerRef.current?.nextTrack();
  }

  async function skipPrevious() {
    await playerRef.current?.previousTrack();
  }

  function handleDisconnect() {
    playerRef.current?.disconnect();
    playerRef.current = null;
    deviceIdRef.current = null;

    disconnectSpotify();

    setAuthorized(false);
    setConnected(false);
    setPlaying(false);
    setTrack(null);
    setMessage("Spotify leválasztva.");
  }

  if (!showPlayer) {
    return (
      <button
        type="button"
        className={collapsedLauncher}
        onClick={() => setShowPlayer(true)}
        aria-label="Spotify lejátszó megnyitása"
      >
        <span aria-hidden="true">♫</span>
        Zenelejátszó
      </button>
    );
  }

  return (
    <section className={wrapper} aria-label="Spotify mini lejátszó">
      <div className={header}>
        <span className={brand}>♫ VikiTripedia Music</span>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span className={status}>
            {connected
              ? "Csatlakoztatva"
              : authorized
                ? "Kapcsolódás..."
                : "Nincs csatlakoztatva"}
          </span>

          <button
            className={smallButton}
            onClick={() => setShowPlayer(false)}
            aria-label="Lejátszó összecsukása"
          >
            −
          </button>
        </div>
      </div>

      {!authorized ? (
        <div>
          <div className={status} style={{ marginBottom: 10 }}>
            Csatlakoztasd a Spotify-fiókodat a közös playlist lejátszásához.
          </div>

          <button
            className={smallButton}
            onClick={() =>
              loginToSpotify().catch((error) => setMessage(error.message))
            }
          >
            Spotify csatlakoztatása
          </button>
        </div>
      ) : (
        <>
          <div className={trackRow}>
            {track?.album.images[0]?.url ? (
              <img
                className={cover}
                src={track.album.images[0].url}
                alt="Album borító"
              />
            ) : (
              <div className={cover} />
            )}

            <div className={trackInfo}>
              <div className={trackName}>
                {track?.name || "VikiTripedia playlist"}
              </div>

              <div className={artistName}>
                {track?.artists.map((artist) => artist.name).join(", ") ||
                  "Még nincs lejátszott szám"}
              </div>
            </div>
          </div>

          <div className={progressRow}>
            <span>{formatTime(position)}</span>

            <input
              className={progress}
              type="range"
              min={0}
              max={Math.max(duration, 1)}
              value={Math.min(position, duration || 0)}
              onChange={(event) => {
                const value = Number(event.target.value);
                setPosition(value);
                playerRef.current?.getCurrentState().then((state) => {
                  if (state) {
                    // A seek metódus a Spotify SDK-ban külön érhető el.
                    const seekable =
                      playerRef.current as SpotifyPlayerInstance & {
                        seek: (position: number) => Promise<void>;
                      };
                    seekable.seek(value).catch(console.error);
                  }
                });
              }}
              aria-label="Lejátszás pozíciója"
            />

            <span>{formatTime(duration)}</span>
          </div>

          <div className={controls}>
            <button
              className={`${controlButton} ${shuffle ? activeButton : ""}`}
              onClick={toggleShuffle}
              disabled={!connected}
              aria-label="Shuffle"
              title="Shuffle"
            >
              ⤨
            </button>

            <button
              className={controlButton}
              onClick={skipPrevious}
              disabled={!connected}
              aria-label="Előző szám"
              title="Előző szám"
            >
              ⏮
            </button>

            <button
              className={`${controlButton} ${playButton}`}
              onClick={
                playing
                  ? togglePlayback
                  : track
                    ? togglePlayback
                    : startPlaylist
              }
              disabled={!connected}
              aria-label={playing ? "Szünet" : "Lejátszás"}
              title={playing ? "Szünet" : "Lejátszás"}
            >
              {playing ? "Ⅱ" : "▶"}
            </button>

            <button
              className={controlButton}
              onClick={skipNext}
              disabled={!connected}
              aria-label="Következő szám"
              title="Következő szám"
            >
              ⏭
            </button>
          </div>

          <div className={bottomRow}>
            <button
              className={smallButton}
              onClick={startPlaylist}
              disabled={!connected}
            >
              Playlist indítása
            </button>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                flexShrink: 0,
              }}
            >
              <span className={status}>Vol.</span>
              <input
                className={volume}
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={volumeValue}
                onChange={(event) => setVolumeValue(Number(event.target.value))}
                aria-label="Hangerő"
              />
            </div>
          </div>

          <div className={bottomRow}>
            <button className={smallButton} onClick={handleDisconnect}>
              Spotify leválasztása
            </button>
          </div>
        </>
      )}

      {message && (
        <div className={status} role="status" style={{ marginTop: 9 }}>
          {message}
        </div>
      )}
    </section>
  );
}
