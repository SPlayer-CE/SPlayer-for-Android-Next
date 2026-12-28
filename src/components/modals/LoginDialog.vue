<script setup lang="ts">
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { useUserStore } from "@/stores/user";
import { toast } from "@/composables/useToast";
import { dialog } from "@/composables/useDialog";
import { REPO_NAME } from "@/utils/config";
import { neteaseQrLoginAdapter } from "@/apis/login/netease";

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ "update:open": [value: boolean] }>();
const { t } = useI18n();
const { isPhoneLandscape } = useResponsiveLayout();
const user = useUserStore();
const adapter = neteaseQrLoginAdapter;
const panelRef = useTemplateRef("panelRef");
const loading = ref(false);
const cookieDialogOpen = ref(false);
const phoneDialogOpen = ref(false);

const finishLogin = async (): Promise<boolean> => {
  const ok = await user.fetchStatus();
  if (ok) {
    toast.success(t("login.success"));
    emit("update:open", false);
    return true;
  }
  toast.error(t("login.failed"));
  return false;
};

const handleQrSuccess = async (): Promise<void> => {
  loading.value = true;
  try {
    if (!(await finishLogin())) void panelRef.value?.refresh();
  } finally {
    loading.value = false;
  }
};

const startAutoFetch = async (): Promise<void> => {
  if (loading.value) return;
  const ok = await dialog.confirm({
    title: t("login.autoFetchTitle"),
    content: t("login.autoFetchTip"),
    confirmText: t("login.autoFetchConfirm"),
    type: "warning",
  });
  if (!ok) return;
  loading.value = true;
  panelRef.value?.pause();
  try {
    const result = await window.api.apis.openLoginWeb("netease");
    if (!result.ok) {
      if (result.error !== "canceled") toast.error(t("login.failed"));
      panelRef.value?.resume();
      return;
    }
    if (!(await finishLogin())) void panelRef.value?.refresh();
  } finally {
    loading.value = false;
  }
};

const openManualCookie = (): void => {
  panelRef.value?.pause();
  cookieDialogOpen.value = true;
};

/** cookie 弹窗关闭后恢复扫码轮询 */
const onCookieDialogOpen = (open: boolean): void => {
  cookieDialogOpen.value = open;
  if (!open && props.open) panelRef.value?.resume();
};

/** 打开手机验证码登录（暂停扫码轮询） */
const openPhoneLogin = (): void => {
  panelRef.value?.pause();
  phoneDialogOpen.value = true;
};

/** 验证码登录弹窗关闭后恢复扫码轮询 */
const onPhoneDialogOpen = (open: boolean): void => {
  phoneDialogOpen.value = open;
  if (!open && props.open) panelRef.value?.resume();
};
</script>

<template>
  <SDialog
    :open="open"
    :closable="false"
    :width="isPhoneLandscape ? '548px' : '380px'"
    content-style="container: login / inline-size"
    @update:open="emit('update:open', $event)"
  >
    <div class="login-panel flex flex-col items-center gap-4 py-3">
      <div class="login-brand flex flex-col items-center gap-2">
        <SLogo :size="isPhoneLandscape ? 32 : 48" />
        <div class="text-xl font-semibold text-on-surface text-center">{{ REPO_NAME }}</div>
      </div>
      <QrLoginPanel
        ref="panelRef"
        class="login-qr mt-4"
        :active="open"
        :adapter="adapter"
        @success="handleQrSuccess"
      />
      <div
        class="login-actions flex flex-wrap items-center justify-center gap-x-1 gap-y-1 pt-1 max-w-full"
      >
        <SButton variant="ghost" size="small" :disabled="loading" @click="openPhoneLogin">
          <template #icon><IconLucideSmartphone /></template>
          {{ t("login.phoneLogin") }}
        </SButton>
        <SButton variant="ghost" size="small" :disabled="loading" @click="startAutoFetch">
          <template #icon><IconLucideScanLine /></template>
          {{ t("login.autoFetch") }}
        </SButton>
        <SButton variant="ghost" size="small" :disabled="loading" @click="openManualCookie">
          <template #icon><IconLucideKeyRound /></template>
          {{ t("login.manualCookie") }}
        </SButton>
      </div>
    </div>
    <template #footer="{ close }">
      <SButton variant="tertiary" class="mx-auto" :disabled="loading" @click="close">
        <template #icon><IconLucideX /></template>
        {{ t("common.cancel") }}
      </SButton>
    </template>
  </SDialog>
  <!-- 验证码登录 -->
  <LoginPhoneDialog
    :open="phoneDialogOpen"
    @update:open="onPhoneDialogOpen"
    @success="emit('update:open', false)"
  />
  <LoginCookieDialog
    :open="cookieDialogOpen"
    @update:open="onCookieDialogOpen"
    @success="emit('update:open', false)"
  />
</template>

<style scoped>
/* 极矮窗口让取消按钮随内容滚动，避免固定页脚截掉二维码。 */
@media (max-height: 300px) {
  :global(:root[data-platform="android"] .s-dialog-auto:has(.login-panel)) {
    overflow-y: auto;
  }

  :global(:root[data-platform="android"] .s-dialog-auto > .s-dialog-body:has(> .login-panel)) {
    flex: none;
  }
}

/* 按弹窗实际内宽切换，旋转时保留同一个扫码面板。 */
@container login (min-width: 380px) {
  .login-panel {
    display: grid;
    grid-template-columns: 11rem minmax(0, 1fr);
    gap: 0.75rem 1.25rem;
    padding-block: 0.25rem;
  }

  .login-qr {
    grid-area: 1 / 1 / 3 / 2;
    margin-top: 0;
    text-align: center;
  }

  .login-brand {
    flex-direction: row;
    justify-content: center;
    overflow-wrap: anywhere;
  }

  .login-brand > div {
    font-size: 1rem;
    line-height: 1.25;
  }

  .login-actions {
    flex-direction: column;
    align-items: stretch;
    padding-top: 0;
  }

  .login-actions > button {
    min-height: 44px;
  }
}
</style>
