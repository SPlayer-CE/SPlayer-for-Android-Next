import { useUserStore } from "@/stores/user";
import { useTogetherStore } from "@/stores/together";
import { useSettingsStore } from "@/stores/settings";
import type { TogetherClipboardInvite } from "@shared/types/together";

const open = ref(false);
const peerId = ref<string>();
const fallbackLink = ref("");
const clipboardInvite = shallowRef<TogetherClipboardInvite | null>(null);

/** 与设置弹窗共用原生 SDialog 方式；播放器各布局共用唯一实例。 */
export const useTogetherDialog = () => ({
  open,
  peerId,
  fallbackLink,
  clipboardInvite,
  show: (peer?: string): void => {
    clipboardInvite.value = null;
    fallbackLink.value = "";
    peerId.value = peer;
    open.value = true;
  },
  showLink: (link: string): void => {
    clipboardInvite.value = null;
    peerId.value = undefined;
    fallbackLink.value = link;
    open.value = true;
  },
  showInvitation: (invite: TogetherClipboardInvite): void => {
    if (invite.invitation?.inviterId === String(useUserStore().profile?.userId)) return;
    fallbackLink.value = "";
    peerId.value = undefined;
    clipboardInvite.value = invite;
    open.value = true;
  },
});

/** 设置里的一起听开关：关闭时不提供任何入口与后台轮询。 */
export const useTogetherEnabled = (): ComputedRef<boolean> => {
  const settings = useSettingsStore();
  return computed(() => settings.system.player.togetherEnabled === true);
};

/** 房间是否进行中（已接管播放且状态有效） */
export const useTogetherActive = (): ComputedRef<boolean> => {
  const together = useTogetherStore();
  return computed(
    () =>
      together.snapshot.playbackOwned === true &&
      !!together.snapshot.roomId &&
      ["waiting", "together", "togetherOwner"].includes(together.snapshot.status),
  );
};
