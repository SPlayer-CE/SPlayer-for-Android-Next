<script setup lang="ts">
import { useStatusStore } from "@/stores/status";
import { useMediaStore } from "@/stores/media";
import { useSettingsStore } from "@/stores/settings";
import { useThemeStore } from "@/stores/theme";
import { useOrpheusProtocol } from "@/composables/useOrpheusProtocol";
import { useExternalFileHandler } from "@/composables/useExternalFileHandler";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { useSettingsDialog } from "@/settings/useSettingsDialog";
import { useMobileSidebar } from "@/composables/useMobileSidebar";
import { useBackClosable } from "@/composables/useAndroidBack";
import MobileFloatingNav from "@/components/layout/MobileFloatingNav.vue";
import MobileQueueOverlay from "@/components/player/MobileQueueOverlay.vue";
import LanSyncReceiver from "@/components/layout/LanSyncReceiver.vue";
import LanRoleChooser from "@/components/layout/LanRoleChooser.vue";
import bridge, { isAndroidPreview } from "@/services/bridge";
import {
  getLanSyncHostIp,
  isLanRoleChosen,
  markLanRoleChosen,
  onLanSyncRoleChanged,
  setLanSyncHostIp as setLanSyncRoleHostIp,
} from "@/composables/useLanSyncRole";

const route = useRoute();
const status = useStatusStore();
const settings = useSettingsStore();
const themeStore = useThemeStore();

// 接入 orpheus 协议唤起与外部音频文件播放
useOrpheusProtocol();
useExternalFileHandler();

// 作为从设备加入主机：hostIp 非空时显示接收浮窗
const syncHostIp = ref<string>("");
const syncReceiverBadgeHidden = ref(false);
const setSyncHostIp = (ip: string): void => {
  setLanSyncRoleHostIp(ip);
  syncHostIp.value = getLanSyncHostIp();
  // 切换主机 / 重新加入时重新显示同步徽章；离开主机时也顺带复位隐藏态。
  syncReceiverBadgeHidden.value = false;
};
syncHostIp.value = getLanSyncHostIp();
const stopLanSyncRoleWatch = onLanSyncRoleChanged((hostIp) => {
  syncHostIp.value = hostIp;
  if (hostIp) syncReceiverBadgeHidden.value = false;
});
onUnmounted(stopLanSyncRoleWatch);

// 暴露给全局，便于设置面板触发"作为从设备加入"
declare global {
  interface Window {
    splayerJoinLanHost?: (ip: string) => void;
    splayerLeaveLanHost?: () => void;
  }
}
window.splayerJoinLanHost = (ip: string): void => setSyncHostIp(ip.trim());
window.splayerLeaveLanHost = (): void => setSyncHostIp("");
const hideLanSyncReceiverBadge = (): void => {
  syncReceiverBadgeHidden.value = true;
};

// 局域网页面流转：浏览器打开主机服务页面时，手动选择以从设备 / 主设备进入（每会话一次）
const showRoleChooser = ref(isAndroidPreview && !isLanRoleChosen());
const chooseLanRole = (role: "receiver" | "host"): void => {
  // 从设备：在当前用户手势内解锁音频元素，规避浏览器自动播放拦截
  if (role === "receiver") bridge.player.unlockAudio();
  // 从设备：同步当前主机（页面来源即主机 IP）；主设备：独立控制，不进入同步
  setSyncHostIp(role === "receiver" ? window.location.hostname : "");
  markLanRoleChosen();
  showRoleChooser.value = false;
};

/** 有歌曲信息时显示播放栏 */
const showPlayerBar = computed(() => !!useMediaStore().track);
const { isPlayerExpanded } = storeToRefs(status);
const { appearance } = settings;
const liquidGlassEnabled = computed(() => settings.appearance.advancedEffects);
const { usePcLayout, useMobileLayout, isPadLayout, isPhoneLayout } = useResponsiveLayout();
const { open: settingsOpen } = useSettingsDialog();
const { open: mobileSidebarOpen, hide: closeMobileSidebar } = useMobileSidebar();
useBackClosable(mobileSidebarOpen);

