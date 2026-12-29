/**
 * KG 模块注册表
 */

import type { KGModule } from "../core/types";

import album from "./album";
import artist from "./artist";
import comment from "./comment";
import { loginQrCancel, loginQrCheck, loginQrCommit, loginQrKey } from "./login_qr";
import lyric from "./lyric";
import playlist from "./playlist";
import search from "./search";
import songUrl from "./song_url";
import userDetail from "./user_detail";

export const modules: Record<string, KGModule> = {
  lyric,
  search,
  album,
  artist,
  playlist,
  song_list: playlist,
  user_detail: userDetail,
  login_qr_key: loginQrKey,
  login_qr_check: loginQrCheck,
  login_qr_commit: loginQrCommit,
  login_qr_cancel: loginQrCancel,
  song_url: songUrl,
  comment,
};
