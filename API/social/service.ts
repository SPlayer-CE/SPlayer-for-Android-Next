import type {
  SocialConversation,
  SocialMessage,
  SocialPage,
  SocialSendInput,
  SocialSnapshot,
} from "../../shared/types/social";
import type { TogetherInboxInvite } from "../../shared/types/together";
import type { AccountResolver } from "../together/account";
import { INVITE_TTL_MS, inviteKey } from "../together/codec";
import { CancelToken, type NativeTransport } from "../together/transport";
import { decodeConversations, decodeMessages } from "./codec";

const PEER_ID = /^[1-9]\d{0,19}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 发送保护：每账号 1 秒间隔、每分钟 20 次（本应用策略） */
const SEND_INTERVAL_MS = 1000;
const SEND_LIMIT_PER_MINUTE = 20;

export const emptySocialSnapshot = (): SocialSnapshot => ({
  accountId: "",
  conversations: [],
  messages: {},
  readTimes: {},
  status: "auth-required",
  updatedAt: 0,
});

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** 按服务端 ID 去重；最新页保留近期消息，历史页保留翻页方向的数据。 */
export const mergeMessages = (
  old: SocialMessage[],
  page: SocialMessage[],
  older = false,
): SocialMessage[] => {
  const map = new Map(old.map((message) => [message.id, message]));
  for (const message of page) map.set(message.id, message);
  const items = [...map.values()].sort((a, b) => a.time - b.time);
  return older ? items.slice(0, 500) : items.slice(-500);
};

interface Options {
  transport: NativeTransport;
  /** 当前登录 token（MUSIC_U）；变化即视为切换账号 */
  token: () => string;
  account: AccountResolver;
  update: (snapshot: SocialSnapshot) => void;
  /** 后台收到新邀请时发本机通知 */
  notify: (title: string, body: string) => void;
}

/**
 * 私信服务。
 *
 * 单轮询器与 generation 防止退出、切换账号后的旧响应写回；发送、接受等写操作不自动重放。
 * 后台订阅独立于页面：开启后只拉会话列表，用于识别新邀请。
 */
export class SocialService {
  private state = emptySocialSnapshot();
  private token = "";
  private cancel = new CancelToken();
  private generation = 0;
  private active = false;
  private background = false;
  private peerId = "";
  private timer: ReturnType<typeof setTimeout> | null = null;
  private refreshJob: Promise<SocialSnapshot> | null = null;
  private failures = 0;
  private sendTimes: number[] = [];
  private sends = new Map<string, { input: string; job: Promise<SocialMessage> }>();
  private lastRefresh = 0;
  /** 已在本机忽略的邀请 */
  private dismissed = new Set<string>();
  /** 已提醒过的邀请 */
  private notified = new Set<string>();
  private inviteBaseline = false;
  /** 渲染层是否在前台；前台由渲染层弹窗，后台才发系统通知 */
  private visible = false;

  constructor(private options: Options) {}

  private publish(force = false): void {
    this.boundSnapshot();
    if (this.active || this.background || force) this.options.update(clone(this.state));
  }

  private resetRequests(): void {
    this.cancel.abort();
    this.cancel = new CancelToken();
    this.generation++;
    this.refreshJob = null;
  }

  private async ensureAccount(): Promise<void> {
    const token = this.options.token();
    if (this.token !== token) {
      this.resetRequests();
      this.token = token;
      this.state = emptySocialSnapshot();
      this.peerId = "";
      this.sendTimes = [];
      this.sends.clear();
      this.dismissed.clear();
      this.notified.clear();
      this.inviteBaseline = false;
      this.lastRefresh = 0;
      this.publish();
    }
    if (!token) throw new Error("auth-required");
    if (this.state.accountId) return;
    const generation = this.generation;
    const current = await this.options.account();
    this.assertCurrent(generation);
    if (!current.accountId || current.status === "auth-required") throw new Error("auth-required");
    this.state.accountId = current.accountId;
    this.state.status = "offline";
    this.publish();
  }

  private assertCurrent(generation: number): void {
    if (generation !== this.generation || this.token !== this.options.token())
      throw new Error("account-changed");
    this.cancel.throwIfAborted();
  }

  async snapshot(): Promise<SocialSnapshot> {
    try {
      await this.ensureAccount();
    } catch (error) {
      this.state.error = error instanceof Error ? error.message : "offline";
      this.state.status = this.state.error === "auth-required" ? "auth-required" : "offline";
    }
    return clone(this.state);
  }

  async start(): Promise<SocialSnapshot> {
    if (this.active) return this.snapshot();
    this.active = true;
    const snapshot = await this.snapshot();
    if (snapshot.status === "auth-required") return snapshot;
    // 渲染层没有推送通道：启动时立即刷新一次，页面首屏即有会话
    try {
      return await this.refresh();
    } finally {
      this.schedule(5000);
    }
  }

