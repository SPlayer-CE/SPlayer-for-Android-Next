<script setup lang="ts">
import { useTogetherDialog } from "@/composables/useTogetherDialog";
import { useTogetherStore } from "@/stores/together";

const { t } = useI18n();
const dialog = useTogetherDialog();
const together = useTogetherStore();
watch(dialog.open, (open) => {
  if (open && !dialog.clipboardInvite.value && !dialog.fallbackLink.value && !together.busy)
    void together.connect();
  if (!open) dialog.clipboardInvite.value = null;
});
</script>

<template>
  <SDialog
    v-model:open="dialog.open.value"
    :title="t(dialog.clipboardInvite.value ? 'together.previewTitle' : 'together.title')"
    width="min(480px, 94vw)"
    height="min(620px, 85vh)"
    destroy-on-close
    :content-style="{ display: 'flex', padding: '0 20px 20px', overflow: 'hidden' }"
  >
    <TogetherInvitePanel
      v-if="dialog.clipboardInvite.value"
      :invite="dialog.clipboardInvite.value"
    />
    <TogetherRoomPanel v-else :peer-id="dialog.peerId.value" />
  </SDialog>
</template>
