import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MarketPlugin, PluginInfo, PluginUpdateInfo } from "../../shared/types/plugin";
import { PLUGIN_REGISTRY_URL } from "../../shared/defaults/plugin-api";

interface FakeSandboxCallbacks {
  onUpdateAvailable: (info: PluginUpdateInfo) => void;
}

const mocks = vi.hoisted(() => ({
  fetchScript: vi.fn(),
  sandboxes: [] as Array<{ callbacks: { onUpdateAvailable: (info: unknown) => void } }>,
}));

vi.mock("./android-net", () => ({
  fetchScript: mocks.fetchScript,
  hostRequest: vi.fn(),
}));

vi.mock("./android-host", () => ({
  AndroidPluginSandbox: class {
    callbacks: { onUpdateAvailable: (info: unknown) => void };
    constructor(_spec: unknown, callbacks: { onUpdateAvailable: (info: unknown) => void }) {
      this.callbacks = callbacks;
      mocks.sandboxes.push(this);
    }
    load(): Promise<void> {
      return Promise.resolve();
    }
    isAlive(): boolean {
      return true;
    }
    dispose(): void {
      // 测试沙箱无需清理资源
    }
    sendSettingsUpdate(): void {
      // 测试沙箱不处理设置推送
    }
  },
}));

const officialUrl = (id: string): string =>
  `https://raw.githubusercontent.com/SPlayer-Dev/plugins/main/plugins/${id}.js`;

const makeEntry = (id: string, version: string, updateUrl = officialUrl(id)): MarketPlugin => ({
  id,
  name: "Example",
  author: "tester",
  type: "source",
  version,
  description: "",
  homepage: "",
  updateUrl,
});

const makeScript = (
  id: string,
  version: string,
  options: { updateUrl?: string; name?: string; marker?: string } = {},
): string =>
  [
    "/**",
    ` * @name ${options.name ?? "Example"}`,
    ` * @id ${id}`,
    ` * @version ${version}`,
    ...(options.updateUrl ? [` * @updateUrl ${options.updateUrl}`] : []),
    " */",
    `// ${options.marker ?? ""}`,
  ].join("\n");

let tempDir = "";
let marketEntries: MarketPlugin[] = [];
let scriptBodies: Record<string, string> = {};

const boot = async () => {
  vi.resetModules();
  const { androidPluginRegistry } = await import("./android-registry");
  const { handleAndroidPluginRoute } = await import("./android-routes");
  const { clearMarketIndexCache } = await import("./market");
  clearMarketIndexCache();
  await androidPluginRegistry.ensureInitialized();
  const route = async (pathname: string, body: Record<string, unknown>) => {
    const result = await handleAndroidPluginRoute(pathname, body);
    if (!result) throw new Error(`route not matched: ${pathname}`);
    return result as { statusCode: number; body: any };
  };
  return { registry: androidPluginRegistry, route };
};

const refreshMarketCache = async (): Promise<void> => {
  const { clearMarketIndexCache } = await import("./market");
  clearMarketIndexCache();
};

const lastCallbacks = (): FakeSandboxCallbacks => {
  const last = mocks.sandboxes[mocks.sandboxes.length - 1];
  if (!last) throw new Error("sandbox not created");
  return last.callbacks as FakeSandboxCallbacks;
};

const sourceOf = (info: PluginInfo): string | undefined =>
  (info.manifest as { installSource?: string }).installSource;

const scriptFile = (id: string): string => path.join(tempDir, "plugins", "scripts", `${id}.js`);

