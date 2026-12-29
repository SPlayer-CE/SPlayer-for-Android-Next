/**
 * 歌词（含 QRC 逐字 / 翻译 / 罗马音）
 * module: music.musichallSong.PlayLyricInfo / GetPlayLyricInfo
 */

import { decryptQrc } from "../../../lyric/qrc";
import { qmRequest } from "../core/request";
import type { QMModule } from "../core/types";

interface LyricResponse {
  code: number;
  lrc?: string;
  qrc?: string;
  trans?: string;
  roma?: string;
  message?: string;
}

const b64 = (text: unknown): string => Buffer.from(String(text ?? ""), "utf8").toString("base64");

interface LyricResp {
  lyric?: string;
  qrc_t?: number;
  trans?: string;
  roma?: string;
}

const tryDecrypt = (hex: string | undefined): string | undefined => {
  if (!hex) return undefined;
  try {
    return decryptQrc(hex);
  } catch {
    return undefined;
  }
};

const lyric: QMModule = async (params) => {
  const { id, name = "", artist = "", album = "", duration = 0 } = params;

  const baseParam = {
    albumName: b64(album),
    crypt: 1,
    ct: 19,
    cv: 2111,
    interval: duration,
    lrc_t: 0,
    qrc: 1,
    qrc_t: 0,
    roma: 1,
    roma_t: 0,
    singerName: b64(artist),
    songID: Number(id),
    songName: b64(name),
    trans: 1,
    trans_t: 0,
    type: 0,
  };

  try {
    const resp = await qmRequest<LyricResp>(
      "music.musichallSong.PlayLyricInfo",
      "GetPlayLyricInfo",
      baseParam,
    );

    const result: LyricResponse = { code: 200 };

    const mainDecrypted = tryDecrypt(resp.lyric);
    if (mainDecrypted) {
      if (resp.qrc_t === 0) {
        result.lrc = mainDecrypted;
      } else {
        result.qrc = mainDecrypted;
      }
    }

    if (result.qrc && !result.lrc) {
      try {
        const lrcResp = await qmRequest<LyricResp>(
          "music.musichallSong.PlayLyricInfo",
          "GetPlayLyricInfo",
          { ...baseParam, qrc: 0, qrc_t: 0 },
        );
        const lrcText = tryDecrypt(lrcResp.lyric);
        if (lrcText) result.lrc = lrcText;
      } catch {
        // 次级失败不影响主结果
      }
    }

    result.trans = tryDecrypt(resp.trans);
    result.roma = tryDecrypt(resp.roma);
    return result;
  } catch (err) {
    return {
      code: 500,
      message: err instanceof Error ? err.message : String(err),
    };
  }
};

export default lyric;