  stop(): void {
    this.active = false;
    if (this.background) {
      this.schedule(10000);
      return;
    }
    for (const messages of Object.values(this.state.messages))
      for (const message of messages)
        if (message.delivery === "sending") message.delivery = "unknown";
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.peerId = "";
    this.resetRequests();
  }

  /** 后台轮询是显式服务订阅，不依赖页面挂载。 */
  setBackground(enabled: boolean): void {
    this.background = enabled;
    if (enabled) this.schedule(0);
    else if (!this.active) this.stop();
  }

  stopAll(): void {
    this.background = false;
    this.stop();
  }

  /** 退出账号时立即清理内存状态。 */
  logout(): void {
    this.stop();
    this.resetRequests();
    this.token = "";
    this.state = emptySocialSnapshot();
    this.sends.clear();
    this.sendTimes = [];
    this.dismissed.clear();
    this.publish(true);
  }

  private schedule(ms: number): void {
    if (this.timer) clearTimeout(this.timer);
    if (!this.active && !this.background) return;
    this.timer = setTimeout(async () => {
      this.timer = null;
      if (!this.active && !this.background) return;
      try {
        await this.refresh();
      } catch {
        /* 下轮退避恢复。 */
      }
      this.schedule(Math.min(60000, (this.active ? 5000 : 10000) * 2 ** this.failures));
    }, ms);
    this.timer.unref?.();
  }

