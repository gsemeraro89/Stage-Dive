"use client";

// The one YouTube player of the site. It lives in the root layout, so it keeps playing while
// the visitor moves between pages. The same player is shown either inside the concert page
// (when that page's concert is the one playing) or docked in the bottom bar.
//
// YouTube rules followed here (CLAUDE.md): one player per page, never hidden while playing,
// never smaller than 200x200, nothing drawn on top of it, `origin` concert, playback starts
// from a click, and auto-advance only happens in this always-visible player.

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { fixedAnchor } from "@/lib/player/anchor";
import { framePlacement } from "@/lib/player/placement";
import { adoptsStandby, shouldOffer, standbyShown, type Standby } from "@/lib/player/standby";
import { browserStore, clearResume, readResume, RESUME_SAVE_EVERY_MS, serializeResume, writeResume } from "@/lib/player/resume";
import { DOCK_PLAYER, type RecommendedArtist, type Track } from "@/lib/player-types";

export type PlayerStatus = "idle" | "loading" | "playing" | "paused" | "error";

interface PlayerState {
  current: Track | null;
  queue: Track[];
  /** "You might also like" for what is playing: similar artists, each with a concert to play. */
  suggestions: RecommendedArtist[];
  hasPrevious: boolean;
  status: PlayerStatus;
  /** Seconds played and total, updated about once a second. */
  time: number;
  duration: number;
  /** True when the player is shown inside the page rather than in the bottom bar. */
  inPage: boolean;
  /**
   * True while the concert brought back after a page load (src/lib/player/resume.ts) waits, paused at
   * the second the visitor had reached, for its first press of play.
   */
  resumed: boolean;
  /** The visitor collapsed the bar into the mini-player (kept across page loads). */
  minimised: boolean;
  /** The concert whose video stands ready (cued, not started) in its page's player area, once shown. */
  standbyId: string | null;
}

interface PlayerActions {
  play: (track: Track) => void;
  /** Play a concert from a given second (setlist times). Starts the concert first if another one is playing. */
  playFrom: (track: Track, seconds: number) => void;
  /** Put a concert first in the queue without stopping the current one (plays now if nothing is playing). */
  playNext: (track: Track) => void;
  toggle: () => void;
  next: () => void;
  previous: () => void;
  /** Stop playback and close the player (bar and video disappear until the next play). */
  close: () => void;
  /** A concert page offers its player area; the player moves there if that concert is playing. */
  registerSlot: (youtubeId: string, element: HTMLElement | null) => void;
  /**
   * A concert page, once loaded, asks for its concert to stand ready in its player area: cued in
   * YouTube's own player, not started, not current (src/lib/player/standby.ts).
   */
  offer: (track: Track) => void;
  /** The bottom bar offers the place where the docked video sits. */
  registerDock: (element: HTMLElement | null) => void;
  setMinimised: (minimised: boolean) => void;
}

const PlayerContext = createContext<(PlayerState & PlayerActions) | null>(null);

export function usePlayer() {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error("usePlayer must be used inside <PlayerProvider>");
  return ctx;
}

// Minimal typing of the parts of the YouTube IFrame API used here.
interface YTPlayer {
  loadVideoById(id: string, startSeconds?: number): void;
  cueVideoById(id: string, startSeconds?: number): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  playVideo(): void;
  pauseVideo(): void;
  stopVideo(): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
}
interface YTNamespace {
  Player: new (
    element: HTMLElement,
    options: {
      width: string;
      height: string;
      videoId: string;
      playerVars: Record<string, string | number>;
      events: {
        onReady?: () => void;
        onStateChange?: (event: { data: number }) => void;
        onError?: (event: { data: number }) => void;
      };
    },
  ) => YTPlayer;
}
declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const YT_STATE = { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3 } as const;

let apiPromise: Promise<YTNamespace> | null = null;
function loadYouTubeApi(): Promise<YTNamespace> {
  apiPromise ??= new Promise((resolve, reject) => {
    if (window.YT?.Player) return resolve(window.YT);
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      resolve(window.YT!);
    };
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.async = true;
    script.onerror = () => {
      apiPromise = null;
      reject(new Error("Could not load the YouTube player"));
    };
    document.head.appendChild(script);
  });
  return apiPromise;
}

