import { afterEach, describe, expect, it } from "vitest";
import { TogetherRoomService } from "./service";
import type { NativeOperation, NativeTransport } from "./transport";

const ACCOUNT = "100";

const song = (id: number) => ({
  id,
  name: `song-${id}`,
  dt: 200000,
  ar: [{ name: "artist" }],
  al: { picUrl: `https://cover/${id}.jpg` },
});

interface FakeRoom {
  transport: NativeTransport;
  calls: { op: NativeOperation; data: Record<string, unknown> }[];
  inRoom: () => boolean;
  queue: () => string[];
}

/** 最小房间服务端：按调用顺序维护在房状态与队列。 */
const createFake = (initial?: {
  inRoom: boolean;
  queue: number[];
  playing?: boolean;
}): FakeRoom => {
  const calls: { op: NativeOperation; data: Record<string, unknown> }[] = [];
  let inRoom = initial?.inRoom ?? false;
  let queue = (initial?.queue ?? []).map(String);
  const transport: NativeTransport = {
    call: async (op, data) => {
      calls.push({ op, data });
      switch (op) {
        case "roomStatus":
          return {
            code: 200,
            data: inRoom
              ? {
                  inRoom: true,
                  roomInfo: {
                    roomId: "room-1",
                    creatorId: ACCOUNT,
                    roomUsers: [{ userId: ACCOUNT, nickname: "me" }],
                  },
                }
              : { inRoom: false },
          };
        case "roomCreate":
          inRoom = true;
          return {
            code: 200,
            data: {
              roomInfo: {
                roomId: "room-1",
                creatorId: ACCOUNT,
                roomUsers: [{ userId: ACCOUNT, nickname: "me" }],
              },
            },
          };
        case "roomPlaylist": {
          const ids = queue.map(Number);
          return {
            code: 200,
            data: {
              playlist: queue.length
                ? {
                    displayList: { result: ids },
                    version: [{ userId: ACCOUNT, version: 1 }],
                    playMode: "ORDER_LOOP",
                  }
                : null,
              playCommand: queue.length
                ? {
                    targetSongId: ids[0],
                    commandType: "PLAY",
                    playStatus: initial?.playing === false ? "PAUSE" : "PLAY",
                    progress: 0,
                    clientSeq: 0,
                    serverSeq: 1,
                  }
                : null,
            },
          };
        }
        case "roomSongs": {
          const ids = JSON.parse(String(data.ids)) as string[];
          return { code: 200, songs: ids.map((id) => song(Number(id))) };
        }
        case "roomAdd": {
          // 服务端按 commandType 增量处理：ADD 不覆盖现有队列
          const param = JSON.parse(String(data.playlistParam)) as {
            commandType: string;
            displayList: string[];
          };
          if (param.commandType === "ADD") queue = [...new Set([...queue, ...param.displayList])];
          else if (param.commandType === "DELETE")
            queue = queue.filter((id) => !param.displayList.includes(id));
          else queue = param.displayList;
          return { code: 200, data: { result: true } };
        }
        case "roomCommand":
          return { code: 200, data: { result: true } };
        case "roomHeartbeat":
          return { code: 200, data: { result: true } };
        case "roomInvite":
          return { code: 200, data: { result: true } };
        case "roomLeave":
          inRoom = false;
          queue = [];
          return { code: 200, data: { success: true } };
        case "recommendations":
          return { code: 200, data: { dailySongs: [song(200), song(201)] } };
        default:
          throw new Error(`unexpected operation: ${op}`);
      }
    },
  };
  return { transport, calls, inRoom: () => inRoom, queue: () => queue };
};

const idlePlayback = () => ({
  songId: "",
  playing: false,
  progressMs: 0,
  ready: false,
  finished: false,
});

const createService = (fake: FakeRoom, playback = idlePlayback()) => {
  const snapshots: unknown[] = [];
  const service = new TogetherRoomService({
    account: async () => ({ accountId: ACCOUNT, status: "online" }),
    transport: fake.transport,
    update: (snapshot) => snapshots.push(snapshot),
    playback: () => playback,
    autoRecommend: () => true,
    songSource: () => "recommended" as const,
  });
  return { service, snapshots };
};

