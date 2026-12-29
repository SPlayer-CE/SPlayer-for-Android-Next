<script setup lang="ts">
import type { CSSProperties } from "vue";
import { usePopupZIndex } from "@/composables/useZIndex";
import { useBackClosable } from "@/composables/useAndroidBack";
import { useSettingsStore } from "@/stores/settings";

const settings = useSettingsStore();
const liquidGlassEnabled = computed(() => settings.appearance.advancedEffects);

export interface SDialogProps {
  /** 控制打开状态（v-model:open） */
  open?: boolean;
  /** 是否为模态（阻止外部交互） */
  modal?: boolean;
  /** 标题（无障碍必需，不传则隐藏标题区） */
  title?: string;
  /** 描述文本 */
  description?: string;
  /** 是否显示关闭按钮 */
  closable?: boolean;
  /** 封面主题模式（播放器内使用） */
  cover?: boolean;
  /** 宽度，支持 CSS 值（默认 460px） */
  width?: string;
  maxWidth?: string;
  /** 高度，支持 CSS 值（默认 auto，受 max-h 限制） */
  height?: string;
  /** 距视口顶部偏移 */
  top?: string;
  /** 内容区自定义样式 */
  contentStyle?: string | CSSProperties;
  /** 首次打开时再挂载内容 */
  lazy?: boolean;
  /** 关闭后销毁内容 */
  destroyOnClose?: boolean;
  /** 弹窗内容框附加 class */
  contentClass?: string;
  /** 自定义固定层级 */
  zIndex?: number;
  /** 打开时阻止 Dialog 自动把焦点移到首个可聚焦元素 */
  preventOpenAutoFocus?: boolean;
}

const props = withDefaults(defineProps<SDialogProps>(), {
  modal: true,
  closable: true,
  cover: false,
  width: "460px",
  maxWidth: "var(--dialog-max-width, calc(100vmin - 32px))",
  height: "auto",
  lazy: true,
  destroyOnClose: false,
  preventOpenAutoFocus: false,
});

const DESTROY_DELAY_MS = 180;

const containerStyle = computed(() => ({
  width: props.width,
  maxWidth: props.maxWidth,
  height: props.height === "auto" ? undefined : props.height,
  maxHeight: props.height === "auto" ? "var(--dialog-max-height, 75vmax)" : undefined,
  top: props.top,
}));

const emit = defineEmits<{
  "update:open": [value: boolean];
}>();

const bodyRef = useTemplateRef("bodyRef");
// 键盘弹出后，已聚焦的输入框可能被挤出滚动区。
useResizeObserver(bodyRef, () => {
  const field = document.activeElement;
  if (
    (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) &&
    bodyRef.value?.closest('[data-platform="android"] .s-dialog-auto') &&
    bodyRef.value.contains(field) &&
    bodyRef.value.scrollHeight > bodyRef.value.clientHeight
  ) {
    field.scrollIntoView({ block: "nearest" });
  }
});

const isOpen = ref(props.open ?? false);
const mounted = ref((!props.lazy && !props.destroyOnClose) || isOpen.value);
let destroyTimer: ReturnType<typeof setTimeout> | undefined;

const { zIndex: activeZIndex, onOpenChange } = usePopupZIndex(toRef(props, "zIndex"));

/** 更新内容挂载状态与动态层级 */
const syncMounted = (open: boolean): void => {
  if (destroyTimer) {
    clearTimeout(destroyTimer);
    destroyTimer = undefined;
  }

  onOpenChange(open);

  if (open) {
    mounted.value = true;
    return;
  }

  if (!props.destroyOnClose) return;

  destroyTimer = setTimeout(() => {
    mounted.value = false;
    destroyTimer = undefined;
  }, DESTROY_DELAY_MS);
};

watch(
  () => props.open,
  (val) => {
    if (val !== undefined) isOpen.value = val;
  },
);

watch(isOpen, syncMounted, { immediate: true });

onBeforeUnmount(() => {
  if (destroyTimer) clearTimeout(destroyTimer);
});

const setOpen = (val: boolean): void => {
  isOpen.value = val;
  emit("update:open", val);
};

const handleOpenAutoFocus = (event: Event): void => {
  if (props.preventOpenAutoFocus) {
    event.preventDefault();
  }
};

// Android 返回键关闭：onBack 调 setOpen 并返回 true（消费不重复设 ref）
useBackClosable(isOpen, {
  onBack: () => {
    setOpen(false);
    return true;
  },
});
</script>

