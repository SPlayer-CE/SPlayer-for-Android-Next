<script setup lang="ts">
import { renderSVG } from "uqr";
import type { QrLoginAdapter, QrLoginState } from "@/apis/login/platform";
import type { PlatformProfile } from "@shared/types/platform";

const props = defineProps<{ active: boolean; adapter: QrLoginAdapter }>();
const emit = defineEmits<{ success: [profile?: PlatformProfile] }>();
const { t } = useI18n();

const qrUrl = ref("");
const key = ref("");
const state = ref<QrLoginState>("waiting");
const nickname = ref("");
const avatarUrl = ref("");
const refreshing = ref(false);
interface QrAttempt {
  controller: AbortController;
  checking: boolean;
}

/** 二维码获取失败标记，避免失败时停留在无限 loading 态 */
const loadError = ref(false);
let attempt: QrAttempt | undefined;
let manuallyPaused = false;

const tip = computed(() => {
  if (state.value === "expired") return t("login.qrTipExpired");
  if (state.value === "scanned") return t("login.qrTipScanned");
  if (state.value === "success") return t("login.qrTipDone");
  return t("login.qrTipWaiting");
});

const stopAttempt = (): void => {
  pause();
  attempt?.controller.abort();
  attempt = undefined;
  refreshing.value = false;
  key.value = "";
};

/** 串行调度下一次轮询，避免微信 35s 长轮询叠发并发请求 */
const schedulePoll = (): void => {
  if (
    props.active &&
    !manuallyPaused &&
    attempt &&
    !attempt.checking &&
    key.value &&
    (state.value === "waiting" || state.value === "scanned")
  ) {
    resume();
  }
};

const refresh = async (): Promise<void> => {
  if (refreshing.value) return;
  manuallyPaused = false;
  stopAttempt();
  refreshing.value = true;
  loadError.value = false;
  if (state.value !== "expired") qrUrl.value = "";
  nickname.value = "";
  avatarUrl.value = "";
  const current: QrAttempt = { controller: new AbortController(), checking: false };
  attempt = current;
  try {
    const result = await props.adapter.create(current.controller.signal);
    if (attempt !== current || !props.active) return;
    key.value = result.key;
    if (result.content.startsWith("data:image/") || result.content.startsWith("blob:")) {
      qrUrl.value = result.content;
    } else {
      const svg = renderSVG(result.content, {
        ecc: "H",
        border: 0,
        pixelSize: 8,
        whiteColor: "#ffffff",
        blackColor: "#000000",
      });
      qrUrl.value = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
    }
    state.value = "waiting";
    schedulePoll();
  } catch (err) {
    if (attempt !== current) return;
    console.error("[login] refresh qr code failed:", err);
    stopAttempt();
    qrUrl.value = "";
    state.value = "waiting";
    loadError.value = true;
  } finally {
    if (attempt === current) {
      refreshing.value = false;
    }
  }
};

const poll = async (): Promise<void> => {
  const current = attempt;
  const qrKey = key.value;
  if (!current || !qrKey || !props.active || current.checking) return;
  current.checking = true;
  let committingSuccess = false;
  try {
    const result = await props.adapter.check(qrKey);
    if (attempt !== current || !props.active) return;
    if (result.state !== "success") state.value = result.state;
    nickname.value = result.nickname ?? nickname.value;
    avatarUrl.value = result.avatarUrl ?? avatarUrl.value;
    if (result.state === "expired") {
      pause();
      await refresh();
      return;
    }
    if (result.state === "success") {
      committingSuccess = true;
      const profile = await props.adapter.commit?.(qrKey);
      committingSuccess = false;
      if (attempt !== current || !props.active) return;
      state.value = "success";
      pause();
      emit("success", profile);
      return;
    }
  } catch (err) {
    if (attempt !== current || !props.active) return;
    if (committingSuccess) state.value = "waiting";
    console.warn("[login] poll qr status failed:", err);
  } finally {
    current.checking = false;
    if (attempt === current) {
      schedulePoll();
    }
  }
};

const { start: resume, stop: pause } = useTimeoutFn(poll, 1500, { immediate: false });

const pauseManually = (): void => {
  manuallyPaused = true;
  pause();
};

const resumeManually = (): void => {
  manuallyPaused = false;
  schedulePoll();
};

watch(
  () => props.active,
  (active) => {
    if (active) void refresh();
    else stopAttempt();
  },
  { immediate: true },
);

onBeforeUnmount(stopAttempt);

defineExpose({ pause: pauseManually, resume: resumeManually, refresh });
</script>

<template>
  <div class="flex flex-col items-center gap-3">
    <div
      class="relative size-40 rounded-2xl bg-white p-3 border border-solid border-on-surface/12 shadow-sm overflow-hidden"
    >
      <img
        v-if="qrUrl"
        :src="qrUrl"
        alt="QR"
        :class="[
          'size-full',
          state === 'scanned' && (avatarUrl || nickname) && 'opacity-30 blur-4',
          state === 'expired' && 'opacity-40',
        ]"
      />
      <div
        v-else-if="loadError"
        class="absolute inset-0 flex flex-col items-center justify-center gap-2 px-3 text-center"
      >
        <span class="text-xs font-medium text-gray-700">{{ t("login.qrLoadFailed") }}</span>
        <SButton size="small" variant="outline" :loading="refreshing" @click="refresh">
          {{ t("common.retry") }}
        </SButton>
      </div>
      <SLoading v-else class="absolute inset-0 m-auto size-6 text-gray-400" />
      <Transition name="fade">
        <div
          v-if="state === 'scanned' && (avatarUrl || nickname)"
          class="absolute inset-0 flex flex-col items-center justify-center gap-1.5"
        >
          <img
            v-if="avatarUrl"
            :src="avatarUrl"
            alt="avatar"
            class="size-12 rounded-full object-cover"
          />
          <div v-if="nickname" class="text-xs font-semibold text-gray-900">{{ nickname }}</div>
        </div>
      </Transition>
      <div
        v-if="state === 'expired'"
        class="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-white/75 text-xs font-medium text-gray-700"
      >
        <SLoading class="size-5" />
        {{ t("login.qrTipExpired") }}
      </div>
    </div>
    <div class="text-xs text-on-surface-variant">{{ tip }}</div>
  </div>
</template>
