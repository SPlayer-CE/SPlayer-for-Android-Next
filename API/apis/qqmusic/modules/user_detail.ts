/**
 * QM 用户基础资料模块
 */

import {
  clearQQMusicCookies,
  getQQMusicCookies,
  getQQMusicSessionGeneration,
  getQQMusicUin,
  isQQMusicAuthError,
  qmRequest,
} from "../core/request";
import type { QMModule } from "../core/types";
import { normalizeQQMusicVip, type QQMusicVipData } from "../core/vip";

interface ProfileCreator {
  nick?: string;
  headpic?: string;
}

type SettledOutcome<T> = { ok: true; value: T } | { ok: false; error: unknown };

const settle = <T>(promise: Promise<T>): Promise<SettledOutcome<T>> =>
  promise.then(
    (value) => ({ ok: true as const, value }),
    (error) => ({ ok: false as const, error }),
  );

const fetchCgiProfile = async (): Promise<ProfileCreator | null> => {
  const data = await qmRequest<{
    info?: {
      nick?: string;
      nickname?: string;
      name?: string;
      logo?: string;
    };
  }>("music.UserInfo.userInfoServer", "GetLoginUserInfo", {});
  const info = data?.info;
  if (info && (info.nick || info.nickname || info.name || info.logo)) {
    return {
      nick: info.nick || info.nickname || info.name,
      headpic: info.logo,
    };
  }
  return null;
};

const hasVipPayload = (data: QQMusicVipData | null | undefined): data is QQMusicVipData =>
  Boolean(
    data &&
    typeof data === "object" &&
    (data.svip !== undefined || data.identity !== undefined || data.userinfo !== undefined),
  );

const fetchVipStatus = async (): Promise<QQMusicVipData | null> => {
  const data = await qmRequest<QQMusicVipData>("VipLogin.VipLoginInter", "vip_login_base", {});
  return hasVipPayload(data) ? data : null;
};

const userDetail: QMModule = async (_params) => {
  const uin = getQQMusicUin();
  const cookies = getQQMusicCookies();

  const hasKey = !!(
    cookies.qm_keyst ||
    cookies.qqmusic_key ||
    cookies.pskey ||
    cookies.p_skey ||
    cookies.skey
  );

  if (!uin || uin === "0" || !hasKey) {
    return {
      code: 301,
      loggedIn: false,
      message: "未登录 QM 账号",
    };
  }

  const generationBefore = getQQMusicSessionGeneration();
  const [profileOutcome, vipOutcome] = await Promise.all([
    settle(fetchCgiProfile()),
    settle(fetchVipStatus()),
  ]);

  if (!profileOutcome.ok) {
    console.warn("[qm-user-detail] GetLoginUserInfo 接口请求失败:", profileOutcome.error);
  }
  if (!vipOutcome.ok) {
    console.warn("[qm-user-detail] vip_login_base 接口请求失败:", vipOutcome.error);
  }

  const creator = profileOutcome.ok ? profileOutcome.value : null;
  const vipData = vipOutcome.ok ? vipOutcome.value : null;

  if (!creator && !vipData) {
    const profileError = profileOutcome.ok ? null : profileOutcome.error;
    const vipError = vipOutcome.ok ? null : vipOutcome.error;
    const profileAuthFailed = isQQMusicAuthError(profileError);
    const vipAuthFailed = isQQMusicAuthError(vipError);

    // 区分网络/超时/5xx 异常与服务端明确鉴权失效：遇到非鉴权异常向上抛出且绝不清空本地持久化会话
    const nonAuthError =
      (profileError && !profileAuthFailed ? profileError : null) ||
      (vipError && !vipAuthFailed ? vipError : null);
    if (nonAuthError) {
      throw nonAuthError;
    }

    if (profileAuthFailed || vipAuthFailed) {
      // 仅在服务端明确返回鉴权失效且期间未换号/重登时清理会话
      if (getQQMusicSessionGeneration() === generationBefore) {
        console.warn("[qm-user-detail] 服务端确认凭据已失效，清除 QM 会话");
        clearQQMusicCookies();
      } else {
        console.info("[qm-user-detail] 校验期间会话已变更，跳过清理");
      }
      return {
        code: 301,
        loggedIn: false,
        message: "QM 登录已过期，请重新登录",
      };
    }

    throw new Error("QM 用户资料响应异常，请稍后重试");
  }

  const avatarUrl = creator?.headpic?.replace(/^http:\/\//, "https://");
  const nickname = creator?.nick || "";
  const vip = normalizeQQMusicVip(vipData);

  return {
    code: 200,
    loggedIn: true,
    profile: {
      userId: uin,
      nickname,
      avatarUrl: avatarUrl || "",
      isVip: vip.isVip,
      vipLevel: vip.vipLevel,
    },
  };
};

export default userDetail;