<template>
  <DialogRoot :open="isOpen" :modal="modal" @update:open="setOpen">
    <!-- 触发器插槽 -->
    <DialogTrigger v-if="$slots.trigger" as-child>
      <slot name="trigger" />
    </DialogTrigger>

    <DialogPortal v-if="mounted">
      <!-- 遮罩层 -->
      <DialogOverlay
        :style="{ zIndex: activeZIndex }"
        :class="[
          'fixed inset-0 data-[state=open]:animate-overlay-in data-[state=closed]:animate-overlay-out',
          cover ? 'bg-black/50' : liquidGlassEnabled ? 'bg-black/22' : 'bg-black/40',
        ]"
      />
      <DialogContent
        :style="[containerStyle, { zIndex: activeZIndex }]"
        :class="[
          'fixed left-1/2 -translate-x-1/2',
          top ? '' : 'top-1/2 -translate-y-1/2 s-dialog-centered',
          !top && height === 'auto' && 's-dialog-auto',
          'rounded-xl shadow-xl overflow-hidden',
          'flex flex-col',
          top
            ? 'data-[state=open]:animate-dialog-in-top data-[state=closed]:animate-dialog-out-top'
            : 'data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out',
          'focus:outline-none',
          contentClass,
          cover
            ? 'bg-black/55 backdrop-blur-xl backdrop-saturate-160 border border-solid border-white/10 text-cover'
            : liquidGlassEnabled
              ? 'liquid-glass-popup text-on-surface'
              : 'bg-surface-alt border border-solid border-outline-variant/30 text-on-surface',
        ]"
        @open-auto-focus="handleOpenAutoFocus"
      >
        <!-- 标题 + 描述 -->
        <div v-if="title" class="s-dialog-header shrink-0 px-5 pt-4 pb-3 pr-12">
          <DialogTitle class="text-lg font-semibold">{{ title }}</DialogTitle>
          <DialogDescription
            v-if="description"
            :class="['text-xs mt-1', cover ? 'text-cover/50' : 'text-on-surface/50']"
          >
            {{ description }}
          </DialogDescription>
          <DialogDescription v-else class="sr-only">{{ title }}</DialogDescription>
        </div>
        <!-- 无障碍 -->
        <template v-else>
          <DialogTitle class="sr-only">Dialog</DialogTitle>
          <DialogDescription class="sr-only" />
        </template>
        <!-- 内容 -->
        <div
          ref="bodyRef"
          class="s-dialog-body flex-1 min-h-0 overflow-y-auto text-sm"
          :class="[
            height === 'auto' && 'px-5',
            height === 'auto' && !title && 'pt-4',
            height === 'auto' && !$slots.footer && 'pb-4',
          ]"
          :style="contentStyle"
        >
          <slot />
        </div>
        <!-- 底部操作 -->
        <div
          v-if="$slots.footer"
          class="s-dialog-footer shrink-0 px-5 pt-3 pb-4 flex items-center justify-end gap-2"
        >
          <slot name="footer" :close="() => setOpen(false)" />
        </div>
        <!-- 关闭按钮 -->
        <DialogClose v-if="closable" as-child>
          <SButton
            :type="cover ? 'cover' : 'default'"
            variant="ghost"
            size="small"
            circle
            class="absolute top-3 right-3 z-20"
          >
            <template #icon>
              <IconLucideX />
            </template>
          </SButton>
        </DialogClose>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style>
/* DialogPortal 挂在 body 下，按可视区域居中，不跟随 #app 的缩放。 */
:root[data-platform="android"] .s-dialog-centered {
  --dialog-inset-top: max(12px, var(--safe-area-top));
  --dialog-inset-bottom: max(12px, var(--safe-area-bottom));
  --dialog-space: calc(
    var(--android-visual-height, 100vh) - var(--dialog-inset-top) - var(--dialog-inset-bottom)
  );
  top: calc(var(--android-visual-top, 0px) + var(--dialog-inset-top) + var(--dialog-space) / 2);
}

:root[data-platform="android"] .s-dialog-auto {
  --dialog-max-height: min(75vmax, var(--dialog-space));
}

@media (orientation: landscape) {
  :root[data-device="phone"] .s-dialog-centered {
    --dialog-max-width: calc(
      var(--android-visual-width, 100vw) - 2 *
        max(16px, var(--safe-area-left), var(--safe-area-right))
    );
  }
}

/* 横屏输入时给表单至少留出一行，极小窗口允许整层滚动。 */
:root[data-short-viewport] .s-dialog-centered {
  --dialog-inset-top: max(4px, var(--safe-area-top));
  --dialog-inset-bottom: max(4px, env(safe-area-inset-bottom));
}

:root[data-short-viewport] .s-dialog-auto {
  overflow-y: auto;
}

:root[data-short-viewport] .s-dialog-auto > .s-dialog-body {
  min-height: 48px;
}

:root[data-short-viewport] .s-dialog-auto > :is(.s-dialog-header, .s-dialog-footer) {
  padding-block: 6px;
}

:root[data-short-viewport] .s-dialog-auto > .s-button {
  top: 4px;
}
</style>
