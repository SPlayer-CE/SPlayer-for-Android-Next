<script setup lang="ts">
import type { TogetherClipboardInvite, TogetherInvitePreview } from "@shared/types/together";
import { useTogetherDialog } from "@/composables/useTogetherDialog";
import { useTogetherStore } from "@/stores/together";
import { useUserStore } from "@/stores/user";
import { withPicSize } from "@/utils/format/netease";

const props = defineProps<{ invite: TogetherClipboardInvite }>();
const { t } = useI18n();
const dialog = useTogetherDialog();
const together = useTogetherStore();
const user = useUserStore();
const preview = shallowRef<TogetherInvitePreview>();
const loading = ref(false);
const error = ref("");
let generation = 0;
let mounted = true;
const inviter = computed(
  () =>
    preview.value?.inviter || {
      id: props.invite.invitation?.inviterId || "",
      name: props.invite.invitation?.inviterId || "?",
    },
);
const otherRoom = computed(
  () => !!together.snapshot.roomId && together.snapshot.roomId !== props.invite.invitation?.roomId,
);
const errorText = computed(() =>
  error.value ? t(`together.errors.${error.value}`, t("together.errors.offline")) : "",
);

/** 预览只读，不建立房间心跳；换邀请后旧响应直接丢弃。 */
async function load(): Promise<void> {
  if (!mounted || loading.value || preview.value || !props.invite.invitation || !user.profile)
    return;
  const current = ++generation;
  loading.value = true;
  error.value = "";
  try {
    preview.value = await together.previewInvite(props.invite);
  } catch (reason) {
    if (mounted && current === generation)
      error.value = reason instanceof Error ? reason.message : "offline";
  } finally {
    if (mounted && current === generation) loading.value = false;
  }
}

async function accept(): Promise<void> {
  if (
    !props.invite.invitation ||
    together.busy ||
    !user.profile ||
    preview.value?.joinable === false
  )
    return;
  const current = generation;
  error.value = "";
  if (!(await together.connect()) || !mounted || current !== generation) {
    if (mounted && current === generation) error.value = together.error;
    return;
  }
  if (otherRoom.value) {
    error.value = "already-in-room";
    return;
  }
  if (together.snapshot.roomId === props.invite.invitation.roomId) {
    dialog.show();
    return;
  }
  const joined = await together.joinLink(props.invite.invitation);
  if (!mounted || current !== generation) return;
  if (joined) dialog.show();
  else error.value = together.error;
}

watch(
  () => props.invite,
  () => {
    generation++;
    loading.value = false;
    preview.value = undefined;
    void load();
  },
);
onMounted(load);
onBeforeUnmount(() => {
  mounted = false;
  generation++;
});
</script>

<template>
  <div class="flex flex-1 min-h-0 flex-col gap-5 pt-4">
    <div class="flex flex-col items-center text-center gap-4">
      <div class="flex items-center gap-5">
        <TogetherAvatar
          :src="user.profile?.avatarUrl"
          :name="user.profile?.nickname || '?'"
          class="size-16!"
          :image-size="160"
        />
        <IconLucideHeadphones class="size-6 text-on-surface-variant" />
        <TogetherAvatar
          :src="inviter.avatar"
          :name="inviter.name"
          class="size-16!"
          :image-size="160"
        />
      </div>
      <h2 class="text-base font-medium break-words">
        {{ t("together.previewFrom", { name: inviter.name }) }}
      </h2>
      <p class="text-sm text-on-surface-variant">{{ t("together.shareText") }}</p>
    </div>
    <SCard class="p-4">
      <p class="text-xs text-on-surface-variant mb-3">{{ t("together.invitationSong") }}</p>
      <div v-if="preview?.song" class="flex items-center gap-3 min-w-0">
        <img
          v-if="preview.song.cover"
          :src="withPicSize(preview.song.cover, 120)"
          class="size-12 rounded-lg object-cover shrink-0"
          alt=""
          decoding="async"
          referrerpolicy="no-referrer"
        />
        <div class="min-w-0">
          <p class="truncate text-sm">{{ preview.song.name }}</p>
          <p class="truncate text-xs text-on-surface-variant mt-1">{{ preview.song.artists }}</p>
        </div>
      </div>
      <p v-else class="text-sm text-on-surface-variant" role="status">
        {{ t(loading ? "together.previewLoading" : "together.noInvitationSong") }}
      </p>
    </SCard>
    <p v-if="preview?.joinable === false" class="text-sm text-on-surface-variant" role="status">
      {{ preview.hint || t("together.inviteExpired") }}
    </p>
    <p v-else-if="!user.profile" class="text-sm text-on-surface-variant" role="status">
      {{ t("together.login") }}
    </p>
    <p v-else-if="otherRoom" class="text-sm text-on-surface-variant" role="status">
      {{ t("together.errors.already-in-room") }}
    </p>
    <p v-if="errorText" class="text-xs text-error" role="status">{{ errorText }}</p>
    <div class="mt-auto flex flex-col gap-2">
      <SButton v-if="otherRoom" type="primary" :disabled="together.busy" @click="dialog.show()">
        {{ t("together.viewCurrentRoom") }}
      </SButton>
      <SButton
        v-else
        type="primary"
        :loading="together.busy"
        :disabled="!user.profile || preview?.joinable === false"
        @click="accept"
      >
        {{ t("together.accept") }}
      </SButton>
      <SButton v-if="errorText && user.profile" variant="text" :loading="loading" @click="load">
        {{ t("together.retry") }}
      </SButton>
      <SButton variant="secondary" :disabled="together.busy" @click="dialog.open.value = false">
        {{ t("common.cancel") }}
      </SButton>
    </div>
  </div>
</template>
