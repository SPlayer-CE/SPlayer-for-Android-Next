import { describe, expect, it } from "vitest";
import { androidPlayerState, androidReloadArgs } from "./androidPlayback";

describe("Android 换源播放意图", () => {
  const queue = { fmMode: false, playIndex: 7 };

  it.each([true, false])("连续切换音质保留 playWhenReady=%s", (playWhenReady) => {
    const state = androidPlayerState({ buffering: true, paused: true, playWhenReady });
    expect(state).toBe(playWhenReady ? "loading" : "paused");
    expect(androidReloadArgs({ ...queue, state }, 1234)).toEqual([7, 1234, !playWhenReady]);
  });

  it("暂停换源只预载，强制恢复播放覆盖暂停态", () => {
    const status = { ...queue, state: androidPlayerState({ paused: true, ready: true }) };
    expect(androidReloadArgs(status, 500)).toEqual([7, 500, true]);
    expect(androidReloadArgs(status, 500, true)).toEqual([7, 500, false]);
  });

  it("FM 使用索引零并支持强制暂停", () => {
    const status = { ...queue, fmMode: true, state: androidPlayerState({ playing: true }) };
    expect(androidReloadArgs(status, 900)).toEqual([0, 900, false]);
    expect(androidReloadArgs(status, 900, false)).toEqual([0, 900, true]);
  });
});
