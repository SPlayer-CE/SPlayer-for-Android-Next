/**
 * QM 模块注册表
 */

import type { QMModule } from "../core/types";

import album from "./album";
import artist from "./artist";
import comment from "./comment";
import leaderboard from "./leaderboard";
import { login_qr_check, login_qr_key } from "./login_qr";
import lyric from "./lyric";
import match from "./match";
import search from "./search";
import song_info from "./song_info";
import song_list from "./song_list";
import song_url from "./song_url";
import user_detail from "./user_detail";

export const modules: Record<string, QMModule> = {
  leaderboard,
  lyric,
  match,
  search,
  album,
  artist,
  song_info,
  song_list,
  user_detail,
  song_url,
  comment,
  login_qr_key,
  login_qr_check,
};
