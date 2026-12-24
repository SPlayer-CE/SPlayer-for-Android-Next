<script setup lang="ts">
import type { SocialMessage } from "@shared/types/social";
import { useSocialStore } from "@/stores/social";
import { useUserStore } from "@/stores/user";
import { useTogetherStore } from "@/stores/together";
import { useTogetherDialog } from "@/composables/useTogetherDialog";
import { useBackHandler } from "@/composables/useAndroidBack";
import { toast } from "@/composables/useToast";
import i18n from "@/i18n";
import { createMessageTimeFormatter, startsMessageTimeGroup } from "@/utils/messageTime";

defineOptions({ name: "Messages" });
const { t, locale } = useI18n();
const social = useSocialStore();
const user = useUserStore();
const together = useTogetherStore();
const togetherDialog = useTogetherDialog();

// 聊天详情里返回键先回到会话列表，而不是退出页面
useBackHandler(() => {
  if (!social.selected) return false;
  social.selected = "";
  return true;
});

const listRef = ref<HTMLElement | null>(null);
const atBottom = ref(true);
const hasNew = ref(false);
let mounted = true;

const timeFormatter = computed(() => createMessageTimeFormatter(locale.value));
const rows = computed(() =>
  social.snapshot.conversations.map((item) => ({
    id: item.peerId,
    name: item.name || item.peerId,
    avatar: item.avatar,
    text: item.preview === "invite-message" ? t("social.invite") : item.preview,
    unread: item.unread,
    time: item.updatedAt,
  })),
);
const peer = computed(() =>
  social.snapshot.conversations.find((item) => item.peerId === social.selected),
);
const errorText = computed(() => {
  const code = social.error || social.snapshot.error;
  return code ? t(`social.errors.${code}`, t("social.errors.offline")) : "";
});
const draftLength = computed(() => Array.from(social.draft).length);
const chatRows = computed(() => {
  const now = Date.now();
  return social.messages.map((message, index, messages) => ({
    message,
    timeLabel: timeFormatter.value(message.time, now),
    timeGroup: startsMessageTimeGroup(message.time, messages[index - 1]?.time),
  }));
});
const latestServerTime = computed(() =>
  Math.max(...social.messages.filter((item) => !item.clientId).map((item) => item.time), 0),
);

const scrollToBottom = async (): Promise<void> => {
  await nextTick();
  if (!mounted) return;
  const element = listRef.value;
  if (!element) return;
  element.scrollTop = element.scrollHeight;
  atBottom.value = true;
  hasNew.value = false;
  if (document.visibilityState === "visible") void social.read(latestServerTime.value);
};

const onScroll = (): void => {
  const element = listRef.value;
  if (!element) return;
  atBottom.value = element.scrollHeight - element.scrollTop - element.clientHeight < 64;
  if (atBottom.value) {
    hasNew.value = false;
    void social.read(latestServerTime.value);
  }
};

const select = async (peerId: string): Promise<void> => {
  atBottom.value = true;
  hasNew.value = false;
  await social.select(peerId);
  if (mounted && social.selected === peerId) await scrollToBottom();
};

const back = (): void => {
  social.selected = "";
};

const accept = async (message: SocialMessage): Promise<void> => {
  if (!message.invite || together.busy) return;
  const joined = await together.acceptInbox({
    peerId: social.selected,
    peerName: peer.value?.name || social.selected,
    invitation: message.invite,
    time: message.time,
  });
  if (!mounted) return;
  if (joined) {
    toast.success(i18n.global.t("social.joined"));
    togetherDialog.show();
  } else if (together.error) {
    toast.error(i18n.global.t(`together.errors.${together.error}`, together.error));
  }
};

const keydown = (event: KeyboardEvent): void => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
    event.preventDefault();
    void send();
  }
};

const send = async (): Promise<void> => {
  await social.send();
  await scrollToBottom();
};

watch(
  () => social.messages[social.messages.length - 1]?.id,
  (id, old) => {
    if (!id || id === old || !social.selected) return;
    if (atBottom.value) void scrollToBottom();
    else hasNew.value = true;
  },
);

const visibility = async (): Promise<void> => {
  if (document.visibilityState === "hidden") social.stop();
  else if (user.isLoggedIn) {
    await social.start();
    if (mounted && social.selected) await social.select(social.selected);
  }
};

watch(
  () => user.profile?.userId,
  async () => {
    social.stop();
    if (user.isLoggedIn) await social.start();
  },
);

onMounted(async () => {
  document.addEventListener("visibilitychange", visibility);
  if (!user.isLoggedIn) return;
  await social.start();
  if (!mounted) return;
  if (!social.snapshot.conversations.length) await social.moreConversations();
});

onBeforeUnmount(() => {
  mounted = false;
  document.removeEventListener("visibilitychange", visibility);
  social.stop();
});
</script>

