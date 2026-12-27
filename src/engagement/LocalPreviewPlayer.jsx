import React, { useEffect, useRef, useState } from 'react';
import { loadYouTubeApi } from './youtubeApi';
import { createWatchTimer } from './watchTimer';
import { PlainPlayer } from './TrackedPlayer';
import { formatDuration } from './progressClient';
import { recordLocalLectureProgress } from '../cms/localPreview';

// Local-only player: no Firebase, no camera, no persistent account progress.
export default function LocalPreviewPlayer({ lecture, loadApi = loadYouTubeApi, persistLocal = true }) {
  const { id, title, topicId, youtubeVideoId } = lecture;
  const holder = useRef(null);
  const [snapshot, setSnapshot] = useState({ duration: null, watched: 0, percent: null });
  const [fallback, setFallback] = useState(false);
  useEffect(() => {
    let disposed = false;
    let player;
    let interval;
    const timer = createWatchTimer();
    let previousRanges = "";
    const pos = () => { try { return Number(player?.getCurrentTime()); } catch (e) { return NaN; } };
    const update = () => {
      if (disposed || !player) return;
      let duration = null;
      try { const d = Number(player.getDuration()); if (Number.isFinite(d) && d > 0) duration = d; } catch (e) {}
      timer.tick(Date.now(), pos());
      const ranges = timer.coverage();
      const signature = JSON.stringify(ranges);
      if (persistLocal && duration && ranges.length && signature !== previousRanges) { recordLocalLectureProgress({ id, title, topicId }, duration, ranges); previousRanges = signature; }
      const covered = ranges.reduce((n, [a,b]) => n + (duration ? Math.max(0, Math.min(b, duration) - Math.min(a, duration)) : 0), 0);
      setSnapshot({ duration, watched: timer.seconds(), percent: duration ? Math.min(100, Math.floor(100 * covered / duration)) : null });
    };
    loadApi().then(YT => {
      if (disposed || !holder.current) return;
      const target = document.createElement('div');
      holder.current.replaceChildren(target);
      player = new YT.Player(target, {
        videoId: youtubeVideoId, host: 'https://www.youtube-nocookie.com', width: '100%', height: '100%',
        playerVars: { rel: 0 },
        events: {
          onReady: update,
          onStateChange: e => {
            if (e.data === 1) timer.play(Date.now(), pos());
            else timer.pause(Date.now(), pos());
            update();
          },
          onPlaybackRateChange: e => timer.setRate(Date.now(), pos(), e.data),
          onError: () => { timer.pause(Date.now(), pos()); update(); }
        }
      });
      interval = setInterval(update, 1000);
    }).catch(() => { if (!disposed) setFallback(true); });
    return () => { disposed = true; clearInterval(interval); try { player?.destroy(); } catch (e) {} };
  }, [id, title, topicId, youtubeVideoId, loadApi, persistLocal]);
  return (
    <>
      {fallback ? <PlainPlayer lecture={lecture} /> : <div className="ap-video" ref={holder} aria-label={lecture.title} />}
      <section className="ap-card ap-panel" aria-label="Local live playback progress">
        <h3>Live lecture progress <span className="ap-badge">{persistLocal ? "Local only" : "This session only"}</span></h3>
        <dl className="ft-status">
          <div className="ft-row"><dt>Lecture length</dt><dd>{snapshot.duration ? formatDuration(snapshot.duration) : 'Waiting for video'}</dd></div>
          <div className="ft-row"><dt>Watched</dt><dd>{formatDuration(snapshot.watched)} · {snapshot.percent === null ? '—' : snapshot.percent + '%'}</dd></div>
        </dl>
        {!persistLocal && <p className="ap-muted">Playback time and coverage only. This preview does not save account progress or measure attention.</p>}{fallback && <p role="status">Playback measurement unavailable. You can still watch the video.</p>}
      </section>
    </>
  );
}