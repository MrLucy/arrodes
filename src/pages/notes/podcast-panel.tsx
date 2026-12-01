import { AudioLines, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";

const placeholderEpisodes = [
  { id: "ep-1", title: "项目启动会记录 · 播客版", time: "6:12" },
  { id: "ep-2", title: "灵感速记 · 播客版", time: "2:48" },
  { id: "ep-3", title: "周报草稿 · 播客版", time: "4:05" },
];

export function NotePodcastPanel() {
  const [playing, setPlaying] = useState(false);

  return (
    <div className="notes-panel-body notes-podcast">
      <div className="notes-podcast-cover">
        <AudioLines aria-hidden="true" className="size-5 stroke-[1.5]" />
        <div className="notes-podcast-cover-text">
          <span className="notes-podcast-title">项目启动会记录</span>
          <span className="notes-podcast-subtitle">AI 播客 · 6:12</span>
        </div>
      </div>

      <div className="notes-podcast-progress">
        <div
          aria-label="播放进度"
          aria-valuemax={372}
          aria-valuemin={0}
          aria-valuenow={92}
          className="notes-podcast-track"
          role="progressbar"
        >
          <span style={{ width: "25%" }} />
        </div>
        <div className="notes-podcast-times">
          <span>1:32</span>
          <span>6:12</span>
        </div>
      </div>

      <div className="notes-podcast-controls">
        <span aria-hidden="true" />
        <div className="notes-podcast-transport">
          <Button
            aria-label="上一段"
            className="notes-podcast-control"
            size="icon-sm"
            title="上一段"
            variant="ghost"
          >
            <SkipBack aria-hidden="true" className="size-4" />
          </Button>
          <Button
            aria-label={playing ? "暂停" : "播放"}
            className="notes-podcast-play"
            onClick={() => setPlaying((value) => !value)}
            size="icon-sm"
            title={playing ? "暂停" : "播放"}
            variant="default"
          >
            {playing ? (
              <Pause aria-hidden="true" className="size-4" />
            ) : (
              <Play aria-hidden="true" className="size-4" />
            )}
          </Button>
          <Button
            aria-label="下一段"
            className="notes-podcast-control"
            size="icon-sm"
            title="下一段"
            variant="ghost"
          >
            <SkipForward aria-hidden="true" className="size-4" />
          </Button>
        </div>
        <span className="notes-podcast-speed">1.0×</span>
      </div>

      <section className="notes-panel-section">
        <h3>播放列表</h3>
        <ul
          aria-label="播客剧集"
          className="notes-podcast-episodes"
          role="list"
        >
          {placeholderEpisodes.map((episode, index) => (
            <li
              className="notes-podcast-episode"
              data-active={index === 0 ? "true" : undefined}
              key={episode.id}
            >
              <span className="notes-podcast-episode-index">{index + 1}</span>
              <span className="notes-podcast-episode-title">
                {episode.title}
              </span>
              <span className="notes-podcast-episode-time">{episode.time}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
