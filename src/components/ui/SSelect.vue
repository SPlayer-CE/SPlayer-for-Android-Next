<script setup lang="ts">
import type { StyleValue } from "vue";
import { usePopupZIndex } from "@/composables/useZIndex";
import { useBackClosable } from "@/composables/useAndroidBack";

export interface SSelectOption {
  value: string | number | boolean;
  label: string;
  /** 下拉选项分组标题，未提供时保持原有平铺布局。 */
  group?: string;
  /** 单条选项的内联样式 */
  style?: StyleValue;
}

export interface SSelectProps {
  modelValue?: string | number | boolean;
  options?: SSelectOption[];
  disabled?: boolean;
  placeholder?: string;
  /** 全圆角胶囊形 */
  round?: boolean;
}

const props = withDefaults(defineProps<SSelectProps>(), {
  options: () => [],
  disabled: false,
  placeholder: "",
  round: false,
});

const emit = defineEmits<{
  "update:modelValue": [value: string | number | boolean];
}>();

const { zIndex, onOpenChange } = usePopupZIndex();
const isOpen = ref(false);

const handleOpenChange = (open: boolean): void => {
  isOpen.value = open;
  onOpenChange(open);
};

// Android 物理返回键先收起下拉选择框，不直接关闭外层弹窗或页面
useBackClosable(isOpen, {
  onBack: () => {
    handleOpenChange(false);
    return true;
  },
});

const selectedLabel = computed(
  () => props.options.find((o) => o.value === props.modelValue)?.label ?? props.placeholder,
);

const groups = computed(() => {
  const result: { label: string; items: SSelectOption[] }[] = [];
  for (const option of props.options) {
    const label = option.group || "";
    const last = result[result.length - 1];
    if (last && last.label === label) last.items.push(option);
    else result.push({ label, items: [option] });
  }
  return result;
});

const handleChange = (val: string) => {
  const opt = props.options.find((o) => String(o.value) === val);
  emit("update:modelValue", opt?.value ?? val);
};
</script>

<template>
  <SelectRoot
    :open="isOpen"
    :model-value="String(modelValue)"
    :disabled="disabled"
    @update:model-value="handleChange"
    @update:open="handleOpenChange"
  >
    <SelectTrigger
      class="s-select-trigger group flex w-full items-center justify-between gap-2 h-8.5 px-3 text-sm text-on-surface bg-field border border-solid border-on-surface/20 cursor-pointer outline-none focus-visible:outline-none transition-[border-color,box-shadow,opacity] duration-250 not-disabled:can-hover:hover:border-on-surface/50 data-[state=open]:border-primary data-[state=open]:ring-2 data-[state=open]:ring-primary/25 disabled:opacity-50 disabled:cursor-not-allowed overflow-hidden"
      :class="round ? 'rounded-full' : 'rounded-lg'"
    >
      <SelectValue class="min-w-0 truncate">
        <span class="truncate">{{ selectedLabel }}</span>
      </SelectValue>
      <SelectIcon as-child>
        <IconLucideChevronDown
          class="size-3.5 text-on-surface-variant/50 shrink-0 transition-transform duration-200 group-data-[state=open]:rotate-180"
        />
      </SelectIcon>
    </SelectTrigger>

    <SelectPortal>
      <SelectContent
        position="popper"
        :side-offset="4"
        :collision-padding="12"
        :style="{ zIndex }"
        class="max-h-60 w-[var(--reka-select-trigger-width)] overflow-hidden rounded-xl bg-surface-bright shadow-lg data-[state=open]:animate-select-in data-[state=closed]:animate-select-out"
      >
        <SelectViewport class="p-1">
          <SelectGroup v-for="(group, index) in groups" :key="index">
            <SelectLabel v-if="group.label" class="px-3 pt-2 pb-1 text-xs text-on-surface-variant">
              {{ group.label }}
            </SelectLabel>
            <SelectItem
              v-for="opt in group.items"
              :key="String(opt.value)"
              :value="String(opt.value)"
              :title="opt.label"
              :style="opt.style"
              class="relative flex items-center h-8.5 px-3 pr-8 text-sm rounded-md cursor-pointer outline-none focus-visible:outline-none transition-[background-color,color] duration-200 data-[highlighted]:bg-on-surface/8"
              :class="opt.value === modelValue ? 'text-primary' : 'text-on-surface'"
            >
              <SelectItemText class="truncate">{{ opt.label }}</SelectItemText>
              <SelectItemIndicator class="absolute right-2">
                <IconLucideCheck class="size-3.5 text-primary" />
              </SelectItemIndicator>
            </SelectItem>
          </SelectGroup>
        </SelectViewport>
      </SelectContent>
    </SelectPortal>
  </SelectRoot>
</template>
