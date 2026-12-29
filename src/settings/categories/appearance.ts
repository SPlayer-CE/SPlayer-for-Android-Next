import type { SettingCategory } from "@/types/settings-schema";
import { defineComponent, h } from "vue";
import { useSettingsStore } from "@/stores/settings";
import { useThemeStore } from "@/stores/theme";
import { useUserStore } from "@/stores/user";
import FontConfig from "@/components/settings/custom/FontConfig.vue";
import BackgroundImagePicker from "@/components/settings/custom/BackgroundImagePicker.vue";
import SidebarCustomizeConfig from "@/components/settings/custom/SidebarCustomizeConfig.vue";

// 内联 Lucide palette 图标，避免在未加载 unplugin-icons 插件的测试环境中无法解析 ~icons 虚拟模块
const IconLucidePalette = defineComponent({
  name: "IconLucidePalette",
  render: () =>
    h(
      "svg",
      {
        xmlns: "http://www.w3.org/2000/svg",
        viewBox: "0 0 24 24",
        width: "1em",
        height: "1em",
      },
      [
        h(
          "g",
          {
            fill: "none",
            stroke: "currentColor",
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
            "stroke-width": "2",
          },
          [
            h("path", {
              d: "M12 22a1 1 0 0 1 0-20a10 9 0 0 1 10 9a5 5 0 0 1-5 5h-2.25a1.75 1.75 0 0 0-1.4 2.8l.3.4a1.75 1.75 0 0 1-1.4 2.8z",
            }),
            h("circle", { cx: "13.5", cy: "6.5", r: ".5", fill: "currentColor" }),
            h("circle", { cx: "17.5", cy: "10.5", r: ".5", fill: "currentColor" }),
            h("circle", { cx: "6.5", cy: "12.5", r: ".5", fill: "currentColor" }),
            h("circle", { cx: "8.5", cy: "7.5", r: ".5", fill: "currentColor" }),
          ],
        ),
      ],
    ),
});

