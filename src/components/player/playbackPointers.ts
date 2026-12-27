import "./playbackPointers.css";

// WebView 可能在松手后保留 :hover。混合输入的平板需要按实际指针切换，直到鼠标再次移入或移动。
function updatePointer(event: PointerEvent) {
  const controls = event.currentTarget as HTMLElement;
  controls.toggleAttribute(
    "data-playback-touch",
    event.pointerType === "touch" || event.pointerType === "pen",
  );
}

export const playbackPointers = {
  pointerover: updatePointer,
  pointerdown: updatePointer,
  pointermove: updatePointer,
};
