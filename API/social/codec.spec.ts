import { describe, expect, it } from "vitest";
import { decodeContent, decodeConversations, decodeMessages } from "./codec";

const inviteMessage = (roomId: string, inviterId: string): string =>
  JSON.stringify({
    type: 23,
    generalMsg: {
      title: "一起听",
      nativeUrl: `orpheus://open?url1=${encodeURIComponent(
        `orpheus://nm/play/listentogether?roomId=${roomId}&inviterId=${inviterId}`,
      )}`,
    },
  });

describe("decodeContent", () => {
  it("纯文本消息", () => {
    expect(decodeContent(JSON.stringify({ type: 6, msg: "你好" }))).toEqual({
      kind: "text",
      text: "你好",
    });
  });

  it("非 JSON 原文按文本处理", () => {
    expect(decodeContent("plain")).toEqual({ kind: "text", text: "plain" });
  });

  it("邀请卡片只提取房间标识", () => {
    expect(decodeContent(inviteMessage("room-9", "200"))).toEqual({
      kind: "invite",
      text: "一起听",
      invite: { roomId: "room-9", inviterId: "200" },
    });
  });

  it("未知类型标记为不支持", () => {
    expect(decodeContent(JSON.stringify({ type: 99, msg: "x" }))).toEqual({
      kind: "unsupported",
      text: "x",
    });
  });

  it("歌曲卡片保留可读字段与安全链接", () => {
    const content = decodeContent(
      JSON.stringify({
        type: 1,
        msg: "听听这首",
        song: {
          id: 10,
          name: "歌名",
          artists: [{ name: "歌手" }],
          album: { picUrl: "http://cover/1.jpg" },
        },
      }),
    );
    expect(content.kind).toBe("card");
    expect(content.text).toBe("听听这首");
    expect(content.card).toMatchObject({
      type: "song",
      id: "10",
      title: "歌名",
      cover: "https://cover/1.jpg",
      url: "https://music.163.com/#/song?id=10",
    });
  });

  it("拒绝带凭证或内网地址的卡片链接", () => {
    const content = decodeContent(
      JSON.stringify({
        type: 1,
        song: { id: 10, name: "歌名", webUrl: "http://127.0.0.1:8080/x" },
      }),
    );
    expect(content.card?.url).toBe("https://music.163.com/#/song?id=10");
  });

  it("超长消息不解析", () => {
    expect(decodeContent("x".repeat(16001))).toEqual({
      kind: "unsupported",
      text: "message-too-large",
    });
  });
});

describe("decodeConversations", () => {
  const row = (from: string, to: string, lastMsg: string) => ({
    fromUser: { userId: from, nickname: `n${from}`, avatarUrl: `https://a/${from}.jpg` },
    toUser: { userId: to, nickname: `n${to}`, avatarUrl: `https://a/${to}.jpg` },
    lastMsg,
    lastMsgTime: 1000,
    newMsgCount: 2,
  });

  it("区分对方发来与自己发出的最新消息", () => {
    const page = decodeConversations(
      {
        msgs: [
          row("200", "100", inviteMessage("room-9", "200")),
          row("100", "300", JSON.stringify({ type: 6, msg: "我发的" })),
        ],
        more: true,
      },
      "100",
      0,
    );
    expect(page.more).toBe(true);
    expect(page.items[0]).toMatchObject({
      peerId: "200",
      name: "n200",
      avatar: "https://a/200.jpg",
      preview: "一起听",
      unread: 2,
      incoming: true,
    });
    expect(page.items[0].content?.kind).toBe("invite");
    expect(page.items[1]).toMatchObject({ peerId: "300", incoming: false });
  });

  it("丢弃字段缺失的会话", () => {
    const page = decodeConversations({ msgs: [{ fromUser: { userId: "1" } }] }, "100", 0);
    expect(page.items).toEqual([]);
  });
});

describe("decodeMessages", () => {
  it("按时间排序并保留发送者", () => {
    const page = decodeMessages(
      {
        msgs: [
          {
            id: 2,
            fromUser: { userId: "200", nickname: "peer" },
            msg: JSON.stringify({ type: 6, msg: "第二条" }),
            time: 2000,
          },
          {
            id: "1",
            fromUser: { userId: "100", nickname: "me" },
            msg: JSON.stringify({ type: 6, msg: "第一条" }),
            time: 1000,
          },
        ],
        more: false,
      },
      "200",
    );
    expect(page.items.map((item) => item.id)).toEqual(["1", "2"]);
    expect(page.items[0]).toMatchObject({ senderId: "100", senderName: "me", delivery: "sent" });
    expect(page.cursor).toBe(1000);
  });
});
