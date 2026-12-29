<script setup lang="ts">
import type { SSelectOption } from "./SSelect.vue";
import { usePopupZIndex } from "@/composables/useZIndex";
import { useBackClosable } from "@/composables/useAndroidBack";

export interface SPopselectProps {
  modelValue?: string | number | boolean;
  options?: SSelectOption[];
  disabled?: boolean;
  /** 弹出位置 */
  side?: "top" | "right" | "bottom" | "left";
  /** 对齐方式 */
  align?: "start" | "center" | "end";
  /** 与触发元素的距离（px） */
  sideOffset?: number;
  /** 封面主题模式 */
  cover?: boolean;
  /** 面板最小宽度（px），默认 120 */
  minWidth?: number;
  /** 面板内容区附加 class */
  contentClass?: string;
}

const props = withDefaults(defineProps<SPopselectProps>(), {
  // 显式声明 default 防止 Vue 因类型含 boolean 将缺省/undefined 的 modelValue 强转为 false
  modelValue: undefined,
  options: () => [],
  disabled: false,
  side: "bottom",
  align: "center",
  sideOffset: 6,
  cover: false,
  minWidth: 120,
  contentClass: "",
});

const emit = defineEmits<{
  "update:modelValue": [value: string | number | boolean];
  "update:open": [value: boolean];
}>();

const { zIndex, onOpenChange } = usePopupZIndex();
const isOpen = ref(false);

const handleOpenChange = (open: boolean): void => {
  isOpen.value = open;
  onOpenChange(open);
  emit("update:open", open);
};

// Android 物理返回键先收起下拉选单，不直接关闭外层全屏播放器
useBackClosable(isOpen, {
  onBack: () => {
    handleOpenChange(false);
    return true;
  },
});

const selectedOption = computed(() => props.options.find((o) => o.value === props.modelValue));

const handleChange = (val: string): void => {
  const opt = props.options.find((o) => String(o.value) === val);
  emit("update:modelValue", opt?.value ?? val);
};

// 弹层打开状态下若被父组件卸载（如切到不支持切音质的歌曲），补发关闭事件避免外部状态卡死
onBeforeUnmount(() => {
  if (isOpen.value) {
    isOpen.value = false;
    onOpenChange(false);
    emit("update:open", false);
  }
});
</script>

<template>
  <SelectRoot
    :open="isOpen"
    :model-value="modelValue == null ? '' : String(modelValue)"
    :disabled="disabled"
    @update:model-value="handleChange"
    @update:open="handleOpenChange"
  >
    <SelectTrigger as-child :disabled="disabled">
      <slot name="trigger" :selected="selectedOption">
        <span class="inline-flex items-center text-sm text-on-surface-variant cursor-pointer">
          {{ selectedOption?.label ?? "" }}
        </span>
      </slot>
    </SelectTrigger>

    <SelectPortal>
      <SelectContent
        position="popper"
        :side="side"
        :align="align"
        :side-offset="sideOffset"
        :collision-padding="12"
        :style="{ minWidth: `${minWidth}px`, zIndex }"
        :class="[
          'flex flex-col max-h-[var(--reka-select-content-available-height)] overflow-hidden rounded-lg shadow-lg text-sm data-[state=open]:animate-popover-in data-[state=closed]:animate-popover-out',
          cover
            ? 'bg-black/55 backdrop-blur-xl backdrop-saturate-160 border border-solid border-white/10'
            : 'bg-surface-bright',
          contentClass,
        ]"
      >
        <slot name="header" />
        <SelectViewport class="min-h-0 flex-1 overflow-y-auto p-1 max-h-60">
          <SelectItem
            v-for="opt in options"
            :key="String(opt.value)"
            :value="String(opt.value)"
            :title="opt.label"
            :class="[
              'relative flex items-center h-8 px-2.5 pr-7 rounded-md cursor-pointer outline-none focus-visible:outline-none transition-colors duration-200',
              cover ? 'data-[highlighted]:bg-white/10' : 'data-[highlighted]:bg-on-surface/8',
              opt.value === modelValue
                ? cover
                  ? 'text-cover'
                  : 'text-primary'
                : cover
                  ? 'text-cover/80'
                  : 'text-on-surface',
            ]"
          >
            <SelectItemText class="flex-1 truncate">{{ opt.label }}</SelectItemText>
            <SelectItemIndicator class="absolute right-2">
              <IconLucideCheck class="size-3.5" :class="cover ? 'text-cover' : 'text-primary'" />
            </SelectItemIndicator>
          </SelectItem>
        </SelectViewport>
      </SelectContent>
    </SelectPortal>
  </SelectRoot>
</template>
