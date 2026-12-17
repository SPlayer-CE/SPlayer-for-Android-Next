import { describe, expect, it } from "vitest";
import {
  decodeInboxInvites,
  decodeRecommendations,
  decodeRoomSongs,
  parseRoomInfo,
  parseRoomPlaylist,
  parseRoomStatus,
  requireRoomResult,
} from "./codec";

const roomInfo = {
  roomId: "room-1",
  creatorId: 100,
  openHeartRcmd: false,
  effectiveDurationMs: 120000,
  roomUsers: [
    { userId: 100, nickname: "me", avatarUrl: "https://img/1.jpg" },
    { userId: "200", nickname: "peer" },
  ],
};

describe("parseRoomStatus", () => {
  it("解析在房状态与成员", () => {
    const result = parseRoomStatus({ data: { inRoom: true, roomInfo } });
    expect(result.inRoom).toBe(true);
    expect(result.info?.creatorId).toBe("100");
    expect(result.info?.roomUsers.map((u) => u.userId)).toEqual(["100", "200"]);
  });

  it("不在房间时返回空信息", () => {
    expect(parseRoomStatus({ data: { inRoom: false } })).toEqual({ inRoom: false, info: null });
  });

  it("字段异常时报格式错误", () => {
    expect(() => parseRoomStatus({ data: { inRoom: "yes" } })).toThrow("invalid-room-response");
    expect(() => parseRoomInfo({ roomId: "bad id", creatorId: 1, roomUsers: [] })).toThrow(
      "invalid-room-response",
    );
  });
});

describe("parseRoomPlaylist", () => {
  it("空列表规范化为空队列", () => {
    const result = parseRoomPlaylist({ data: {} });
    expect(result.playlist.displayList.result).toEqual([]);
    expect(result.playlist.playMode).toBe("ORDER_LOOP");
    expect(result.playCommand).toBeNull();
  });

  it("解析队列、推荐、版本与播放指令", () => {
    const result = parseRoomPlaylist({
      data: {
        playlist: {
          displayList: { result: [1, "2"], rcmdSongIds: [3] },
          randomList: { result: [2, 1] },
          version: [{ userId: 100, version: 4, outerId: null }],
          playMode: "RANDOM",
          listMode: "heart",
        },
        playCommand: {
          targetSongId: 2,
          commandType: "PLAY",
          playStatus: "PLAY",
          progress: 1500,
          clientSeq: 7,
          serverSeq: 9,
        },
      },
    });
    expect(result.playlist.displayList.result).toEqual(["1", "2"]);
    expect(result.playlist.randomList).toEqual(["2", "1"]);
    expect(result.playlist.listMode).toBe("heart");
    expect(result.rawListMode).toBe("heart");
    expect(result.playCommand).toEqual({
      targetSongId: "2",
      commandType: "PLAY",
      playStatus: "PLAY",
      progress: 1500,
      clientSeq: 7,
      serverSeq: 9,
    });
  });

  it("未知播放模式与非法指令被拒绝", () => {
    expect(() =>
      parseRoomPlaylist({
        data: { playlist: { displayList: { result: [] }, version: [], playMode: "SHUFFLE" } },
      }),
    ).toThrow("invalid-room-response");
    expect(() =>
      parseRoomPlaylist({
        data: {
          playlist: { displayList: { result: [] }, version: [], playMode: "ORDER_LOOP" },
          playCommand: { targetSongId: 1, commandType: "JUMP", playStatus: "PLAY" },
        },
      }),
    ).toThrow("invalid-room-response");
  });
});

describe("歌曲与推荐解码", () => {
  it("只保留房间展示所需字段", () => {
    const songs = decodeRoomSongs({
      songs: [
        {
          id: 10,
          name: "A",
          dt: 1000,
          ar: [{ name: "x" }, { name: "y" }],
          al: { picUrl: "https://c/1.jpg" },
        },
        { id: "bad", name: "B", dt: 1, ar: [] },
      ],
    });
    expect(songs).toEqual([
      { id: "10", name: "A", artists: "x / y", durationMs: 1000, cover: "https://c/1.jpg" },
    ]);
  });

  it("每日推荐按 id 去重", () => {
    const songs = decodeRecommendations({
      data: {
        dailySongs: [
          { id: 1, name: "A", dt: 10, ar: [{ name: "x" }] },
          { id: 1, name: "A2", dt: 10, ar: [{ name: "x" }] },
        ],
      },
    });
    expect(songs).toHaveLength(1);
    expect(songs[0].name).toBe("A2");
  });
});

describe("requireRoomResult", () => {
  it("只接受明确的 result", () => {
    expect(() => requireRoomResult({ data: { result: true } })).not.toThrow();
    expect(() => requireRoomResult({ data: {} })).toThrow("room-operation-failed");
    expect(() => requireRoomResult({ code: 200 })).toThrow("room-operation-failed");
  });
});

describe("decodeInboxInvites", () => {
  const inviteMsg = (roomId: string, inviterId: string): string =>
    JSON.stringify({
      type: 23,
      generalMsg: {
        title: "一起听",
        nativeUrl: `orpheus://open?url1=${encodeURIComponent(
          `orpheus://nm/play/listentogether?roomId=${roomId}&inviterId=${inviterId}`,
        )}`,
      },
    });

  it("识别好友发来的邀请卡片", () => {
    const result = decodeInboxInvites(
      {
        msgs: [
          {
            fromUser: { userId: 200, nickname: "peer", avatarUrl: "https://a/2.jpg" },
            toUser: { userId: 100, nickname: "me" },
            lastMsg: inviteMsg("room-9", "200"),
            lastMsgTime: 1000,
            newMsgCount: 1,
          },
        ],
      },
      "100",
      0,
    );
    expect(result).toEqual([
      {
        peerId: "200",
        peerName: "peer",
        peerAvatar: "https://a/2.jpg",
        invitation: { roomId: "room-9", inviterId: "200" },
        time: 1000,
      },
    ]);
  });

  it("忽略自己发出的邀请、过期消息与普通文本", () => {
    const result = decodeInboxInvites(
      {
        msgs: [
          {
            fromUser: { userId: 100, nickname: "me" },
            toUser: { userId: 200, nickname: "peer" },
            lastMsg: inviteMsg("room-9", "100"),
            lastMsgTime: 1000,
          },
          {
            fromUser: { userId: 200, nickname: "peer" },
            toUser: { userId: 100, nickname: "me" },
            lastMsg: inviteMsg("room-9", "200"),
            lastMsgTime: 1,
          },
          {
            fromUser: { userId: 300, nickname: "other" },
            toUser: { userId: 100, nickname: "me" },
            lastMsg: JSON.stringify({ type: 6, msg: "hi" }),
            lastMsgTime: 1000,
          },
        ],
      },
      "100",
      500,
    );
    expect(result).toEqual([]);
  });

  it("邀请人与发送者不一致时不接受", () => {
    const result = decodeInboxInvites(
      {
        msgs: [
          {
            fromUser: { userId: 200, nickname: "peer" },
            toUser: { userId: 100, nickname: "me" },
            lastMsg: inviteMsg("room-9", "999"),
            lastMsgTime: 1000,
          },
        ],
      },
      "100",
      0,
    );
    expect(result).toEqual([]);
  });
});
