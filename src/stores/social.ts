import type {
  SocialMessage,
  SocialResult,
  SocialSendInput,
  SocialSnapshot,
} from "@shared/types/social";
import bridge from "@/services/bridge";

/** 页面打开期间拉取快照的间隔；内嵌服务自身每 5 秒刷新一次会话 */
const POLL_INTERVAL_MS = 5000;

const emptySnapshot = (): SocialSnapshot => ({
  accountId: "",
  conversations: [],
  messages: {},
  readTimes: {},
  status: "auth-required",
  updatedAt: 0,
});

export const useSocialStore = defineStore("social", () => {
  const snapshot = shallowRef<SocialSnapshot>(emptySnapshot());
  const selected = ref("");
  const error = ref("");
  const busy = ref(false);
  const sending = ref(false);
  const drafts = reactive<Record<string, string>>({});
  const historyMore = reactive<Record<string, boolean>>({});
  const conversationsMore = ref(true);
  const conversationCursor = ref(0);
  let started = false;
  let pollTimer = 0;
  let epoch = 0;
  let readJob: Promise<void> | null = null;

  const messages = computed<SocialMessage[]>(() => snapshot.value.messages[selected.value] ?? []);
  const unread = computed(() =>
    snapshot.value.conversations.reduce((total, item) => total + item.unread, 0),
  );
  const draft = computed({
    get: () => drafts[selected.value] ?? "",
    set: (value: string) => {
      drafts[selected.value] = value.slice(0, 4000);
      for (const key of Object.keys(drafts).slice(0, Math.max(0, Object.keys(drafts).length - 20)))
        delete drafts[key];
    },
  });

  const call = <T>(operation: string, body?: Record<string, unknown>): Promise<SocialResult<T>> =>
    bridge.social.call<T>(operation, body);

  const apply = (next: SocialSnapshot): void => {
    if (next.accountId !== snapshot.value.accountId) {
      epoch++;
      busy.value = false;
      sending.value = false;
      error.value = "";
      readJob = null;
      selected.value = "";
      for (const map of [drafts, historyMore]) for (const key of Object.keys(map)) delete map[key];
      conversationsMore.value = true;
      conversationCursor.value = 0;
    }
    snapshot.value = next;
  };

  const unwrap = <T>(result: SocialResult<T>): T => {
    if (!result.ok) {
      if (result.error !== "busy") error.value = result.error;
      throw new Error(result.error);
    }
    return result.data;
  };

  /** 拉取内嵌服务已刷新的快照；页面打开期间内嵌服务会自行轮询会话与当前聊天。 */
  async function sync(): Promise<void> {
    const current = epoch;
    try {
      const result = await call<SocialSnapshot>("snapshot");
      if (current === epoch && result.ok) apply(result.data);
    } catch {
      /* 下一轮重试。 */
    }
  }

  async function poll(): Promise<void> {
    if (!started || busy.value || sending.value) return;
    await sync();
  }

  async function start(): Promise<void> {
    if (started) return;
    started = true;
    const current = ++epoch;
    try {
      const result = await call<SocialSnapshot>("start");
      if (current === epoch) apply(unwrap(result));
    } catch {
      /* 错误由页面提示。 */
    }
    pollTimer = window.setInterval(() => void poll(), POLL_INTERVAL_MS);
  }

  function stop(): void {
    epoch++;
    started = false;
    window.clearInterval(pollTimer);
    readJob = null;
    busy.value = false;
    sending.value = false;
    void call("stop").catch(() => {});
  }

  /** 后台轮询：只拉会话列表，用于识别新邀请；不依赖页面挂载。 */
  function setBackground(enabled: boolean): void {
    void call("background", { enabled }).catch(() => {});
  }

  async function refresh(): Promise<void> {
    if (busy.value) return;
    busy.value = true;
    error.value = "";
    const current = epoch;
    try {
      const result = await call<SocialSnapshot>("refresh");
      if (current === epoch) apply(unwrap(result));
    } catch {
      /* 页面使用统一错误区。 */
    } finally {
      if (current === epoch) busy.value = false;
    }
  }

  async function select(peerId: string): Promise<void> {
    selected.value = peerId;
    error.value = "";
    const current = epoch;
    try {
      const result = await call<{ more: boolean }>("open", { peerId });
      if (current === epoch && selected.value === peerId) historyMore[peerId] = unwrap(result).more;
    } catch {
      /* 缓存仍可阅读。 */
    }
    // 没有推送通道：读取历史后立即同步，聊天区首屏即有消息
    await sync();
  }

  async function older(): Promise<void> {
    if (busy.value || !selected.value) return;
    const peerId = selected.value;
    const before = messages.value.find((item) => !item.clientId)?.time ?? 0;
    if (!before) return;
    busy.value = true;
    const current = epoch;
    try {
      const result = await call<{ more: boolean; cursor: number }>("history", { peerId, before });
      if (current !== epoch) return;
      const page = unwrap(result);
      historyMore[peerId] = page.more && page.cursor < before;
      await sync();
    } catch {
      /* 统一错误区。 */
    } finally {
      if (current === epoch) busy.value = false;
    }
  }

  async function moreConversations(): Promise<void> {
    if (busy.value || !conversationsMore.value) return;
    busy.value = true;
    const current = epoch;
    try {
      const result = await call<{ more: boolean; cursor: number }>("conversations", {
        offset: conversationCursor.value,
      });
      if (current !== epoch) return;
      const page = unwrap(result);
      conversationsMore.value = page.more;
      conversationCursor.value = page.cursor;
      await sync();
    } catch {
      /* 统一错误区。 */
    } finally {
      if (current === epoch) busy.value = false;
    }
  }

  async function send(): Promise<void> {
    if (sending.value || !selected.value) return;
    const text = draft.value.trim();
    if (!/[^\s\u200B-\u200D\uFEFF]/u.test(text)) {
      error.value = "empty-message";
      return;
    }
    if (Array.from(text).length > 500) {
      error.value = "message-too-long";
      return;
    }
    const peerId = selected.value;
    const current = epoch;
    sending.value = true;
    error.value = "";
    try {
      const input: SocialSendInput = { peerId, text, clientId: crypto.randomUUID() };
      const result = unwrap(await call<SocialMessage>("send", { ...input }));
      if (current !== epoch) return;
      if (result.delivery === "sent" && drafts[peerId]?.trim() === text) drafts[peerId] = "";
      if (result.delivery === "unknown") error.value = "send-unknown";
      if (result.delivery === "failed") error.value = "send-failed";
    } catch {
      /* 失败保留草稿，不自动重发。 */
    } finally {
      if (current === epoch) sending.value = false;
    }
    await sync();
  }

  async function retry(messageId: string): Promise<void> {
    if (sending.value) return;
    const message = messages.value.find((item) => item.id === messageId);
    if (!message || message.delivery !== "failed" || message.senderId !== snapshot.value.accountId)
      return;
    const current = epoch;
    sending.value = true;
    error.value = "";
    try {
      const result = unwrap(await call<SocialMessage>("retry", { messageId }));
      if (current !== epoch) return;
      if (result.delivery === "sent" && drafts[message.peerId]?.trim() === message.text)
        drafts[message.peerId] = "";
      if (result.delivery === "unknown") error.value = "send-unknown";
      if (result.delivery === "failed") error.value = "send-failed";
    } catch {
      /* 保留失败消息和草稿，不自动循环重试。 */
    } finally {
      if (current === epoch) sending.value = false;
    }
    await sync();
  }

  /** 本机已读水位：只记录本机浏览，不发送未证实的远端回执。 */
  async function read(time: number): Promise<void> {
    if (!selected.value || time === 0 || (snapshot.value.readTimes[selected.value] ?? 0) >= time)
      return;
    if (readJob) return readJob;
    const current = epoch;
    const peerId = selected.value;
    const job = (async () => {
      try {
        const result = await call<SocialSnapshot>("localRead", { peerId, time });
        if (!result.ok && current === epoch && !["busy", "rate-limited"].includes(result.error))
          error.value = result.error;
        else if (result.ok && current === epoch) apply(result.data);
      } catch {
        /* 保留未读，不覆盖正在发送的结果。 */
      }
    })();
    readJob = job;
    try {
      await job;
    } finally {
      if (readJob === job) readJob = null;
    }
  }

  /** 一键清除未读：只更新本机已读水位。 */
  async function readAll(): Promise<void> {
    const current = epoch;
    try {
      const result = unwrap(await call<SocialSnapshot>("readAll"));
      if (current === epoch) apply(result);
    } catch {
      /* 统一错误区。 */
    }
  }

  async function dismissInvite(messageId: string): Promise<void> {
    if (!selected.value) return;
    try {
      unwrap(await call<SocialSnapshot>("dismissInvite", { peerId: selected.value, messageId }));
      await sync();
    } catch {
      /* 统一错误区。 */
    }
  }

  return {
    snapshot,
    selected,
    error,
    busy,
    sending,
    draft,
    messages,
    unread,
    historyMore,
    conversationsMore,
    start,
    stop,
    setBackground,
    refresh,
    select,
    older,
    moreConversations,
    send,
    retry,
    read,
    readAll,
    dismissInvite,
  };
});