<template>
  <section class="h-full min-h-0 flex flex-col">
    <header class="shrink-0 px-4 pb-2 modern-page-head">
      <div class="flex items-baseline gap-3 mt-2 mb-3">
        <h1 class="text-2xl font-bold text-on-surface">{{ t("social.title") }}</h1>
        <span
          v-if="errorText"
          role="status"
          class="text-xs text-error min-w-0 truncate"
          :title="errorText"
        >
          {{ errorText }}
        </span>
        <SButton
          v-if="!social.selected && social.unread > 0"
          class="ml-auto shrink-0"
          variant="ghost"
          size="small"
          @click="social.readAll()"
        >
          {{ t("social.readAll") }}
        </SButton>
        <SButton
          v-if="!social.selected"
          class="shrink-0"
          :class="social.unread > 0 ? '' : 'ml-auto'"
          variant="ghost"
          size="small"
          :loading="social.busy"
          @click="social.refresh()"
        >
          <template #icon><IconLucideRefreshCw /></template>
          {{ t("social.refresh") }}
        </SButton>
      </div>
    </header>

    <div
      v-if="!user.isLoggedIn"
      class="flex-1 flex items-center justify-center text-on-surface-variant"
    >
      <div class="text-center modern-empty">
        <IconLucideMessageCircle class="size-12 mx-auto mb-3 opacity-30" />
        <div class="text-sm">{{ t("social.login") }}</div>
      </div>
    </div>

    <!-- 会话列表 -->
    <div v-else-if="!social.selected" class="flex-1 min-h-0 flex flex-col px-4 pb-4">
      <div class="flex-1 min-h-0 overflow-y-auto flex flex-col gap-1">
        <button
          v-for="item in rows"
          :key="item.id"
          class="modern-social-row w-full rounded-xl text-left px-3 py-2.5 flex items-center gap-3 border-none bg-transparent text-on-surface cursor-pointer transition-colors duration-150 hover:bg-on-surface/4"
          @click="select(item.id)"
        >
          <TogetherAvatar :src="item.avatar" :name="item.name" />
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2">
              <span class="truncate font-medium text-sm leading-6">{{ item.name }}</span>
              <span class="ml-auto shrink-0 text-xs text-on-surface-variant">
                {{ timeFormatter(item.time) }}
              </span>
            </div>
            <div class="truncate text-xs leading-5 text-on-surface-variant">{{ item.text }}</div>
          </div>
          <span
            v-if="item.unread"
            class="shrink-0 text-xs rounded-full px-1.5 bg-primary text-on-primary"
          >
            {{ item.unread > 99 ? "99+" : item.unread }}
          </span>
        </button>
        <div v-if="!rows.length" class="self-center mt-8 text-center modern-empty">
          <IconLucideMessageCircle class="size-12 mx-auto mb-3 opacity-30" />
          <div class="text-sm">{{ t("social.empty") }}</div>
        </div>
      </div>
      <SButton
        v-if="social.conversationsMore"
        variant="text"
        size="small"
        :loading="social.busy"
        @click="social.moreConversations()"
      >
        {{ t("social.more") }}
      </SButton>
    </div>

    <!-- 聊天详情 -->
    <div v-else class="flex-1 min-h-0 flex flex-col">
      <div
        class="shrink-0 flex items-center gap-2 px-2 pb-2 border-0 border-b border-solid border-primary/12"
      >
        <SButton variant="ghost" circle :size="36" :aria-label="t('social.back')" @click="back">
          <template #icon><IconLucideChevronLeft /></template>
        </SButton>
        <TogetherAvatar :src="peer?.avatar" :name="peer?.name || social.selected" class="size-8!" />
        <span class="font-medium truncate">{{ peer?.name || social.selected }}</span>
      </div>
      <div ref="listRef" class="flex-1 min-h-0 overflow-y-auto" @scroll.passive="onScroll">
        <div v-if="social.historyMore[social.selected]" class="flex justify-center py-2">
          <SButton variant="text" size="small" :loading="social.busy" @click="social.older()">
            {{ t("social.older") }}
          </SButton>
        </div>
        <SocialMessageBubble
          v-for="item in chatRows"
          :key="item.message.id"
          :message="item.message"
          :time-label="item.timeLabel"
          :time-group="item.timeGroup"
          :own="item.message.senderId === social.snapshot.accountId"
          :avatar="
            item.message.senderId === social.snapshot.accountId
              ? user.profile?.avatarUrl
              : peer?.avatar
          "
          :name="
            item.message.senderId === social.snapshot.accountId
              ? user.profile?.nickname
              : peer?.name
          "
          :can-accept="!together.busy"
          :can-retry="!social.sending"
          @accept="accept"
          @dismiss="social.dismissInvite"
          @retry="social.retry"
        />
      </div>
      <SButton
        v-if="hasNew"
        class="self-center my-1"
        variant="secondary"
        size="small"
        @click="scrollToBottom"
      >
        {{ t("social.newMessages") }}
      </SButton>
      <div
        class="shrink-0 flex items-end gap-2 px-3 py-2 border-0 border-t border-solid border-primary/12"
        @keydown="keydown"
      >
        <SInput
          v-model="social.draft"
          class="flex-1 min-w-0"
          type="textarea"
          :rows="2"
          resize="none"
          :placeholder="t('social.compose')"
        />
        <div class="flex flex-col items-end gap-1 shrink-0">
          <span
            class="text-xs tabular-nums"
            :class="draftLength > 500 ? 'text-error' : 'text-on-surface-variant'"
          >
            {{ draftLength }}/500
          </span>
          <SButton
            type="primary"
            size="small"
            :loading="social.sending"
            :disabled="!social.draft.trim() || draftLength > 500"
            @click="send"
          >
            {{ t("social.send") }}
          </SButton>
        </div>
      </div>
    </div>
  </section>
</template>
