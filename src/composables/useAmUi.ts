import { computed, type ComputedRef } from "vue";
import { isAndroid } from "@/services/bridge";
import { useSettingsStore } from "@/stores/settings";

/**
 * 是否启用 AM（仿 Apple Music）移动端界面
 * @returns 响应式启用状态
 */
export const useAmUi = (): ComputedRef<boolean> => {
  const settings = useSettingsStore();
  return computed(() => isAndroid && settings.appearance.mobileUiStyle === "am");
};