// 路由切换、全屏播放器或设置弹窗打开时收起抽屉
watch(() => route.fullPath, closeMobileSidebar);
watch([isPlayerExpanded, settingsOpen], ([expanded, settings]) => {
  if (expanded || settings) closeMobileSidebar();
});

/** 悬浮底栏显隐：仅移动端竖屏布局、且无全屏歌曲 / 设置弹窗 / 队列浮层时显示 */
const showFloatingNav = computed(
  () =>
    useMobileLayout.value &&
    !isPlayerExpanded.value &&
    !settingsOpen.value &&
    !status.mobileQueueOpen,
);

/** 路由切换动效 */
const routeTransitionName = computed(() => {
  const transition = appearance.routeTransition;
  if (transition === "none") return "";
  if (useMobileLayout.value && transition === "slide") return "route-fade";
  return `route-${transition}`;
});

/** 路由 key */
const routeKey = computed(() => {
  const hasParam = route.matched.some((m) => m.path.includes(":"));
  return hasParam ? route.path : (route.matched[1]?.path ?? route.path);
});

/** 需要受控缓存的页面组件白名单 */
const cachedViews = [
  "Home",
  "Library",
  "Liked",
  "History",
  "Download",
  "Daily",
  "Favorites",
  "Cloud",
  "LocalList",
  "Folders",
  "SearchPage",
  "Stats",
  "StreamingIndex",
];

const mainContainerRef = shallowRef<HTMLElement | null>(null);
const mainScrollMap = new Map<string, number>();

// 路由离开前记录滚动位置
watch(
  () => route.fullPath,
  (_newPath, oldPath) => {
    if (oldPath && mainContainerRef.value) {
      mainScrollMap.set(oldPath, mainContainerRef.value.scrollTop);
    }
  },
);

// 路由切换完成后恢复滚动位置
const handleAfterEnter = (): void => {
  if (!mainContainerRef.value) return;
  const saved = mainScrollMap.get(route.fullPath) ?? 0;
  mainContainerRef.value.scrollTop = saved;
};

/** 侧边栏样式 */
const sidebarClass = computed(() => {
  const classes: string[] = [];
  if (appearance.layoutMode === "floating") {
    classes.push("ml-3 mt-3 mb-3 rounded-xl border border-solid border-primary/10");
    classes.push(liquidGlassEnabled.value ? "liquid-glass-popup" : "bg-surface-panel");
  } else {
    classes.push("border-r border-r-solid border-r-primary/10");
    classes.push(liquidGlassEnabled.value ? "liquid-glass-pc-sidebar" : "bg-surface-panel");
    if (showPlayerBar.value && appearance.layoutMode === "default") classes.push("mb-20");
  }
  return classes.join(" ");
});

/**
 * 主内容区底部 padding：为浮岛 + 底栏 + 安全区让出空间。
 * 仅对随 main 滚动的页面生效；全高独立滚动页面（h-full）由内部列表自行留白，避免底部出现空色块。
 */
const mainPaddingClass = computed(() => {
  if (!useMobileLayout.value) {
    return showPlayerBar.value && appearance.layoutMode !== "floating" ? "main-pad-pc" : "";
  }
  if (!showPlayerBar.value) return "main-pad-mobile-nav";
  return "main-pad-mobile-player";
});

/** 外层播放条样式 */
const playerBarWrapperClass = computed(() => {
  if (useMobileLayout.value) {
    return "fixed z-50 left-0 right-0 pointer-events-none";
  }
  const base = "fixed bottom-0 z-50 transition-[left] duration-300 pointer-events-none";
  const collapsed = appearance.sidebarCollapsed;
  switch (appearance.layoutMode) {
    case "sidebar-full":
      return `${base} ${collapsed ? "left-16" : "left-60"} right-0`;
    case "floating":
      return `${base} ${collapsed ? "left-[76px]" : "left-[252px]"} right-0 px-4 pb-6`;
    default:
      return `${base} left-0 right-0`;
  }
});

/** 移动端播放栏动态 bottom：底栏总高 + 播放栏间距 = 72 + 8 + safe-bottom = 80px + safe-bottom */
const mobilePlayerBarStyle = computed(() => {
  if (!useMobileLayout.value) return {};
  return {
    bottom: "calc(var(--phone-nav-total-height) + var(--phone-player-gap))",
    transform: "translateY(var(--android-keyboard-offset, 0px))",
  };
});

