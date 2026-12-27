import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import { playbackPointers } from "./playbackPointers";

describe("playbackPointers", () => {
  it.each(["touch", "pen"])("%s 松开后抑制悬停，鼠标移动后恢复", async (pointerType) => {
    const row = mount({
      setup: () => ({ playbackPointers }),
      template: '<div v-on="playbackPointers"><button><span /></button></div>',
    });
    const icon = row.get("span");
    await icon.trigger("pointerdown", { pointerType });
    await icon.trigger("pointerup", { pointerType });
    await icon.trigger("click");
    expect(row.element.hasAttribute("data-playback-touch")).toBe(true);
    await icon.trigger("pointermove", { pointerType: "mouse" });
    expect(row.element.hasAttribute("data-playback-touch")).toBe(false);
    await icon.trigger("pointerover", { pointerType });
    expect(row.element.hasAttribute("data-playback-touch")).toBe(true);
    await icon.trigger("pointerover", { pointerType: "mouse" });
    expect(row.element.hasAttribute("data-playback-touch")).toBe(false);
    row.unmount();
  });
});
