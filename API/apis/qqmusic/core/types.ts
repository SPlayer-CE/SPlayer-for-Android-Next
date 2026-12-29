export type QMParams = Record<string, unknown>;

export type QMModule = (params: QMParams) => Promise<unknown>;