export function PlayerProvider({ children }: { children: React.ReactNode }) {
  const [current, setCurrent] = useState<Track | null>(null);
  const [queue, setQueue] = useState<Track[]>([]);
  const [suggestions, setSuggestions] = useState<RecommendedArtist[]>([]);
  const [history, setHistory] = useState<Track[]>([]);
  const [status, setStatus] = useState<PlayerStatus>("idle");
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [slot, setSlot] = useState<{ youtubeId: string; element: HTMLElement } | null>(null);
  const [dock, setDock] = useState<HTMLElement | null>(null);
  const [resumed, setResumed] = useState(false);
  const [minimised, setMinimised] = useState(false);
  const [standby, setStandby] = useState<Standby | null>(null);

  const frameRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YTPlayer | null>(null);
  const creatingRef = useRef(false);
  // Latest values for use inside YouTube's callbacks, which are created only once.
  const currentRef = useRef<Track | null>(null);
  const queueRef = useRef<Track[]>([]);
  const historyRef = useRef<Track[]>([]);
  const advanceRef = useRef<() => void>(() => {});
  /** Where the concert being started should begin (a setlist time), 0 for the start. */
  const startAtRef = useRef(0);
  /** False only for a concert brought back after a page load: it is cued, paused, never started by itself. */
  const autoplayRef = useRef(true);
  /** The second a brought-back concert waits at, until its first press of play; null otherwise. */
  const resumeAtRef = useRef<number | null>(null);
  /** The current concert has reported "playing" at least once (before that, its second is startAtRef). */
  const playedRef = useRef(false);
  const minimisedRef = useRef(false);
  minimisedRef.current = minimised;
  /** The concert cued in its page's player area, not yet started (src/lib/player/standby.ts). */
  const standbyRef = useRef<Track | null>(null);
  const clearStandby = useCallback(() => {
    standbyRef.current = null;
    setStandby(null);
  }, []);

  const start = useCallback((track: Track, at = 0, options: { paused?: boolean; queue?: Track[]; adopt?: boolean } = {}) => {
    const paused = Boolean(options.paused);
    // From here on the concert is current: whatever stood ready in a page is either this one
    // (adopted as it is, already in the player) or replaced by it.
    standbyRef.current = null;
    setStandby(null);
    startAtRef.current = at;
    autoplayRef.current = !paused;
    resumeAtRef.current = paused ? at : null;
    playedRef.current = false;
    setResumed(paused);
    currentRef.current = track;
    setCurrent(track);
    setTime(paused ? at : 0);
    setDuration(track.durationSeconds);
    setStatus(paused ? "paused" : "loading");

    // Fetch what plays next. Ignore the answer if the visitor has already moved on.
    setQueue(options.queue ?? []);
    queueRef.current = options.queue ?? [];
    if (!options.queue)
      fetch(`/api/queue/${track.youtubeId}`)
      .then((res) => (res.ok ? res.json() : { queue: [] }))
      .then((data: { queue: Track[] }) => {
        if (currentRef.current?.youtubeId !== track.youtubeId) return;
        queueRef.current = data.queue;
        setQueue(data.queue);
      })
      .catch(() => {});
    setSuggestions([]);
    fetch(`/api/recommendations/${track.youtubeId}`)
      .then((res) => (res.ok ? res.json() : { artists: [] }))
      .then((data: { artists: RecommendedArtist[] }) => {
        if (currentRef.current?.youtubeId !== track.youtubeId) return;
        setSuggestions(data.artists);
      })
      .catch(() => {});

    if (options.adopt) return; // the cued video is this one: the caller plays it where it is
    if (playerRef.current) {
      if (paused) playerRef.current.cueVideoById(track.youtubeId, at);
      else playerRef.current.loadVideoById(track.youtubeId, at);
      return;
    }
    createPlayer(track);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- createPlayer is stable (defined below, refs only)
  }, []);

  // Creates the site's one player, once. It loads currentRef's concert when ready, or only cues the
  // concert standing ready in a page (standbyRef) when nothing is current.
  const createPlayer = useCallback((track: Track) => {
    if (creatingRef.current) return; // being created; it will load currentRef when ready
    creatingRef.current = true;
    loadYouTubeApi()
      .then((YT) => {
        const host = hostRef.current;
        if (!host) return;
        const first = currentRef.current ?? standbyRef.current ?? track;
        const player = new YT.Player(host, {
          width: "100%",
          height: "100%",
          videoId: first.youtubeId,
          // A brought-back concert is only cued (autoplay 0): it waits, paused, for the visitor's press of play.
          playerVars: { autoplay: autoplayRef.current ? 1 : 0, playsinline: 1, rel: 0, origin: window.location.origin, start: Math.floor(startAtRef.current) },
          events: {
            onReady: () => {
              playerRef.current = player;
              if (!currentRef.current) {
                // Only standing ready in a concert page: cued, shown once ready, never started here.
                const ready = standbyRef.current;
                if (!ready) return;
                if (ready.youtubeId !== first.youtubeId) player.cueVideoById(ready.youtubeId, 0);
                setStandby({ youtubeId: ready.youtubeId, ready: true });
                return;
              }
              // The visitor may have picked another concert while the player was loading.
              const wanted = currentRef.current;
              if (wanted && wanted.youtubeId !== first.youtubeId) {
                if (autoplayRef.current) player.loadVideoById(wanted.youtubeId, startAtRef.current);
                else player.cueVideoById(wanted.youtubeId, startAtRef.current);
              } else if (autoplayRef.current) {
                // A setlist time clicked while the player was loading: start there.
                if (startAtRef.current) player.seekTo(startAtRef.current, true);
                player.playVideo();
              }
            },
            onStateChange: ({ data }) => {
              if (!currentRef.current) {
                // The cued video of a concert page started from YouTube's own play button: from now on
                // it is the current concert, with its bar, queue and resume, like any other.
                const ready = standbyRef.current;
                if (data !== YT_STATE.PLAYING || !ready) return; // closed by the visitor, or only cued
                startRef.current(ready, 0, { adopt: true });
              }
              if (data === YT_STATE.PLAYING) {
                // A brought-back concert is playing again: from now on it is like any other.
                resumeAtRef.current = null;
                autoplayRef.current = true;
                playedRef.current = true;
                setResumed(false);
                setStatus("playing");
              } else if (resumeAtRef.current !== null) {
                // Cued and waiting for play: it stays "paused" (toggle shows "loading" once pressed).
              } else if (data === YT_STATE.PAUSED) setStatus("paused");
              else if (data === YT_STATE.BUFFERING) setStatus("loading");
              else if (data === YT_STATE.ENDED) advanceRef.current();
            },
            // The video cannot be played here (removed, private, embedding switched off): move on.
            onError: () => {
              if (queueRef.current.length) advanceRef.current();
              else setStatus("error");
            },
          },
        });
      })
      .catch(() => {
        creatingRef.current = false;
        if (currentRef.current) setStatus("error");
        else clearStandby();
      });
  }, [clearStandby]);
  const startRef = useRef(start);
  startRef.current = start;

  const remember = useCallback((track: Track) => {
    historyRef.current = [...historyRef.current.slice(-49), track];
    setHistory(historyRef.current);
  }, []);

  const play = useCallback(
    (track: Track) => {
      const playing = currentRef.current;
      if (adoptsStandby(playing?.youtubeId ?? null, standbyRef.current?.youtubeId ?? null, track.youtubeId, Boolean(playerRef.current))) {
        start(track, 0, { adopt: true });
        playerRef.current!.playVideo();
        return;
      }
      if (playing?.youtubeId === track.youtubeId) {
        if (playerRef.current) playerRef.current.playVideo();
        else autoplayRef.current = true; // still being created (a brought-back concert): it plays when ready
        return;
      }
      if (playing) remember(playing);
      start(track);
    },
    [start, remember],
  );

  const playFrom = useCallback(
    (track: Track, seconds: number) => {
      const playing = currentRef.current;
      if (adoptsStandby(playing?.youtubeId ?? null, standbyRef.current?.youtubeId ?? null, track.youtubeId, Boolean(playerRef.current))) {
        start(track, seconds, { adopt: true });
        playerRef.current!.seekTo(seconds, true);
        playerRef.current!.playVideo();
        return;
      }
      if (playing?.youtubeId === track.youtubeId) {
        const player = playerRef.current;
        if (player) {
          player.seekTo(seconds, true);
          player.playVideo();
        } else {
          startAtRef.current = seconds; // still being created: it starts there
          autoplayRef.current = true;
        }
        return;
      }
      if (playing) remember(playing);
      start(track, seconds);
    },
    [start, remember],
  );

  const playNext = useCallback(
    (track: Track) => {
      if (!currentRef.current) {
        start(track);
        return;
      }
      if (currentRef.current.youtubeId === track.youtubeId) return;
      queueRef.current = [track, ...queueRef.current.filter((t) => t.youtubeId !== track.youtubeId)];
      setQueue(queueRef.current);
    },
    [start],
  );

  const next = useCallback(() => {
    if (!currentRef.current) return; // closed: nothing advances
    const [upNext] = queueRef.current;
    if (!upNext) {
      setStatus("paused");
      return;
    }
    const playing = currentRef.current;
    if (playing) remember(playing);
    start(upNext);
  }, [start, remember]);

  const previous = useCallback(() => {
    const last = historyRef.current[historyRef.current.length - 1];
    if (!last) return;
    historyRef.current = historyRef.current.slice(0, -1);
    setHistory(historyRef.current);
    start(last);
  }, [start]);

  const close = useCallback(() => {
    // Stop, never just hide: YouTube does not allow a video to keep playing out of sight.
    playerRef.current?.stopVideo();
    currentRef.current = null;
    queueRef.current = [];
    historyRef.current = [];
    setCurrent(null);
    setQueue([]);
    setSuggestions([]);
    setHistory([]);
    setStatus("idle");
    setTime(0);
    setDuration(0);
    resumeAtRef.current = null;
    setResumed(false);
    // Closed on purpose: nothing comes back on the next page load.
    clearResume(browserStore());
  }, []);

  const toggle = useCallback(() => {
    const player = playerRef.current;
    const waiting = resumeAtRef.current;
    if (!player) {
      // A brought-back concert whose player is still being created: it plays as soon as it is ready.
      if (waiting !== null && currentRef.current) {
        autoplayRef.current = true;
        setStatus("loading");
      }
      return;
    }
    if (waiting !== null) {
      // First press after a page load: continue from the second the visitor had reached.
      setStatus("loading");
      player.seekTo(waiting, true);
      player.playVideo();
      return;
    }
    if (player.getPlayerState() === YT_STATE.PLAYING) player.pauseVideo();
    else player.playVideo();
  }, []);

  useEffect(() => {
    advanceRef.current = next;
  }, [next]);

  // Clock for the bottom bar.
  useEffect(() => {
    if (!current) return;
    const timer = window.setInterval(() => {
      const player = playerRef.current;
      // A brought-back concert keeps showing its second until it plays (a cued video reports 0).
      if (!player || resumeAtRef.current !== null) return;
      setTime(player.getCurrentTime() || 0);
      const d = player.getDuration();
      if (d) setDuration(d);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [current]);

  // Remember what is playing, so a full page load (reload, closed tab, the first click after a site
  // update) can bring it back paused at the same second (src/lib/player/resume.ts). Saved when the
  // concert, its state or the mini-player change, every 10 seconds while it plays, and on leaving the page.
  const save = useCallback(() => {
    const track = currentRef.current;
    if (!track) return;
    const player = playerRef.current;
    const at = resumeAtRef.current ?? (player && playedRef.current ? player.getCurrentTime() || 0 : startAtRef.current);
    writeResume(
      browserStore(),
      serializeResume({ track, at, queue: queueRef.current, history: historyRef.current, mini: minimisedRef.current, now: Date.now() }),
    );
  }, []);

  useEffect(() => {
    if (!current) return;
    save();
    const onHide = () => {
      if (document.visibilityState === "hidden") save();
    };
    window.addEventListener("pagehide", save);
    document.addEventListener("visibilitychange", onHide);
    const timer = status === "playing" ? window.setInterval(save, RESUME_SAVE_EVERY_MS) : 0;
    return () => {
      window.removeEventListener("pagehide", save);
      document.removeEventListener("visibilitychange", onHide);
      window.clearInterval(timer);
    };
  }, [current, status, queue, minimised, save]);

  // On a page load: bring back what was playing, paused. Only a concert that is still on the site
  // (the queue answers 404 for one that is gone, and the record is then deleted), and never over a
  // concert the page has already started (a setlist link, ?t=).
  useEffect(() => {
    const store = browserStore();
    const record = readResume(store, Date.now());
    if (!record) return;
    let cancelled = false;
    fetch(`/api/queue/${record.track.youtubeId}`)
      .then(async (res) => {
        if (res.status === 404) {
          clearResume(store);
          return;
        }
        if (!res.ok || cancelled || currentRef.current) return;
        const data = (await res.json()) as { queue: Track[] };
        if (cancelled || currentRef.current) return;
        historyRef.current = record.history;
        setHistory(record.history);
        setMinimised(record.mini);
        start(record.track, record.at, { paused: true, queue: record.queue.length ? record.queue : data.queue });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [start]);

  const registerSlot = useCallback(
    (youtubeId: string, element: HTMLElement | null) => {
      setSlot((prev) => {
        if (element) return { youtubeId, element };
        return prev?.youtubeId === youtubeId ? null : prev;
      });
      // Leaving the page of a concert that only stood ready: nothing plays, it simply goes.
      if (!element && !currentRef.current && standbyRef.current?.youtubeId === youtubeId) clearStandby();
    },
    [clearStandby],
  );

  const offer = useCallback(
    (track: Track) => {
      if (!shouldOffer(currentRef.current?.youtubeId ?? null, standbyRef.current?.youtubeId ?? null, track.youtubeId)) return;
      // A concert is being brought back after this page load (below): it takes the player, not this one.
      if (!currentRef.current && readResume(browserStore(), Date.now())) return;
      standbyRef.current = track;
      // Cued only: whatever creates or reuses the player must not start it (YouTube rule 5).
      autoplayRef.current = false;
      startAtRef.current = 0;
      resumeAtRef.current = null;
      const player = playerRef.current;
      if (player) {
        player.cueVideoById(track.youtubeId, 0);
        setStandby({ youtubeId: track.youtubeId, ready: true });
        return;
      }
      setStandby({ youtubeId: track.youtubeId, ready: false });
      createPlayer(track);
    },
    [createPlayer],
  );
  const registerDock = useCallback((element: HTMLElement | null) => setDock(element), []);

  const cued = standbyShown(current?.youtubeId ?? null, standby, slot?.youtubeId ?? null);
  const inPage = Boolean(current && slot && slot.youtubeId === current.youtubeId) || cued;
  const target = inPage ? slot!.element : current ? dock : null;

  // Keep the player exactly over its target: the concert page's player area, or the bottom bar.
  // The iframe itself is never moved in the page (that would restart the video), and it is never
  // hidden while a concert is current: leaving the concert page, the slot goes before the bar's video
  // box arrives, and for that one render the player stays where it was (src/lib/player/placement.ts).
  // A layout effect, so the hand-over from page to bar is done before the browser paints.
  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const action = framePlacement(Boolean(current), Boolean(target), cued);
    if (action === "hide") {
      frame.style.display = "none";
      return;
    }
    if (action === "keep" || !target) return;
    let raf = 0;
    const place = () => {
      const rect = target.getBoundingClientRect();
      frame.style.display = "block";
      frame.style.width = `${rect.width}px`;
      frame.style.height = `${rect.height}px`;
      // In the page the player scrolls under the bottom bar like any other content;
      // docked, it sits in the bar.
      frame.style.zIndex = inPage ? "1" : "41";
      if (inPage) {
        // Scrolls with the page.
        frame.style.position = "absolute";
        frame.style.bottom = "auto";
        frame.style.top = `${rect.top + window.scrollY}px`;
        frame.style.left = `${rect.left + window.scrollX}px`;
      } else {
        // Stays with the fixed bottom bar, pinned the same way the bar is (see lib/player/anchor).
        const dockEl = target.closest<HTMLElement>('[data-od="dock"]');
        const a = fixedAnchor(rect, dockEl?.getBoundingClientRect() ?? null, Boolean(dockEl?.hasAttribute("data-mini")));
        frame.style.position = "fixed";
        frame.style.top = a.top;
        frame.style.bottom = a.bottom;
        frame.style.left = a.left;
      }
    };
    const schedule = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(place);
    };
    place();
    const observer = new ResizeObserver(schedule);
    observer.observe(target);
    observer.observe(document.body);
    // The bottom bar grows and shrinks as its text wraps, which moves the video box inside it.
    const bar = target.closest('[data-od="dock"]');
    if (bar) observer.observe(bar);
    window.addEventListener("resize", schedule);
    // Safety net for layout changes no observer reports (fonts loading, late images).
    const timer = window.setInterval(place, 1000);
    return () => {
      cancelAnimationFrame(raf);
      window.clearInterval(timer);
      observer.disconnect();
      window.removeEventListener("resize", schedule);
    };
    // queue and status are listed because the bar's text changes with them.
  }, [current, target, inPage, cued, queue, status]);

  const value = useMemo(
    () => ({
      current,
      queue,
      suggestions,
      hasPrevious: history.length > 0,
      status,
      time,
      duration,
      inPage,
      resumed,
      minimised,
      standbyId: cued ? standby!.youtubeId : null,
      setMinimised,
      play,
      playFrom,
      playNext,
      toggle,
      next,
      previous,
      close,
      registerSlot,
      offer,
      registerDock,
    }),
    [current, queue, suggestions, history.length, status, time, duration, inPage, resumed, minimised, cued, standby, play, playFrom, playNext, toggle, next, previous, close, registerSlot, offer, registerDock],
  );

  return (
    <PlayerContext.Provider value={value}>
      {children}
      {/* The player. Positioned by the effect above; nothing is ever placed on top of it. */}
      <div
        ref={frameRef}
        data-od="player-frame"
        style={{ display: "none", minWidth: DOCK_PLAYER.height, minHeight: DOCK_PLAYER.height }}
      >
        <div ref={hostRef} />
      </div>
    </PlayerContext.Provider>
  );
}
