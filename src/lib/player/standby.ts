// The concert page's video, ready before anyone presses play.
//
// A concert page first paints its thumbnail (fast). Once the page has loaded and the browser is idle,
// the site's one player is created for that page's concert and only cued: YouTube's own player, with
// its own controls, in the page's player area, waiting for a press of play. It never starts by itself
// (YouTube rule 5). Search engines then find a real video player as the page's main content
// (Search Console, 3 Dec 2026: "Video isn't on a watch page").
//
// The cued concert is not "current": no bar, nothing remembered for the next page load, no queue. It
// becomes current the moment it plays (a press inside YouTube's player, a play button or a setlist time).

export interface Standby {
  youtubeId: string;
  /** The player has the video cued and can be shown. */
  ready: boolean;
}

/** Whether a concert page may cue its concert: never while another concert is current, never twice. */
export function shouldOffer(currentId: string | null, standbyId: string | null, pageId: string): boolean {
  if (currentId) return false;
  return standbyId !== pageId;
}

/** Whether the cued concert is shown over the concert page's player area right now. */
export function standbyShown(currentId: string | null, standby: Standby | null, slotId: string | null): boolean {
  return !currentId && Boolean(standby?.ready) && standby!.youtubeId === slotId;
}

/**
 * Whether a play request for this concert takes over the cued player as it is, without loading the
 * video again: the cued concert is this one, nothing else is current and the player exists.
 */
export function adoptsStandby(currentId: string | null, standbyId: string | null, wantedId: string, playerReady: boolean): boolean {
  return !currentId && playerReady && standbyId === wantedId;
}
