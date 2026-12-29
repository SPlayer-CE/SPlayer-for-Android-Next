/** 分页响应经过接口适配后的数据 */
export interface KGPage<T> {
  items: T[];
  total?: number;
}

/** 默认最大拉取页数上限，防止上游异常导致死循环 */
export const DEFAULT_MAX_PAGES = 50;

export interface FetchAllPagesOptions {
  /** 最大拉取页数上限（默认 50） */
  maxPages?: number;
}

/**
 * 按顺序拉取完整列表，限制并发并向调用方传播失败
 * @param requestPage - 按页码请求并适配接口数据
 * @param pageSize - 当前接口使用的单页条数
 * @param options - 最大页数配置（默认 50）
 * @returns 全量条目和服务端总数
 */
export const fetchAllPages = async <T>(
  requestPage: (page: number) => Promise<KGPage<T>>,
  pageSize: number,
  options: number | FetchAllPagesOptions = DEFAULT_MAX_PAGES,
): Promise<{ items: T[]; total: number }> => {
  const rawMaxPages =
    typeof options === "number" ? options : (options.maxPages ?? DEFAULT_MAX_PAGES);
  const maxPages = Math.max(
    1,
    Math.floor(Number.isFinite(rawMaxPages) ? rawMaxPages : DEFAULT_MAX_PAGES),
  );

  const first = await requestPage(1);
  const items = Array.isArray(first?.items) ? [...first.items] : [];

  if (first?.total === undefined) {
    let page = 1;
    let pageLength = items.length;
    while (pageSize > 0 && pageLength >= pageSize && page < maxPages) {
      const next = await requestPage(++page);
      const nextItems = Array.isArray(next?.items) ? next.items : [];
      if (nextItems.length === 0) break;
      items.push(...nextItems);
      pageLength = nextItems.length;
    }
    return { items, total: items.length };
  }

  const total = Math.max(0, Math.floor(Number(first.total) || 0));
  if (total === 0) return { items: [], total: 0 };

  const fullPageCount = pageSize > 0 ? Math.ceil(total / pageSize) : 1;
  const capped = fullPageCount > maxPages;
  const pageCount = Math.min(fullPageCount, maxPages);

  for (let page = 2; page <= pageCount; page += 3) {
    const pages = await Promise.all(
      Array.from({ length: Math.min(3, pageCount - page + 1) }, (_, index) =>
        requestPage(page + index),
      ),
    );
    for (const result of pages) {
      if (Array.isArray(result?.items)) items.push(...result.items);
    }
  }

  const expectedCount = capped ? Math.min(total, pageCount * pageSize) : total;
  if (!capped && items.length < expectedCount) throw new Error("KG 列表数据不完整，请重试");
  const sliced = items.slice(0, expectedCount);
  return { items: sliced, total: capped ? sliced.length : total };
};
