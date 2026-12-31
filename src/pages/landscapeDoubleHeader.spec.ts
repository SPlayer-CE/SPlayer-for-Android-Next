import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("经典手机横屏歌单与搜索页不再渲染双头部", () => {
  it("Collection.vue 在横屏 Teleport 接管时隐藏页内 modern-detail-head，不影响 AM 分支", () => {
    const source = readFileSync(resolve(__dirname, "Collection.vue"), "utf-8");
    expect(source).toContain(
      `v-if="!amUiEnabled && landscapeTools && collection && route.name === 'collection'"`,
    );
    expect(source).toContain(
      `v-else-if="!amUiEnabled && !(landscapeTools && route.name === 'collection') && collection"`,
    );
    expect(source).toContain(`v-if="amUiEnabled && collection"`);
  });

  it("Search.vue 在横屏 Teleport 接管时隐藏页内 modern-page-head，不影响 AM 分支", () => {
    const source = readFileSync(resolve(__dirname, "Search.vue"), "utf-8");
    expect(source).toContain(`v-if="!amUiEnabled && landscapeTools && route.name === 'search'"`);
    expect(source).toContain(
      `v-else-if="!amUiEnabled && !(landscapeTools && route.name === 'search')"`,
    );
    expect(source).toContain(`v-if="amUiEnabled"`);
  });
});
