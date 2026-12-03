"use client";

import { useCallback, useEffect, useRef } from "react";
import { PlayIcon } from "@/components/ui/Icons";
import { formatDuration } from "@/lib/format";
import type { Track } from "@/lib/player-types";
import { PlayButton } from "./PlayButton";
import { usePlayer } from "./PlayerProvider";

/** How long the page may wait for the browser to be idle before the player is cued anyway. */
const IDLE_TIMEOUT_MS = 3000;

/**
 * The player area on a concert page. First paint: the thumbnail, an acid play square
 * bottom-left and the length bottom-right; the whole image is the button.
 * Once the page has loaded and the browser is idle, YouTube's own player takes the area,
 * cued and waiting for play (src/lib/player/standby.ts), so search engines find a real video as
 * the page's main content. Then, and while this concert plays: an empty 16:9 area that the site's
 * player sits in. Nothing is ever drawn over the player itself. Sizes are in src/styles/deck.css (.od-slot).
 * The same element in every state, so the player's place is never lost while it changes.
 */
export function PlayerSlot({ track, srcSet, alt }: { track: Track; srcSet?: string; alt: string }) {
  const { current, standbyId, registerSlot, offer } = usePlayer();
  const isCurrent = current?.youtubeId === track.youtubeId;
  const ready = standbyId === track.youtubeId;
  const ref = useCallback(
    (element: HTMLDivElement | null) => registerSlot(track.youtubeId, element),
    [registerSlot, track.youtubeId],
  );
  const trackRef = useRef(track);
  trackRef.current = track;

  // After the page's load event, when the browser is idle: the thumbnail stays for the first paint.
  useEffect(() => {
    let idle = 0;
    let timer = 0;
    const cue = () => offer(trackRef.current);
    const go = () => {
      if (typeof window.requestIdleCallback === "function") idle = window.requestIdleCallback(cue, { timeout: IDLE_TIMEOUT_MS });
      else timer = window.setTimeout(cue, 200);
    };
    if (document.readyState === "complete") go();
    else window.addEventListener("load", go, { once: true });
    return () => {
      window.removeEventListener("load", go);
      if (idle) window.cancelIdleCallback(idle);
      window.clearTimeout(timer);
    };
  }, [offer, track.youtubeId]);

  const showPlayer = isCurrent || ready;
  return (
    <div ref={ref} className="od-slot" data-od="player-slot" data-state={isCurrent ? "playing" : ready ? "ready" : "poster"}>
      {!showPlayer && (
        <PlayButton track={track} className="od-poster" visibleText={`Play concert — ${formatDuration(track.durationSeconds)}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={track.thumbnail} srcSet={srcSet} sizes="(min-width: 1001px) 72vw, 100vw" alt={alt} fetchPriority="high" />
          <span className="od-poster-play">
            <PlayIcon size={28} />
          </span>
          <span className="od-poster-label meta">Play concert — {formatDuration(track.durationSeconds)}</span>
        </PlayButton>
      )}
    </div>
  );
}