/** 内层播放条样式 */
const playerBarInnerClass = computed(() => {
  // 禁用底部播放栏交互
  const base = isPlayerExpanded.value ? "pointer-events-none" : "pointer-events-auto";
  if (useMobileLayout.value) {
    return `${base}`;
  }
  switch (appearance.layoutMode) {
    case "floating":
      return liquidGlassEnabled.value
        ? `${base} mx-auto max-w-4xl rounded-full shadow-xl liquid-glass-pc-floating-bar`
        : `${base} mx-auto max-w-4xl glass-panel rounded-full shadow-xl border border-solid border-primary/10`;
    default:
      return liquidGlassEnabled.value
        ? `${base} h-20 liquid-glass-pc-bar`
        : `${base} h-20 bg-surface-panel border-t border-t-solid border-t-primary/10`;
  }
});

/** 平板 / 桌面玻璃播放条叠加当前封面主色氛围 */
const pcPlayerBarStyle = computed(() => {
  if (useMobileLayout.value || !liquidGlassEnabled.value) return undefined;
  const coverHex = themeStore.coverColor;
  if (!coverHex) return undefined;
  return {
    backgroundImage: `linear-gradient(100deg, ${coverHex}24 0%, ${coverHex}0a 45%, transparent 100%)`,
  };
});

watch(isPlayerExpanded, (expanded) => {
  if (expanded) return;
  nextTick(() => {
    const root = document.getElementById("main");
    if (!root) return;
    root.style.transition = "";
    root.style.transform = "";
    root.style.opacity = "";
    root.style.willChange = "";
  });
});
</script>

<template>
  <!-- 主界面 -->
  <div
    id="main"
    :style="{ height: 'var(--page-zoom-100dvh, 100dvh)' }"
    class="flex bg-app text-on-surface transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.4,0,0.2,1)] origin-center overflow-hidden"
    :class="[
      isPadLayout ? 'pad-layout' : '',
      isPhoneLayout ? 'phone-layout' : '',
      showPlayerBar ? 'show-player' : '',
      isPlayerExpanded ? 'show-full-player opacity-0 scale-90' : '',
    ]"
  >
    <!-- 侧边栏（PC / Android 平板显示） -->
    <aside
      v-if="usePcLayout"
      class="shrink-0 overflow-y-auto z-10 transition-[width,margin] duration-300"
      :class="[appearance.sidebarCollapsed ? 'w-16' : 'w-60', sidebarClass]"
    >
      <SideBar />
    </aside>

    <!-- 手机：悬浮圆角导航面板（替代全高贴边侧边栏） -->
    <template v-if="useMobileLayout">
      <Transition name="fade">
        <div
          v-if="mobileSidebarOpen"
          class="fixed inset-0 z-60"
          :class="liquidGlassEnabled ? 'bg-black/22' : 'bg-black/40'"
          @click="closeMobileSidebar"
        />
      </Transition>
      <Transition name="mobile-menu-pop">
        <aside
          v-if="mobileSidebarOpen"
          class="fixed left-3 z-70 w-[min(320px,calc(var(--page-zoom-100vw,100vw)-24px))] rounded-[20px] overflow-hidden flex flex-col origin-top-left"
          :class="
            liquidGlassEnabled
              ? 'liquid-glass-popup'
              : 'bg-surface-bright border border-solid border-outline-variant/20 shadow-2xl'
          "
          :style="{
            top: 'calc(env(safe-area-inset-top, 0px) + 64px)',
            maxHeight:
              'calc(var(--page-zoom-100dvh, 100dvh) - env(safe-area-inset-top, 0px) - 96px)',
          }"
        >
          <SideBar class="min-h-0 flex-1" />
        </aside>
      </Transition>
    </template>

    <!-- 右侧主区域 -->
    <div class="flex-1 flex flex-col min-w-0">
      <!-- 顶部导航 -->
      <header class="min-h-16 shrink-0 flex items-center px-3 pt-[env(safe-area-inset-top,0px)]">
        <NavHeader />
      </header>

      <!-- 主内容区（padding-bottom 为底栏/浮岛/安全区让出空间） -->
      <main
        ref="mainContainerRef"
        class="flex-1 overflow-y-auto overflow-x-hidden"
        :class="mainPaddingClass"
      >
        <RouterView v-slot="{ Component }">
          <Transition :name="routeTransitionName" mode="out-in" @after-enter="handleAfterEnter">
            <KeepAlive :max="10" :include="cachedViews">
              <component :is="Component" :key="routeKey" />
            </KeepAlive>
          </Transition>
        </RouterView>
      </main>
    </div>
  </div>

  <!-- 底部播放栏 -->
  <Transition
    enter-active-class="transition-transform duration-300 ease-out"
    leave-active-class="transition-transform duration-300 ease-in"
    enter-from-class="translate-y-full"
    leave-to-class="translate-y-full"
  >
    <div v-if="showPlayerBar" :class="playerBarWrapperClass" :style="mobilePlayerBarStyle">
      <footer :class="playerBarInnerClass" :style="pcPlayerBarStyle">
        <PlayerBar />
      </footer>
    </div>
  </Transition>

  <!-- Vue 悬浮底栏（替代原生液态玻璃底栏） -->
  <MobileFloatingNav v-if="showFloatingNav" />

  <!-- 局域网页面流转角色选择：浏览器预览模式首次打开时弹出 -->
  <LanRoleChooser v-if="showRoleChooser" @choose="chooseLanRole" />

  <!-- 从设备协同接收浮窗：仅作为从设备时显示 -->
  <LanSyncReceiver
    v-if="syncHostIp"
    v-show="!syncReceiverBadgeHidden"
    :host-ip="syncHostIp"
    @close="hideLanSyncReceiverBadge"
  />

  <!-- Toast -->
  <SToast :max="1" />
  <!-- 性能监视器 -->
  <SPerformanceMonitor v-if="appearance.showPerformanceMonitor" />
  <!-- Dialog -->
  <SDialogProvider />
  <!-- 全屏播放器 -->
  <FullPlayer />
  <!-- 移动端独立播放队列浮层 -->
  <MobileQueueOverlay v-if="useMobileLayout" />
  <!-- 全局设置 -->
  <SettingsDialog />
  <!-- 更新弹窗 -->
  <UpdateDialog />
  <!-- 评论弹窗 -->
  <MusicCommentsDialog />
