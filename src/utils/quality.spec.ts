import { describe, expect, it } from "vitest";
import { getQualityLabel, getQualityLevel, isLosslessQuality } from "./quality";

describe("音质等级判定", () => {
  it("按真实解码音质判定 Hi-Res / Lossless / HQ / SQ / LQ", () => {
    expect(
      getQualityLevel({
        codec: "flac",
        sampleRate: 96000,
        bitsPerSample: 24,
        bitRate: 0,
        channels: 2,
      }),
    ).toBe("hi-res");
    expect(
      getQualityLevel({
        codec: "flac",
        sampleRate: 44100,
        bitsPerSample: 16,
        bitRate: 0,
        channels: 2,
      }),
    ).toBe("lossless");
    expect(
      getQualityLevel({
        codec: "mp3",
        sampleRate: 44100,
        bitsPerSample: 0,
        bitRate: 320000,
        channels: 2,
      }),
    ).toBe("hq");
    expect(
      getQualityLevel({
        codec: "mp3",
        sampleRate: 44100,
        bitsPerSample: 0,
        bitRate: 192000,
        channels: 2,
      }),
    ).toBe("sq");
    expect(
      getQualityLevel({
        codec: "mp3",
        sampleRate: 44100,
        bitsPerSample: 0,
        bitRate: 128000,
        channels: 2,
      }),
    ).toBe("lq");
  });

  it.each([undefined, 0, -1, NaN, Infinity])("有损码率 %s 不足以判级", (bitRate) => {
    const quality =
      bitRate === undefined
        ? undefined
        : { codec: "mp3", bitRate, sampleRate: 44100, bitsPerSample: 0, channels: 2 };
    expect(getQualityLevel(quality)).toBeUndefined();
    expect(getQualityLabel(quality)).toBe("—");
    expect(isLosslessQuality(quality)).toBe(false);
  });

  it("短码文案与无损标识一致", () => {
    expect(
      getQualityLabel({
        codec: "flac",
        sampleRate: 48000,
        bitsPerSample: 24,
        bitRate: 0,
        channels: 2,
      }),
    ).toBe("Lossless");
    expect(
      isLosslessQuality({
        codec: "flac",
        sampleRate: 96000,
        bitsPerSample: 24,
        bitRate: 0,
        channels: 2,
      }),
    ).toBe(true);
    expect(
      isLosslessQuality({
        codec: "mp3",
        sampleRate: 44100,
        bitsPerSample: 0,
        bitRate: 320000,
        channels: 2,
      }),
    ).toBe(false);
  });
});
