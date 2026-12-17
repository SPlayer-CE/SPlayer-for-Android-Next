const open = ref(false);

/**
 * 手机布局的侧边栏抽屉。
 * 手机没有常驻侧边栏（内容区太窄），改由顶栏按钮唤出同一份侧边栏。
 */
export const useMobileSidebar = () => ({
  open,
  show: (): void => {
    open.value = true;
  },
  hide: (): void => {
    open.value = false;
  },
});