/** 连接并接管房间；写操作之间有 500ms 节流，测试里显式等待。 */
const enterRoom = async (service: TogetherRoomService): Promise<void> => {
  await service.connect();
  await service.takeOver("room-1");
  await new Promise((resolve) => setTimeout(resolve, 520));
};

let active: TogetherRoomService | null = null;
afterEach(() => {
  active?.stop();
  active = null;
});

describe("TogetherRoomService", () => {
  it("建房：空队列时取推荐加歌并下发首条 GOTO 与心跳", async () => {
    const fake = createFake();
    const { service } = createService(fake);
    active = service;

    const snapshot = await service.create();

    expect(snapshot.roomId).toBe("room-1");
    expect(snapshot.playbackOwned).toBe(true);
    expect(snapshot.status).toBe("waiting");
    expect(snapshot.songId).toBe("200");
    expect(snapshot.playing).toBe(true);
    expect(snapshot.songs.map((s) => s.id)).toEqual(["200"]);

    const add = fake.calls.find((c) => c.op === "roomAdd");
    expect(JSON.parse(String(add?.data.playlistParam))).toMatchObject({
      commandType: "ADD",
      displayList: ["200"],
      anchorSongId: "",
      anchorPosition: -1,
    });
    const command = fake.calls.find((c) => c.op === "roomCommand");
    expect(JSON.parse(String(command?.data.commandInfo))).toMatchObject({
      commandType: "GOTO",
      playStatus: "PLAY",
      targetSongId: "200",
      formerSongId: "200",
      progress: 0,
      clientSeq: 1,
    });
    const heartbeat = fake.calls.find((c) => c.op === "roomHeartbeat");
    expect(heartbeat?.data).toMatchObject({
      roomId: "room-1",
      songId: "200",
      playStatus: "PLAY",
    });
  });

  it("建房并邀请：附带一次原生邀请", async () => {
    const fake = createFake();
    const { service } = createService(fake);
    active = service;

    await service.create("300");

    const invite = fake.calls.find((c) => c.op === "roomInvite");
    expect(invite?.data).toEqual({ roomId: "room-1", acceptorId: "300" });
  });

  it("暂停：上报本机实际进度，不重放", async () => {
    const fake = createFake({ inRoom: true, queue: [200] });
    const { service } = createService(fake, {
      songId: "200",
      playing: true,
      progressMs: 5000,
      ready: true,
      finished: false,
    });
    active = service;
    await enterRoom(service);

    const snapshot = await service.control({ action: "pause" });

    expect(snapshot.playing).toBe(false);
    expect(snapshot.playing).toBe(false);
    const command = fake.calls.filter((c) => c.op === "roomCommand").pop();
    expect(JSON.parse(String(command?.data.commandInfo))).toEqual({
      commandType: "PAUSE",
      playStatus: "PAUSE",
      progress: 5000,
      formerSongId: "200",
      targetSongId: "200",
      clientSeq: 1,
    });
  });

  it("未接管的房间只读，不允许控制", async () => {
    const fake = createFake({ inRoom: true, queue: [200] });
    const { service } = createService(fake);
    active = service;

    const snapshot = await service.connect();
    expect(snapshot.playbackOwned).toBe(false);
    expect(snapshot.error).toBe("room-not-owned");
    await expect(service.control({ action: "pause" })).rejects.toThrow("room-not-owned");
  });

  it("加歌：一次增量 ADD，不覆盖队列", async () => {
    const fake = createFake({ inRoom: true, queue: [200] });
    const { service } = createService(fake);
    active = service;
    await enterRoom(service);

    await service.addMany(["200", "201"]);

    expect(fake.queue()).toEqual(["200", "201"]);
    const add = fake.calls.filter((c) => c.op === "roomAdd").pop();
    expect(JSON.parse(String(add?.data.playlistParam))).toMatchObject({
      commandType: "ADD",
      displayList: ["201"],
      anchorSongId: "200",
      anchorPosition: 0,
    });
  });

  it("离开：退出房间并清空本地状态", async () => {
    const fake = createFake({ inRoom: true, queue: [200] });
    const { service } = createService(fake);
    active = service;
    await enterRoom(service);

    const snapshot = await service.leave();

    expect(fake.inRoom()).toBe(false);
    expect(snapshot.roomId).toBe("");
    expect(snapshot.playbackOwned).toBe(false);
    expect(snapshot.songs).toEqual([]);
  });
});
