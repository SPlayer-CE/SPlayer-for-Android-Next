import { describe, expect, it } from "vitest";
import { neteaseLinkToNavigation, parseNeteaseLink } from "./neteaseLink";

describe("parseNeteaseLink", () => {
  it("解析网页版哈希链接", () => {
    expect(parseNeteaseLink("https://music.163.com/#/song?id=123")).toEqual({
      kind: "song",
      id: "123",
    });
    expect(parseNeteaseLink("https://music.163.com/#/album?id=456")).toEqual({
      kind: "album",
      id: "456",
    });
    expect(parseNeteaseLink("https://music.163.com/#/playlist?id=789")).toEqual({
      kind: "playlist",
      id: "789",
    });
    expect(parseNeteaseLink("https://music.163.com/#/djradio?id=321")).toEqual({
      kind: "radio",
      id: "321",
    });
    expect(parseNeteaseLink("https://music.163.com/#/artist?id=654")).toEqual({
      kind: "artist",
      id: "654",
    });
  });

  it("解析移动分享短链", () => {
    expect(parseNeteaseLink("https://y.music.163.com/m/song?id=123")).toEqual({
      kind: "song",
      id: "123",
    });
    expect(parseNeteaseLink("https://m.music.163.com/m/album?id=456")).toEqual({
      kind: "album",
      id: "456",
    });
  });

  it("解析用户主页", () => {
    expect(parseNeteaseLink("https://music.163.com/#/user/home?id=100")).toEqual({
      kind: "user",
      id: "100",
    });
  });

  it("拒绝非 NCM 域名与非 http 协议", () => {
    expect(parseNeteaseLink("https://example.com/#/song?id=1")).toBeUndefined();
    expect(parseNeteaseLink("orpheus://nm/play/listentogether?roomId=1")).toBeUndefined();
    expect(parseNeteaseLink("not a url")).toBeUndefined();
    expect(parseNeteaseLink(undefined)).toBeUndefined();
  });

  it("拒绝非法 ID", () => {
    expect(parseNeteaseLink("https://music.163.com/#/song?id=abc")).toBeUndefined();
    expect(parseNeteaseLink("https://music.163.com/#/song?id=")).toBeUndefined();
  });
});

describe("neteaseLinkToNavigation", () => {
  it("专辑/歌单/播客/歌手映射到应用内详情页", () => {
    expect(neteaseLinkToNavigation("https://music.163.com/#/album?id=456")).toEqual({
      type: "album",
      source: "netease",
      id: "456",
    });
    expect(neteaseLinkToNavigation("https://music.163.com/#/playlist?id=789")).toEqual({
      type: "playlist",
      source: "netease",
      id: "789",
    });
    expect(neteaseLinkToNavigation("https://music.163.com/#/djradio?id=321")).toEqual({
      type: "radio",
      source: "netease",
      id: "321",
    });
    expect(neteaseLinkToNavigation("https://music.163.com/#/artist?id=654")).toEqual({
      type: "artist",
      source: "netease",
      id: "654",
    });
  });

  it("歌曲与应用内没有对应页面的类型不产出跳转目标", () => {
    expect(neteaseLinkToNavigation("https://music.163.com/#/song?id=123")).toBeUndefined();
    expect(neteaseLinkToNavigation("https://music.163.com/#/mv?id=1")).toBeUndefined();
    expect(neteaseLinkToNavigation("https://music.163.com/#/user/home?id=1")).toBeUndefined();
    expect(neteaseLinkToNavigation("https://example.com")).toBeUndefined();
  });
});