  private mergeConversations(items: SocialConversation[]): void {
    const map = new Map(this.state.conversations.map((item) => [item.peerId, item]));
    for (const item of items) {
      if ((this.state.readTimes[item.peerId] ?? 0) >= item.updatedAt) item.unread = 0;
      map.set(item.peerId, item);
    }
    this.state.conversations = [...map.values()]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 500);
  }

  /** 一次刷新：会话列表 + 当前打开会话的最新历史。 */
  async refresh(): Promise<SocialSnapshot> {
    await this.ensureAccount();
    if (this.refreshJob) return this.refreshJob;
    if (Date.now() - this.lastRefresh < 1000) return clone(this.state);
    this.lastRefresh = Date.now();
    const generation = this.generation;
    const job = (async () => {
      try {
        const body = await this.options.transport.call(
          "conversations",
          { offset: 0, limit: 30, total: "true" },
          this.cancel,
        );
        this.assertCurrent(generation);
        this.mergeConversations(decodeConversations(body, this.state.accountId, 0).items);
        if (this.peerId) await this.history(this.peerId, 0);
        this.assertCurrent(generation);
        this.notifyNewInvites();
        this.state.status = "online";
        this.state.error = undefined;
        this.state.updatedAt = Date.now();
        this.failures = 0;
      } catch (error) {
        if (generation !== this.generation) throw error;
        this.failures = Math.min(4, this.failures + 1);
        this.state.error = error instanceof Error ? error.message : "offline";
        this.state.status = this.state.error === "auth-required" ? "auth-required" : "offline";
        if (this.state.status === "auth-required") this.logout();
      }
      this.publish();
      return clone(this.state);
    })();
    this.refreshJob = job;
    try {
      return await job;
    } finally {
      if (this.refreshJob === job) this.refreshJob = null;
    }
  }

  async conversations(offset: number): Promise<SocialPage<SocialConversation>> {
    if (!Number.isInteger(offset) || offset < 0 || offset > 100000)
      throw new Error("invalid-input");
    await this.ensureAccount();
    const generation = this.generation;
    const body = await this.options.transport.call(
      "conversations",
      { offset, limit: 30, total: "true" },
      this.cancel,
    );
    this.assertCurrent(generation);
    const page = decodeConversations(body, this.state.accountId, offset);
    this.mergeConversations(page.items);
    this.notifyNewInvites();
    this.publish();
    return page;
  }

  async open(peerId: string): Promise<SocialPage<SocialMessage>> {
    if (!PEER_ID.test(peerId)) throw new Error("invalid-input");
    await this.ensureAccount();
    this.peerId = peerId;
    return this.history(peerId, 0);
  }

  /** 读取历史有隐式已读副作用，只在用户主动查看会话时调用。 */
  async history(peerId: string, before: number): Promise<SocialPage<SocialMessage>> {
    if (!PEER_ID.test(peerId)) throw new Error("invalid-input");
    if (!Number.isInteger(before) || before < -1 || before > Number.MAX_SAFE_INTEGER)
      throw new Error("invalid-input");
    await this.ensureAccount();
    const generation = this.generation;
    const body = await this.options.transport.call(
      "history",
      { userId: peerId, time: before || -1, limit: 30, total: "true" },
      this.cancel,
    );
    this.assertCurrent(generation);
    const page = decodeMessages(body, peerId);
    for (const message of page.items) {
      if (message.kind !== "invite" || !message.invite) continue;
      const key = inviteKey(peerId, message.invite.roomId, message.time);
      if (!this.dismissed.has(key)) continue;
      message.kind = "unsupported";
      message.text = "invitation-dismissed";
      message.invite = undefined;
    }
    const messages = this.state.messages;
    const previous = messages[peerId] ?? [];
    // 后续刷新移除已被服务端历史确认的本地占位，未知结果仍由用户核对
    const confirmed = new Set<string>();
    for (const server of page.items) {
      const local = previous.find(
        (item) =>
          item.clientId &&
          item.delivery === "sent" &&
          !confirmed.has(item.id) &&
          item.senderId === server.senderId &&
          item.text === server.text &&
          Math.abs(item.time - server.time) < 10000,
      );
      if (local) confirmed.add(local.id);
    }
    messages[peerId] = mergeMessages(
      previous.filter((item) => !confirmed.has(item.id)),
      page.items,
      before > 0,
    );
    while (Object.keys(messages).length > 20) delete messages[Object.keys(messages)[0]];
    if (!this.refreshJob) this.publish();
    return page;
  }

  /** 本机已读水位：未证实的远端回执不发送、不显示。 */
  async localRead(peerId: string, time: number): Promise<SocialSnapshot> {
    if (!PEER_ID.test(peerId)) throw new Error("invalid-input");
    if (!Number.isInteger(time) || time < 0 || time > Number.MAX_SAFE_INTEGER)
      throw new Error("invalid-input");
    await this.ensureAccount();
    const visibleTime = Math.max(
      ...(this.state.messages[peerId] ?? []).map((item) => item.time),
      0,
    );
    if (time > visibleTime) throw new Error("invalid-read-time");
    this.state.readTimes[peerId] = Math.max(this.state.readTimes[peerId] ?? 0, time);
    const conversation = this.state.conversations.find((item) => item.peerId === peerId);
    if (conversation && conversation.updatedAt <= time) conversation.unread = 0;
    this.boundReadTimes();
    this.publish();
    return clone(this.state);
  }

  /** 一键清除未读：只把本机已读水位推到各会话最新消息时间，不发送未证实的远端回执。 */
  readAll(): SocialSnapshot {
    for (const conversation of this.state.conversations) {
      this.state.readTimes[conversation.peerId] = Math.max(
        this.state.readTimes[conversation.peerId] ?? 0,
        conversation.updatedAt,
      );
      conversation.unread = 0;
    }
    this.boundReadTimes();
    this.publish(true);
    return clone(this.state);
  }

  private boundReadTimes(): void {
    const keys = Object.keys(this.state.readTimes);
    for (const key of keys.slice(0, Math.max(0, keys.length - 503)))
      delete this.state.readTimes[key];
  }

  /** 内存体积上限：极长历史优先淘汰最近未访问的会话。 */
  private boundSnapshot(): void {
    while (JSON.stringify(this.state).length > 2 * 1024 * 1024) {
      const keys = Object.keys(this.state.messages);
      const victim = keys.find((key) => key !== this.peerId) ?? keys[0];
      if (victim) {
        if (keys.length > 1) delete this.state.messages[victim];
        else if (this.state.messages[victim].length > 1)
          this.state.messages[victim].splice(0, Math.ceil(this.state.messages[victim].length / 2));
        else delete this.state.messages[victim];
      } else if (this.state.conversations.length) this.state.conversations.pop();
      else break;
    }
    const keys = Object.keys(this.state.messages);
    for (const key of keys.slice(0, Math.max(0, keys.length - 20))) delete this.state.messages[key];
  }

  /** 在本机忽略邀请：只是本机操作，不伪造远端回执。 */
  async dismissInvite(peerId: string, messageId: string): Promise<SocialSnapshot> {
    if (!PEER_ID.test(peerId)) throw new Error("invalid-input");
    await this.ensureAccount();
    const message = this.state.messages[peerId]?.find((item) => item.id === messageId);
    if (message?.kind !== "invite" || !message.invite) throw new Error("unsupported-invitation");
    this.dismissed.add(inviteKey(peerId, message.invite.roomId, message.time));
    while (this.dismissed.size > 200) this.dismissed.delete(this.dismissed.values().next().value!);
    message.kind = "unsupported";
    message.text = "invitation-dismissed";
    message.invite = undefined;
    this.publish();
    return clone(this.state);
  }

  setVisible(value: boolean): void {
    this.visible = value;
  }

  /** 新邀请提醒：前台由渲染层弹窗，后台才发系统通知；首轮只建立基线不补发。 */
  private notifyNewInvites(): void {
    const baseline = this.inviteBaseline;
    this.inviteBaseline = true;
    for (const invite of this.inbox()) {
      const key = inviteKey(invite.peerId, invite.invitation.roomId, invite.time);
      if (this.notified.has(key)) continue;
      this.notified.add(key);
      if (!baseline || this.visible) continue;
      this.options.notify("一起听邀请", `${invite.peerName} 邀请你一起听歌`);
    }
    while (this.notified.size > 200) this.notified.delete(this.notified.values().next().value!);
  }

  /** 会话未读总数（已按本机已读水位扣减）。 */
  unread(): number {
    return this.state.conversations.reduce((total, item) => total + item.unread, 0);
  }

  /** 待接受邀请：只读会话列表的最新消息，不拉历史。 */
  inbox(): TogetherInboxInvite[] {
    const minTime = Date.now() - INVITE_TTL_MS;
    const result: TogetherInboxInvite[] = [];
    for (const conversation of this.state.conversations) {
      if (!conversation.incoming || conversation.updatedAt < minTime) continue;
      const invite =
        conversation.content?.kind === "invite" ? conversation.content.invite : undefined;
      if (!invite || invite.inviterId !== conversation.peerId) continue;
      if (this.dismissed.has(inviteKey(conversation.peerId, invite.roomId, conversation.updatedAt)))
        continue;
      result.push({
        peerId: conversation.peerId,
        peerName: conversation.name || conversation.peerId,
        ...(conversation.avatar ? { peerAvatar: conversation.avatar } : {}),
        invitation: invite,
        time: conversation.updatedAt,
      });
    }
    return result;
  }

  /** 仅允许本账号明确失败的文本重试，沿用原消息身份；未知发送不能盲目重放。 */
  async retry(messageId: string): Promise<SocialMessage> {
    await this.ensureAccount();
    let message: SocialMessage | undefined;
    for (const items of Object.values(this.state.messages)) {
      message = items.find((item) => item.id === messageId);
      if (message) break;
    }
    if (
      !message ||
      message.senderId !== this.state.accountId ||
      message.delivery !== "failed" ||
      message.kind !== "text" ||
      !message.clientId
    )
      throw new Error("invalid-input");
    this.sends.delete(message.clientId);
    return this.send({ peerId: message.peerId, text: message.text, clientId: message.clientId });
  }

  async send(raw: SocialSendInput): Promise<SocialMessage> {
    const peerId = typeof raw?.peerId === "string" ? raw.peerId : "";
    const text = typeof raw?.text === "string" ? raw.text.trim() : "";
    const clientId = typeof raw?.clientId === "string" ? raw.clientId : "";
    if (
      !PEER_ID.test(peerId) ||
      !/[^\s\u200B-\u200D\uFEFF]/u.test(text) ||
      Array.from(text).length > 500 ||
      !UUID.test(clientId)
    )
      throw new Error("invalid-input");
    await this.ensureAccount();
    const signature = JSON.stringify([peerId, text]);
    const existing = this.sends.get(clientId);
    if (existing) {
      if (existing.input !== signature) throw new Error("duplicate-client-id");
      return existing.job;
    }
    const now = Date.now();
    this.sendTimes = this.sendTimes.filter((time) => now - time < 60000);
    if (
      this.sendTimes.length >= SEND_LIMIT_PER_MINUTE ||
      now - (this.sendTimes[this.sendTimes.length - 1] ?? 0) < SEND_INTERVAL_MS
    )
      throw new Error("rate-limited");
    this.sendTimes.push(now);
    const generation = this.generation;
    const job = (async (): Promise<SocialMessage> => {
      const optimistic: SocialMessage = {
        id: `local:${clientId}`,
        peerId,
        senderId: this.state.accountId,
        time: now,
        kind: "text",
        text,
        clientId,
        delivery: "sending",
      };
      this.state.messages[peerId] = mergeMessages(this.state.messages[peerId] ?? [], [optimistic]);
      this.publish();
      try {
        await this.options.transport.call(
          "send",
          { type: "text", msg: text, userIds: JSON.stringify([peerId]) },
          this.cancel,
        );
        this.assertCurrent(generation);
        optimistic.delivery = "sent";
      } catch (error) {
        if (generation !== this.generation) throw new Error("send-unknown");
        optimistic.delivery =
          error instanceof Error && error.message === "operation-unknown" ? "unknown" : "failed";
      }
      this.state.messages[peerId] = mergeMessages(this.state.messages[peerId] ?? [], [optimistic]);
      this.publish();
      return optimistic;
    })();
    this.sends.set(clientId, { input: signature, job });
    if (this.sends.size > 100) this.sends.delete(this.sends.keys().next().value!);
    return job;
  }
}
