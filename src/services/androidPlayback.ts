import type { PlayerState } from "@shared/types/player";

export const androidPlayerState = (state: Record<string, unknown>): PlayerState => {
  // 缓冲时 isPlaying 始终为 false，只有 playWhenReady 能区分暂停预载与续播。
  if (state.buffering) return state.playWhenReady === false ? "paused" : "loading";
  if (state.playing) return "playing";
  return state.paused && state.ready ? "paused" : "idle";
};

export const androidReloadArgs = (
  status: { state: PlayerState; fmMode: boolean; playIndex: number },
  positionMs: number,
  forcePlay?: boolean,
): [index: number, positionMs: number, preloadOnly: boolean] => {
  const shouldPlay = forcePlay ?? (status.state === "playing" || status.state === "loading");
  return [status.fmMode ? 0 : status.playIndex, positionMs, !shouldPlay];
};