</template>

<style scoped>
.main-pad-pc:not(:has(> .h-full)) {
  padding-bottom: 80px;
}
.main-pad-mobile-nav:not(:has(> .h-full)) {
  padding-bottom: calc(var(--phone-nav-total-height) + 8px);
}
.main-pad-mobile-player:not(:has(> .h-full)) {
  padding-bottom: calc(
    var(--phone-nav-total-height) + var(--phone-player-height) + var(--phone-player-gap) +
      var(--phone-content-gap)
  );
}
.liquid-glass-pc-sidebar {
  background-color: rgb(var(--s-surface-panel) / 0.56);
  backdrop-filter: blur(20px) saturate(1.75);
  -webkit-backdrop-filter: blur(20px) saturate(1.75);
  border-right-color: transparent;
}
.liquid-glass-pc-bar {
  background-color: rgb(var(--s-surface-panel) / 0.5);
  backdrop-filter: blur(20px) saturate(1.8);
  -webkit-backdrop-filter: blur(20px) saturate(1.8);
}
.liquid-glass-pc-floating-bar {
  background-color: rgb(var(--s-surface-panel) / 0.5);
  backdrop-filter: blur(20px) saturate(1.8);
  -webkit-backdrop-filter: blur(20px) saturate(1.8);
  box-shadow: 0 8px 28px rgb(0 0 0 / 0.26);
}
.mobile-menu-pop-enter-active {
  transition:
    transform 0.28s cubic-bezier(0.22, 1, 0.36, 1),
    opacity 0.2s ease-out;
}
.mobile-menu-pop-leave-active {
  transition:
    transform 0.18s cubic-bezier(0.4, 0, 1, 1),
    opacity 0.16s ease-in;
}
.mobile-menu-pop-enter-from,
.mobile-menu-pop-leave-to {
  opacity: 0;
  transform: translateY(-8px) scale(0.92);
}
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.24s ease;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>
