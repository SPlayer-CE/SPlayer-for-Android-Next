import { afterEach, describe, expect, it } from "vitest";
import { SocialService } from "./service";
import type { NativeOperation, NativeTransport } from "../together/transport";

const ACCOUNT = "100";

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

interface Fake {
  transport: NativeTransport;
  calls: { op: NativeOperation; data: Record<string, unknown> }[];
  setLastMessage: (msg: string, time?: number) => void;
}

const createFake = (lastMsg = JSON.stringify({ type: 6, msg: "hi" }), lastMsgTime = 1000): Fake => {
  const calls: { op: NativeOperation; data: Record<string, unknown> }[] = [];
  let message = lastMsg;
  let time = lastMsgTime;
  const transport: NativeTransport = {
    call: async (op, data) => {
      calls.push({ op, data });
      switch (op) {
        case "account":
          return { code: 200, account: { id: Number(ACCOUNT) } };
        case "conversations":
          return {
            code: 200,
            msgs: [
              {
                fromUser: { userId: "200", nickname: "peer", avatarUrl: "https://a/200.jpg" },
                toUser: { userId: ACCOUNT, nickname: "me" },
                lastMsg: message,
                lastMsgTime: time,
                newMsgCount: 1,
              },
            ],
            more: false,
          };
        case "history":
          return {
            code: 200,
            msgs: [
              {
                id: 1,
                fromUser: { userId: "200", nickname: "peer" },
                msg: message,
                time,
              },
            ],
            more: false,
          };
        case "send":
          return { code: 200, data: {} };
        default:
          throw new Error(`unexpected operation: ${op}`);
      }
    },
  };
  return {
    transport,
    calls,
    setLastMessage: (msg, at = Date.now()) => {
      message = msg;
      time = at;
    },
  };
};

const createService = (fake: Fake) => {
  const notifications: { title: string; body: string }[] = [];
  const service = new SocialService({
    transport: fake.transport,
    token: () => "token",
    account: async () => ({ accountId: ACCOUNT, status: "online" }),
    update: () => {},
    notify: (title, body) => notifications.push({ title, body }),
  });
  return { service, notifications };
};

let active: SocialService | null = null;
afterEach(() => {
  active?.stopAll();
  active = null;
});

describe("SocialService", () => {
  it("启动后拉取会话并标记在线", async () => {
    const fake = createFake();
    const { service } = createService(fake);
    active = service;

    const snapshot = await service.start();

    expect(snapshot.accountId).toBe(ACCOUNT);
    expect(snapshot.status).toBe("online");
    expect(snapshot.conversations).toHaveLength(1);
    expect(snapshot.conversations[0]).toMatchObject({ peerId: "200", incoming: true, unread: 1 });
  });

  it("发送：先乐观上屏，成功后标记已发送", async () => {
    const fake = createFake();
    const { service } = createService(fake);
    active = service;
    await service.start();

    const message = await service.send({
      peerId: "200",
      text: "你好",
      clientId: "11111111-1111-4111-8111-111111111111",
    });

    expect(message.delivery).toBe("sent");
    expect(message.senderId).toBe(ACCOUNT);
    expect(fake.calls.some((call) => call.op === "send")).toBe(true);
  });

  it("发送：同一 clientId 复用同一请求，间隔过短被限流", async () => {
    const fake = createFake();
    const { service } = createService(fake);
    active = service;
    await service.start();
    const input = {
      peerId: "200",
      text: "你好",
      clientId: "22222222-2222-4222-8222-222222222222",
    };

    const first = service.send(input);
    const second = service.send(input);
    await expect(first).resolves.toMatchObject({ delivery: "sent" });
    await expect(second).resolves.toMatchObject({ delivery: "sent" });
    expect(fake.calls.filter((call) => call.op === "send")).toHaveLength(1);
    await expect(
      service.send({
        peerId: "200",
        text: "再来",
        clientId: "33333333-3333-4333-8333-333333333333",
      }),
    ).rejects.toThrow("rate-limited");
  });

  it("待接受邀请：只认对方发来的未过期邀请", async () => {
    const fake = createFake(inviteMessage("room-9", "200"), Date.now());
    const { service } = createService(fake);
    active = service;
    await service.start();

    expect(service.inbox()).toEqual([
      {
        peerId: "200",
        peerName: "peer",
        peerAvatar: "https://a/200.jpg",
        invitation: { roomId: "room-9", inviterId: "200" },
        time: expect.any(Number),
      },
    ]);
  });

  it("新邀请：后台发通知，前台不重复提醒", async () => {
    const fake = createFake();
    const { service, notifications } = createService(fake);
    active = service;
    await service.start();
    expect(notifications).toHaveLength(0);

    // 刷新有 1 秒节流，测试里显式等待
    fake.setLastMessage(inviteMessage("room-9", "200"));
    await new Promise((resolve) => setTimeout(resolve, 1050));
    await service.refresh();
    expect(notifications).toEqual([{ title: "一起听邀请", body: "peer 邀请你一起听歌" }]);

    // 前台时只由渲染层弹窗
    service.setVisible(true);
    fake.setLastMessage(inviteMessage("room-8", "200"));
    await new Promise((resolve) => setTimeout(resolve, 1050));
    await service.refresh();
    expect(notifications).toHaveLength(1);
  });

  it("一键清除未读：只更新本机已读水位", async () => {
    const fake = createFake();
    const { service } = createService(fake);
    active = service;
    await service.start();
    expect(service.unread()).toBe(1);

    const snapshot = service.readAll();

    expect(service.unread()).toBe(0);
    expect(snapshot.conversations[0].unread).toBe(0);
    expect(snapshot.readTimes["200"]).toBe(1000);
  });

  it("在本机忽略邀请后不再出现在待接受列表", async () => {
    const fake = createFake(inviteMessage("room-9", "200"), Date.now());
    const { service } = createService(fake);
    active = service;
    await service.start();
    await service.open("200");
    expect(service.inbox()).toHaveLength(1);

    await service.dismissInvite("200", "1");

    expect(service.inbox()).toHaveLength(0);
    expect(service.snapshot()).resolves.toMatchObject({});
  });
});
