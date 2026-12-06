import type { SettingCategory } from "@/types/settings-schema";
import PlatformAccount from "@/components/settings/custom/PlatformAccount.vue";
import IconLucideSettings from "~icons/lucide/settings";
import bridge from "@/services/bridge";
import { toast } from "@/composables/useToast";
import i18n from "@/i18n";

/**
 * 导出最近日志：收集 logcat 后走系统分享。
 * 成功时提示文件名，失败提示重试。
 */
const exportRecentLogs = async (): Promise<void> => {
  try {
    const result = await bridge.android.exportRecentLogs();
    if (result.cancelled) return;
    toast.success(i18n.global.t("settings.exportRecentLogs.done", { name: result.name }));
  } catch (error) {
    console.warn("[settings] export recent logs failed", error);
    toast.error(i18n.global.t("settings.exportRecentLogs.failed"));
  }
};

const otherCategory: SettingCategory = {
  id: "other",
  icon: IconLucideSettings,
  sections: [
    {
      id: "platformLogin",
      platform: "desktop",
      tag: { text: "Beta" },
      items: [
        {
          key: "qmAccount",
          type: "custom",
          component: PlatformAccount,
          componentProps: { platform: "qqmusic" },
          fullWidth: true,
          keywords: [
            "settings.platformLogin.title",
            "settings.platformLogin.desc",
            "settings.platformLogin.loginWeb",
            "settings.platformLogin.manualCookie",
          ],
        },
        {
          key: "kgAccount",
          type: "custom",
          component: PlatformAccount,
          componentProps: { platform: "kugou" },
          fullWidth: true,
          keywords: [
            "settings.platformLogin.title",
            "settings.platformLogin.desc",
            "settings.platformLogin.loginQr",
            "settings.platformLogin.manualCookie",
          ],
        },
      ],
    },
    {
      id: "platformConfig",
      platform: "desktop",
      tag: { text: "Beta" },
      items: [
        {
          key: "kugouLoginVersion",
          type: "select",
          binding: { store: "settings", path: "system.system.kugouLoginVersion" },
          options: [
            { value: "standard", labelKey: "settings.kugouLoginVersion.standard" },
            { value: "concept", labelKey: "settings.kugouLoginVersion.concept" },
          ],
          defaultValue: "standard",
          confirm: {
            titleKey: "settings.confirm.kugouLoginVersionTitle",
            contentKey: "settings.confirm.kugouLoginVersionContent",
            type: "warning",
          },
        },
      ],
    },
    {
      id: "preset",
      items: [
        {
          key: "fuckDjMode",
          type: "switch",
          binding: { store: "settings", path: "preset.fuckDjMode" },
          defaultValue: false,
        },
        {
          key: "uncensorProfanity",
          type: "switch",
          binding: { store: "settings", path: "preset.uncensorProfanity" },
          defaultValue: false,
        },
        {
          key: "hideVipTag",
          type: "switch",
          binding: { store: "settings", path: "preset.hideVipTag" },
          defaultValue: false,
        },
        {
          key: "hideQualityTag",
          type: "switch",
          binding: { store: "settings", path: "preset.hideQualityTag" },
          defaultValue: false,
        },
        {
          key: "showSubtitle",
          type: "switch",
          binding: { store: "settings", path: "preset.showSubtitle" },
          defaultValue: true,
        },
      ],
    },
    {
      id: "diagnostics",
      platform: "android",
      items: [
        {
          key: "exportRecentLogs",
          type: "button",
          action: () => {
            void exportRecentLogs();
          },
        },
      ],
    },
  ],
};

export default otherCategory;