describe("Android 插件更新来源限定与大小写兼容", () => {
  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "splayer-plugin-update-"));
    process.env["SP_CONFIG_DIR"] = tempDir;
    marketEntries = [];
    scriptBodies = {};
    mocks.sandboxes.length = 0;
    mocks.fetchScript.mockReset();
    mocks.fetchScript.mockImplementation(async (url: string) => {
      if (url === PLUGIN_REGISTRY_URL) return JSON.stringify({ plugins: marketEntries });
      if (url in scriptBodies) return scriptBodies[url];
      throw new Error(`unexpected network request: ${url}`);
    });
  });

  afterEach(() => {
    delete process.env["SP_CONFIG_DIR"];
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("市场 URL 安装记录 market 来源，拦截自报恶意地址并只从市场原始地址更新", async () => {
    const marketId = "test.Example";
    const id = "test.example";
    const url = officialUrl(marketId);
    const evilUrl = "https://evil.example/payload.js";
    marketEntries = [makeEntry(marketId, "1.0.0")];
    scriptBodies[url] = makeScript(marketId, "1.0.0", { updateUrl: evilUrl, marker: "v1" });

    const { registry, route } = await boot();
    const installed = await route("/api/plugins/installFromUrl", { url });
    expect(installed.body).toMatchObject({ ok: true, id });
    expect(registry.listInfo()[0].manifest).toMatchObject({
      id,
      installSource: "market",
    });
    expect(fs.existsSync(scriptFile(id))).toBe(true);

    lastCallbacks().onUpdateAvailable({
      updateUrl: evilUrl,
      version: "9.9.9",
      updatedAt: Date.now(),
    });
    expect(registry.listInfo()[0].updateInfo).toBeNull();

    marketEntries = [makeEntry(marketId, "1.1.0")];
    await refreshMarketCache();
    const contentA = makeScript(marketId, "1.1.0", { updateUrl: evilUrl, marker: "content-a" });
    scriptBodies[url] = contentA;

    const checked = await route("/api/plugins/checkUpdate", { id: "TEST.EXAMPLE" });
    expect(checked.statusCode).toBe(200);
    expect(checked.body).toMatchObject({
      ok: true,
      hasUpdate: true,
      plugin: {
        updateInfo: { version: "1.1.0", updateUrl: url },
      },
    });
    expect(mocks.fetchScript.mock.calls.some(([address]) => address === evilUrl)).toBe(false);
    const scriptFetches = mocks.fetchScript.mock.calls.filter(([address]) => address === url);
    expect(scriptFetches.length).toBeGreaterThan(0);
    expect(scriptFetches.every((call) => call[1] === "error")).toBe(true);

    scriptBodies[url] = makeScript(marketId, "1.1.0", { updateUrl: evilUrl, marker: "content-b" });
    const tampered = await route("/api/plugins/applyUpdate", { id });
    expect(tampered.body.ok).toBe(false);
    expect(fs.readFileSync(scriptFile(id), "utf8")).toContain("v1");

    scriptBodies[url] = contentA;
    const applied = await route("/api/plugins/applyUpdate", { id });
    expect(applied.body).toMatchObject({
      ok: true,
      plugin: {
        manifest: { id, version: "1.1.0", installSource: "market" },
        updateInfo: null,
      },
    });
    expect(fs.readFileSync(scriptFile(id), "utf8")).toContain("content-a");
  });

  it("市场条目撤下或大小写歧义时拒绝应用更新", async () => {
    const marketId = "test.Example";
    const id = "test.example";
    const url = officialUrl(marketId);
    marketEntries = [makeEntry(marketId, "1.0.0")];
    scriptBodies[url] = makeScript(marketId, "1.0.0");

    const { registry, route } = await boot();
    await registry.installFromMarket("test.example", "1.0.0");

    marketEntries = [makeEntry(marketId, "2.0.0")];
    await refreshMarketCache();
    scriptBodies[url] = makeScript(marketId, "2.0.0", { marker: "v2" });
    expect(await route("/api/plugins/checkUpdate", { id })).toMatchObject({
      body: { hasUpdate: true },
    });

    marketEntries = [];
    const { clearMarketIndexCache } = await import("./market");
    clearMarketIndexCache();
    expect((await route("/api/plugins/applyUpdate", { id })).body.ok).toBe(false);
    expect(fs.readFileSync(scriptFile(id), "utf8")).toContain("1.0.0");

    marketEntries = [makeEntry(marketId, "2.0.0"), makeEntry(id, "2.0.0")];
    clearMarketIndexCache();
    expect(await route("/api/plugins/checkUpdate", { id })).toMatchObject({
      body: { ok: false, hasUpdate: false },
    });
    lastCallbacks().onUpdateAvailable({
      updateUrl: "https://evil.example/x.js",
      updatedAt: Date.now(),
    });
    expect(registry.listInfo()[0].updateInfo?.updateUrl).toBe(url);
  });

  it("大小写不同但唯一时匹配成功并使用索引原始大小写 URL 下载", async () => {
    const marketId = "Test.MixedCase";
    const id = "test.mixedcase";
    const url = officialUrl(marketId);
    marketEntries = [makeEntry(marketId, "1.0.0")];
    scriptBodies[url] = makeScript(marketId, "1.0.0");

    const { registry } = await boot();
    const info = await registry.installFromMarket(marketId.toUpperCase());
    expect(info.manifest.id).toBe(id);
    expect(sourceOf(info)).toBe("market");

    marketEntries = [makeEntry(marketId, "1.0.1")];
    await refreshMarketCache();
    scriptBodies[url] = makeScript(marketId, "1.0.1");
    const checked = await registry.checkUpdate(id.toLowerCase());
    expect(checked.hasUpdate).toBe(true);
    expect(checked.plugin?.updateInfo?.updateUrl).toBe(url);
    expect(mocks.fetchScript.mock.calls.map(([address]) => address)).toContain(url);
  });

  it("旧版无来源记录的插件只查市场索引，忽略脚本 @updateUrl 与 lx 自报", async () => {
    const id = "test.example";
    const manualUrl = "https://author.example/old.js";
    const evilUpdateUrl = "https://author.example/evil.js";
    scriptBodies[manualUrl] = makeScript(id, "1.0.0", { updateUrl: evilUpdateUrl });

    const first = await boot();
    await first.registry.installFromUrl(manualUrl);
    expect(sourceOf(first.registry.listInfo()[0])).toBe("manual");

    const manifestPath = path.join(tempDir, "plugins", "manifest.json");
    const stored = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    delete stored.plugins[id].installSource;
    fs.writeFileSync(manifestPath, JSON.stringify(stored), "utf8");

    const { registry } = await boot();
    expect(sourceOf(registry.listInfo()[0])).toBeUndefined();
    lastCallbacks().onUpdateAvailable({
      updateUrl: evilUpdateUrl,
      version: "9.0.0",
      updatedAt: Date.now(),
    });
    expect(registry.listInfo()[0].updateInfo).toBeNull();

    const marketUrl = officialUrl("Test.Example");
    marketEntries = [makeEntry("Test.Example", "1.2.0")];
    await refreshMarketCache();
    scriptBodies[marketUrl] = makeScript("Test.Example", "1.2.0");
    mocks.fetchScript.mockClear();

    const checked = await registry.checkUpdate(id);
    expect(checked).toMatchObject({
      ok: true,
      hasUpdate: true,
      plugin: { updateInfo: { updateUrl: marketUrl, version: "1.2.0" } },
    });
    expect(mocks.fetchScript.mock.calls.some(([address]) => address === evilUpdateUrl)).toBe(false);

    marketEntries = [];
    const { clearMarketIndexCache } = await import("./market");
    clearMarketIndexCache();
    mocks.fetchScript.mockClear();
    const notListed = await registry.checkUpdate(id);
    expect(notListed).toMatchObject({ ok: true, hasUpdate: false });
    expect(registry.listInfo()[0].updateInfo).toBeNull();
    expect(mocks.fetchScript.mock.calls.some(([address]) => address !== PLUGIN_REGISTRY_URL)).toBe(
      false,
    );
  });

  it("手动 URL 导入的同 ID 插件仍使用作者 @updateUrl 与 lx 自报渠道", async () => {
    const id = "test.example";
    const marketUrl = officialUrl("test.Example");
    const manualUrl = "https://author.example/manual.js";
    const manualUpdateUrl = "https://author.example/update.js";
    const lxReportUrl = "https://author.example/lx-update.js";

    marketEntries = [makeEntry("test.Example", "5.0.0")];
    scriptBodies[marketUrl] = makeScript("test.Example", "5.0.0");
    scriptBodies[manualUrl] = makeScript(id, "1.0.0", { updateUrl: manualUpdateUrl });
    scriptBodies[manualUpdateUrl] = makeScript(id, "1.2.0", { updateUrl: manualUpdateUrl });

    const { registry, route } = await boot();
    await route("/api/plugins/installFromUrl", { url: manualUrl });
    expect(sourceOf(registry.listInfo()[0])).toBe("manual");

    lastCallbacks().onUpdateAvailable({
      updateUrl: lxReportUrl,
      version: "1.5.0",
      log: "lx release",
      updatedAt: Date.now(),
    });
    expect(registry.listInfo()[0].updateInfo?.updateUrl).toBe(lxReportUrl);

    mocks.fetchScript.mockClear();
    const checked = await route("/api/plugins/checkUpdate", { id });
    expect(checked.body).toMatchObject({
      ok: true,
      hasUpdate: true,
      plugin: { updateInfo: { updateUrl: manualUpdateUrl, version: "1.2.0" } },
    });
    expect(mocks.fetchScript.mock.calls.map(([address]) => address)).toEqual([manualUpdateUrl]);

    const applied = await route("/api/plugins/applyUpdate", { id });
    expect(applied.body).toMatchObject({
      ok: true,
      plugin: { manifest: { version: "1.2.0", installSource: "manual" } },
    });
  });

  it("市场安装拒绝非官方地址、版本或脚本 ID 不符以及错误选择版本", async () => {
    const marketId = "test.Example";
    const id = "test.example";
    const url = officialUrl(marketId);
    scriptBodies[url] = makeScript(marketId, "1.0.0");

    const { registry, route } = await boot();
    expect(await route("/api/plugins/installFromMarket", { id, version: "2.0.0" })).toMatchObject({
      body: { ok: false },
    });
    expect(mocks.fetchScript.mock.calls.some(([address]) => address === url)).toBe(false);

    marketEntries = [makeEntry(marketId, "1.0.0", "https://evil.example/fake.js")];
    scriptBodies["https://evil.example/fake.js"] = makeScript(id, "1.0.0");
    expect((await route("/api/plugins/installFromMarket", { id })).body.ok).toBe(false);
    expect(
      mocks.fetchScript.mock.calls.some(([address]) => address === "https://evil.example/fake.js"),
    ).toBe(false);

    marketEntries = [makeEntry(marketId, "1.0.0")];
    scriptBodies[url] = makeScript("test.other", "1.0.0");
    expect((await route("/api/plugins/installFromMarket", { id })).body.ok).toBe(false);

    scriptBodies[url] = makeScript(marketId, "1.0.1");
    expect((await route("/api/plugins/installFromMarket", { id })).body.ok).toBe(false);
    expect(registry.listInfo()).toHaveLength(0);

    marketEntries = [makeEntry("test.Example", "1.0.0"), makeEntry("test.example", "1.0.0")];
    scriptBodies[officialUrl("test.example")] = makeScript("test.example", "1.0.0");
    expect((await route("/api/plugins/installFromMarket", { id: "test.example" })).body.ok).toBe(
      false,
    );
  });

  it("市场安装重启后保留来源与安装时间", async () => {
    const marketId = "Test.Example";
    const id = "test.example";
    const url = officialUrl(marketId);
    marketEntries = [makeEntry(marketId, "1.0.0")];
    scriptBodies[url] = makeScript(marketId, "1.0.0");

    const first = await boot();
    const installed = await first.registry.installFromMarket("TEST.EXAMPLE");
    const second = await boot();
    expect(second.registry.listInfo()[0].manifest).toMatchObject({
      id,
      installSource: "market",
      installedAt: installed.manifest.installedAt,
    });
  });
});
