<script setup lang="ts">
import { useSettingsStore } from "@/stores/settings";
import GlassSwitch from "./GlassSwitch.vue";

export interface SSwitchProps {
  modelValue?: boolean;
  disabled?: boolean;
  /** 是否为圆形（默认圆形，false 为圆角矩形） */
  round?: boolean;
}

const props = withDefaults(defineProps<SSwitchProps>(), {
  modelValue: false,
  disabled: false,
  round: true,
});

const emit = defineEmits<{
  "update:modelValue": [value: boolean];
}>();

const settings = useSettingsStore();
const useLiquidGlass = computed(() => props.round && settings.appearance.advancedEffects);

/**
 * 玻璃开关派发更新后会因 advancedEffects 变化而卸载，指针序列跟随的 click 会落到
 * 新挂载的普通开关上再触发一次切换，表现为「单击无法关闭」。这里在玻璃开关刚切换后的
 * 短窗口内于捕获阶段吞掉该 click。
 */
let suppressClickUntil = 0;

const onGlassUpdate = (value: boolean): void => {
  suppressClickUntil = Date.now() + 350;
  emit("update:modelValue", value);
};

const onClickCapture = (event: MouseEvent): void => {
  if (Date.now() >= suppressClickUntil) return;
  event.preventDefault();
  event.stopPropagation();
};
</script>

<template>
  <div
    class="inline-flex min-h-11 min-w-11 items-center justify-center"
    @click.capture="onClickCapture"
  >
    <GlassSwitch
      v-if="useLiquidGlass"
      :model-value="modelValue"
      :disabled="disabled"
      @update:model-value="onGlassUpdate"
    />
    <SwitchRoot
      v-else
      :model-value="modelValue"
      :disabled="disabled"
      class="group relative inline-flex !h-6 !min-h-6 !w-11 !min-w-11 shrink-0 items-center border-none p-0 cursor-pointer outline-none transition-[background-color] duration-300 disabled:opacity-40 disabled:cursor-not-allowed"
      :class="[
        modelValue
          ? 'bg-primary not-disabled:can-hover:hover:bg-primary/90'
          : 'bg-outline-variant not-disabled:can-hover:hover:bg-outline-variant/80',
        round ? 'rounded-full' : 'rounded-lg',
      ]"
      @update:model-value="emit('update:modelValue', $event)"
    >
      <SwitchThumb
        class="block h-5 w-5 bg-white shadow-sm pointer-events-none transition-[transform,width] duration-300 ease-[cubic-bezier(0.4,0,0.2,1)] group-active:w-6"
        :class="[
          modelValue ? 'translate-x-5 group-active:translate-x-4' : 'translate-x-0.5',
          round ? 'rounded-full' : 'rounded-md',
        ]"
      />
    </SwitchRoot>
  </div>
</template>