const appearanceCategory: SettingCategory = {
  id: "appearance",
  icon: IconLucidePalette,
  sections: [
    {
      id: "theme",
      items: [
        {
          key: "themeMode",
          type: "select",
          binding: { store: "theme", path: "mode" },
          options: [
            { value: "light", labelKey: "settings.themeMode.light" },
            { value: "dark", labelKey: "settings.themeMode.dark" },
            { value: "system", labelKey: "settings.themeMode.system" },
          ],
          defaultValue: "system",
          // 图片背景下强制暗色，禁用此开关
          disabled: () => useThemeStore().appearanceStyle === "image",
        },
        {
          key: "themeSource",
          type: "select",
          binding: { store: "theme", path: "source" },
          options: [
            { value: "default", labelKey: "settings.themeSource.default" },
            { value: "custom", labelKey: "settings.themeSource.custom" },
            { value: "cover", labelKey: "settings.themeSource.cover" },
            { value: "solid", labelKey: "settings.themeSource.solid" },
          ],
          defaultValue: "default",
          childrenCondition: () => useThemeStore().source === "custom",
          hideChildren: true,
          children: [
            {
              key: "customColor",
              type: "color",
              binding: { store: "theme", path: "customColor" },
              defaultValue: "#fe7971",
              showAlpha: false,
              colorFormat: "hex",
            },
          ],
        },
        {
          key: "globalTint",
          type: "switch",
          binding: { store: "theme", path: "globalTint" },
          defaultValue: false,
          // 图片背景下强制开启全局着色，禁用切换
          disabled: () => useThemeStore().appearanceStyle === "image",
        },
      ],
    },
    {
      id: "appearanceStyle",
      platform: "desktop",
      items: [
        {
          key: "appearanceStyle",
          type: "select",
          binding: { store: "theme", path: "appearanceStyle" },
          options: [
            { value: "solid", labelKey: "settings.appearanceStyle.solid" },
            { value: "image", labelKey: "settings.appearanceStyle.image" },
          ],
          defaultValue: "solid",
          childrenCondition: () => useThemeStore().appearanceStyle === "image",
          hideChildren: true,
          children: [
            {
              key: "backgroundImage",
              type: "custom",
              component: BackgroundImagePicker,
            },
            {
              key: "backgroundBlur",
              type: "slider",
              binding: { store: "theme", path: "imageBackground.blur" },
              min: 0,
              max: 80,
              step: 1,
              defaultValue: 0,
              marks: { 0: "0", 20: "20", 40: "40", 80: "80" },
            },
            {
              key: "backgroundDim",
              type: "slider",
              binding: { store: "theme", path: "imageBackground.dim" },
              min: 0.3,
              max: 0.9,
              step: 0.05,
              defaultValue: 0.4,
              marks: { 0.3: "0.3", 0.4: "0.4", 0.9: "0.9" },
            },
            {
              key: "backgroundScale",
              type: "slider",
              binding: { store: "theme", path: "imageBackground.scale" },
              min: 1,
              max: 2,
              step: 0.05,
              defaultValue: 1.2,
              marks: { 1: "1", 1.2: "1.2", 2: "2" },
            },
          ],
        },
      ],
    },
    {
      id: "font",
      items: [
        {
          key: "fontConfig",
          type: "custom",
          component: FontConfig,
        },
      ],
    },
    {
      id: "mobileUi",
      platform: "android",
      items: [
        {
          key: "mobileUiStyle",
          type: "select",
          binding: { store: "settings", path: "appearance.mobileUiStyle" },
          options: [
            { value: "classic", labelKey: "settings.mobileUiStyle.classic" },
            { value: "modern", labelKey: "settings.mobileUiStyle.modern" },
          ],
          defaultValue: "classic",
        },
      ],
    },
    {
      id: "mobilePlayer",
      platform: "android",
      items: [
        {
          key: "wavyProgressBar",
          type: "switch",
          binding: { store: "settings", path: "appearance.wavyProgressBar" },
          defaultValue: false,
        },
        {
          key: "advancedEffects",
          type: "switch",
          binding: { store: "settings", path: "appearance.advancedEffects" },
          defaultValue: false,
        },
      ],
    },
    {
      id: "appIcon",
      platform: "android",
      items: [
        {
          key: "appIcon",
          type: "select",
          binding: { store: "settings", path: "appearance.appIcon" },
          options: [
            { value: "green", labelKey: "settings.appIcon.green" },
            { value: "red", labelKey: "settings.appIcon.red" },
            { value: "blue", labelKey: "settings.appIcon.blue" },
            { value: "purple", labelKey: "settings.appIcon.purple" },
            { value: "orange", labelKey: "settings.appIcon.orange" },
            { value: "pink", labelKey: "settings.appIcon.pink" },
          ],
          defaultValue: "green",
        },
      ],
    },
    {
      id: "layout",
      items: [
        {
          key: "layoutMode",
          type: "select",
          binding: { store: "settings", path: "appearance.layoutMode" },
          options: [
            { value: "default", labelKey: "settings.layoutMode.default" },
            { value: "sidebar-full", labelKey: "settings.layoutMode.sidebarFull" },
            { value: "floating", labelKey: "settings.layoutMode.floating" },
          ],
          defaultValue: "default",
        },
        {
          key: "routeTransition",
          type: "select",
          binding: { store: "settings", path: "appearance.routeTransition" },
          options: [
            { value: "none", labelKey: "settings.routeTransition.none" },
            { value: "fade", labelKey: "settings.routeTransition.fade" },
            { value: "slide", labelKey: "settings.routeTransition.slide" },
            { value: "zoom", labelKey: "settings.routeTransition.zoom" },
          ],
          defaultValue: "fade",
        },
        {
          key: "seamlessTransition",
          type: "switch",
          // Android WebView 的 View Transition 不稳定，共享元素过渡仅桌面端提供
          platform: "desktop",
          binding: { store: "settings", path: "appearance.seamlessTransition" },
          defaultValue: false,
        },
        {
          key: "reduceMotion",
          type: "switch",
          binding: { store: "settings", path: "appearance.reduceMotion" },
          defaultValue: false,
        },
        {
          key: "sidebarCollapsed",
          type: "switch",
          binding: { store: "settings", path: "appearance.sidebarCollapsed" },
          defaultValue: false,
        },
        {
          key: "sidebarPlaylistCover",
          type: "switch",
          binding: { store: "settings", path: "appearance.sidebarPlaylistCover" },
          defaultValue: false,
        },
        {
          key: "sidebarCustomize",
          type: "custom",
          component: SidebarCustomizeConfig,
        },
        {
          key: "showStatsInSidebar",
          type: "switch",
          binding: { store: "settings", path: "appearance.showStatsInSidebar" },
          defaultValue: true,
        },
        {
          key: "showQualitySwitch",
          type: "switch",
          binding: { store: "settings", path: "appearance.showQualitySwitch" },
          defaultValue: true,
        },
      ],
    },
    {
      id: "playerBar",
      items: [
        {
          key: "showLyricInBar",
          type: "switch",
          binding: { store: "settings", path: "player.showLyricInBar" },
          defaultValue: true,
        },
        {
          key: "showProgressTooltip",
          type: "switch",
          binding: { store: "settings", path: "player.showProgressTooltip" },
          defaultValue: true,
          children: [
            {
              key: "showProgressLyric",
              type: "switch",
              binding: { store: "settings", path: "player.showProgressLyric" },
              defaultValue: false,
            },
          ],
        },
        {
          key: "snapToLyric",
          type: "switch",
          binding: { store: "settings", path: "player.snapToLyric" },
          defaultValue: false,
        },
        {
          key: "timeFormat",
          type: "select",
          binding: { store: "settings", path: "player.timeFormat" },
          options: [
            { value: "current-total", labelKey: "settings.timeFormat.currentTotal" },
            { value: "remaining-total", labelKey: "settings.timeFormat.remainingTotal" },
            { value: "current-remaining", labelKey: "settings.timeFormat.currentRemaining" },
          ],
          defaultValue: "current-total",
          descriptionKey: "settings.timeFormat.description",
        },
      ],
    },
    {
      id: "nowPlaying",
      items: [
        {
          key: "playerBgType",
          type: "select",
          binding: { store: "settings", path: "player.playerBgType" },
          options: [
            { value: "blur", labelKey: "settings.playerBgType.blur" },
            { value: "solid", labelKey: "settings.playerBgType.solid" },
            { value: "animation", labelKey: "settings.playerBgType.animation" },
          ],
          defaultValue: "blur",
          confirm: {
            when: (next) => next === "animation",
            titleKey: "settings.confirm.highResourceTitle",
            contentKey: "settings.confirm.highResourceContent",
            type: "warning",
          },
          childrenCondition: () => useSettingsStore().player.playerBgType === "animation",
          hideChildren: true,
          children: [
            {
              key: "playerBgRenderer",
              type: "select",
              binding: { store: "settings", path: "player.playerBgRenderer" },
              options: [
                { value: "mesh", labelKey: "settings.playerBgRenderer.mesh" },
                { value: "isolation", labelKey: "settings.playerBgRenderer.isolation" },
                { value: "titanium", labelKey: "settings.playerBgRenderer.titanium" },
              ],
              defaultValue: "mesh",
            },
            {
              key: "playerBgTitaniumPaletteAlgorithm",
              type: "select",
              binding: { store: "settings", path: "player.playerBgTitaniumPaletteAlgorithm" },
              options: [
                { value: "auto", labelKey: "settings.playerBgPaletteAlgorithm.auto" },
                { value: "kmeans", labelKey: "settings.playerBgPaletteAlgorithm.kmeans" },
                { value: "octtree", labelKey: "settings.playerBgPaletteAlgorithm.octtree" },
              ],
              defaultValue: "auto",
              visible: () => useSettingsStore().player.playerBgRenderer === "titanium",
            },
            {
              key: "playerBgTitaniumGrain",
              type: "slider",
              binding: { store: "settings", path: "player.playerBgTitaniumGrain" },
              min: 0,
              max: 1,
              step: 0.05,
              defaultValue: 0.7,
              visible: () => useSettingsStore().player.playerBgRenderer === "titanium",
            },
            {
              key: "playerBgTitaniumSparkle",
              type: "slider",
              binding: { store: "settings", path: "player.playerBgTitaniumSparkle" },
              min: 0,
              max: 1,
              step: 0.05,
              defaultValue: 0.75,
              visible: () => useSettingsStore().player.playerBgRenderer === "titanium",
            },
            {
              key: "playerBgTitaniumSheen",
              type: "slider",
              binding: { store: "settings", path: "player.playerBgTitaniumSheen" },
              min: 0,
              max: 1,
              step: 0.05,
              defaultValue: 0.5,
              visible: () => useSettingsStore().player.playerBgRenderer === "titanium",
            },
            {
              key: "playerBgTitaniumMetalness",
              type: "slider",
              binding: { store: "settings", path: "player.playerBgTitaniumMetalness" },
              min: 0,
              max: 1,
              step: 0.05,
              defaultValue: 0.35,
              visible: () => useSettingsStore().player.playerBgRenderer === "titanium",
            },
            {
              key: "playerBgTitaniumCrestShiftMs",
              type: "slider",
              binding: { store: "settings", path: "player.playerBgTitaniumCrestShiftMs" },
              min: 0,
              max: 4000,
              step: 100,
              defaultValue: 2000,
              visible: () => useSettingsStore().player.playerBgRenderer === "titanium",
            },
            {
              key: "playerBgTitaniumDithering",
              type: "switch",
              binding: { store: "settings", path: "player.playerBgTitaniumDithering" },
              defaultValue: true,
              visible: () => useSettingsStore().player.playerBgRenderer === "titanium",
            },
            {
              key: "playerBgFlowSpeed",
              type: "slider",
              binding: { store: "settings", path: "player.playerBgFlowSpeed" },
              min: 0.1,
              max: 10,
              step: 0.1,
              defaultValue: 4,
              marks: { 0.1: "0.1", 4: "4", 10: "10" },
            },
            {
              key: "playerBgRenderScale",
              type: "slider",
              binding: { store: "settings", path: "player.playerBgRenderScale" },
              min: 0.5,
              max: 2,
              step: 0.1,
              defaultValue: 0.5,
              marks: { 0.5: "0.5", 1: "1", 2: "2" },
            },
            {
              key: "playerBgFps",
              type: "slider",
              binding: { store: "settings", path: "player.playerBgFps" },
              min: 24,
              max: 120,
              step: 2,
              defaultValue: 30,
              marks: { 24: "24", 60: "60", 120: "120" },
            },
            {
              key: "playerBgFreezeOnPause",
              type: "switch",
              binding: { store: "settings", path: "player.playerBgFreezeOnPause" },
              defaultValue: false,
            },
            {
              key: "playerBgBeat",
              type: "switch",
              binding: { store: "settings", path: "player.playerBgBeat" },
              defaultValue: false,
            },
          ],
        },
        {
          key: "dynamicCover",
          type: "switch",
          binding: { store: "settings", path: "player.dynamicCover" },
          defaultValue: false,
          // 动态封面接口需登录态，未登录直接禁用，避免开关看似可用却永远拉不到视频
          disabled: () => !useUserStore().isLoggedIn,
        },
        {
          key: "coverLyricRatio",
          type: "slider",
          binding: { store: "settings", path: "player.coverLyricRatio" },
          min: 0.3,
          max: 0.6,
          step: 0.05,
          defaultValue: 0.45,
          marks: { 0.3: "30%", 0.45: "45%", 0.6: "60%" },
        },
        {
          key: "autoCenterCover",
          type: "switch",
          binding: { store: "settings", path: "player.autoCenterCover" },
          defaultValue: true,
        },
        {
          key: "showPlaybackSource",
          type: "switch",
          binding: { store: "settings", path: "player.showPlaybackSource" },
          defaultValue: false,
        },
        {
          key: "followCoverColor",
          type: "switch",
          binding: { store: "settings", path: "player.followCoverColor" },
          defaultValue: true,
        },
        {
          key: "autoImmersive",
          type: "switch",
          binding: { store: "settings", path: "player.autoImmersive" },
          defaultValue: false,
        },
      ],
    },
  ],
};

export default appearanceCategory;
