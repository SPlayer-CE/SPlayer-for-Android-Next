/**
 * 排行榜
 * module: musicToplist.ToplistInfoServer / GetDetail
 */

import { isExplicitLabel, stripExplicitLabel } from "@shared/utils/explicit";
import { formatSingerName } from "../core/config";
import { qmRequest } from "../core/request";
import type { QMModule } from "../core/types";

interface ToplistSong {
  songInfo?: {
    id?: number;
    mid?: string;
    title?: string;
    interval?: number;
    singer?: Array<{ name?: string; mid?: string }>;
    album?: { name?: string; mid?: string };
  };
}

const leaderboard: QMModule = async (params) => {
  const { topid, period = "", limit = 50, offset = 0 } = params;

  const data = await qmRequest<{
    title?: string;
    titleDetail?: string;
    updateTime?: string;
    headPicUrl?: string;
    songInfoList?: ToplistSong[];
  }>(
    "musicToplist.ToplistInfoServer",
    "GetDetail",
    {
      topid,
      num: limit,
      offset,
      period,
    },
    { auth: false },
  );

  const songs = (data?.songInfoList ?? [])
    .map((item) => item.songInfo)
    .filter((song): song is NonNullable<ToplistSong["songInfo"]> => !!song)
    .map((song) => {
      const rawTitle = song.title ?? "";
      const explicit = isExplicitLabel(rawTitle);
      return {
        id: String(song.id ?? ""),
        mid: song.mid ?? "",
        name: explicit ? stripExplicitLabel(rawTitle) : rawTitle,
        explicit: explicit || undefined,
        artist: formatSingerName(song.singer),
        album: song.album?.name ?? "",
        albumMid: song.album?.mid ?? "",
        duration: (song.interval ?? 0) * 1000,
      };
    });

  return {
    code: 200,
    title: data?.title ?? "",
    subTitle: data?.titleDetail ?? "",
    updateTime: data?.updateTime ?? "",
    cover: data?.headPicUrl ?? "",
    songs,
  };
};

export default leaderboard;
