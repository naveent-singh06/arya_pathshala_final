import React, { useEffect, useRef, useState } from 'react';
import { youTubeEmbedUrl } from '../cms/youtube';
import { createWatchTimer } from './watchTimer';
import { createSessionController, SAVE_EVERY_MS } from './sessionClient';
import { loadYouTubeApi } from './youtubeApi';

// YouTube IFrame API player states.
const ENDED = 0;
const PLAYING = 1;
const PAUSED = 2;
const BUFFERING = 3;

/** The ordinary embed. Used for every lecture that is not tracked, and whenever tracking cannot start. */
export function PlainPlayer({ lecture }) {
  return (
    <div className="ap-video">
      <iframe key={lecture.id} title={lecture.title} src={youTubeEmbedUrl(lecture.youtubeVideoId)} allow="encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
    </div>
  );
}

/**
 * A YouTube player that counts real watch time and keeps a server-verified session.
 * Only lectures whose monitoring setting allows it use this; free lectures keep PlainPlayer.
 * Props are injectable (loadApi, makeController, makeTimer, now) so it can be tested without YouTube.
 */
export default function TrackedPlayer({ lecture, getToken, loadApi = loadYouTubeApi, makeController = createSessionController, makeTimer = createWatchTimer, now = Date.now, onPlayback }) {
  const holder = useRef(null);
  const [fallback, setFallback] = useState(false);
  const [resumedAt, setResumedAt] = useState(null);
  const [attendanceNote, setAttendanceNote] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let player = null;
    let tickId = null;
    let saveId = null;
    const timer = makeTimer();
    const controller = makeController({ lectureId: lecture.id, getToken, timer });
    const position = () => {
      try {
        return player && typeof player.getCurrentTime === 'function' ? Number(player.getCurrentTime()) : NaN;
      } catch (e) {
        return NaN;
      }
    };
    const signal = (s) => { try { if (onPlayback) onPlayback(s); } catch (e) { /* a listener must never break the player */ } };
    // Whether the page is in front of the student. The video is never paused for this: it only decides which watch time can count
    // towards attendance (the server decides everything else). Fake timers in tests may not know about visibility.
    const isVisible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';
    const syncVisibility = () => { if (typeof timer.setVisible === 'function') timer.setVisible(now(), position(), isVisible()); };
    const onVisibility = () => syncVisibility();
    const onHide = () => {
      timer.pause(now(), position());
      controller.end('left', { keepalive: true });
    };

    setFallback(false);
    setAttendanceNote(false);
    loadApi()
      .then((YT) => {
        if (cancelled || !holder.current) return;
        holder.current.innerHTML = '';
        const target = document.createElement('div');
        holder.current.appendChild(target);
        player = new YT.Player(target, {
          videoId: lecture.youtubeVideoId,
          host: 'https://www.youtube-nocookie.com',
          playerVars: { rel: 0 },
          width: '100%',
          height: '100%',
          events: {
            onReady: () => {
              // Resume where the server last saw this student really playing (never for a finished lecture).
              syncVisibility();
              Promise.resolve(controller.start()).then(() => {
                if (cancelled || !player) return;
                const a = typeof controller.attendance === 'function' ? controller.attendance() : null;
                if (a && (a.state === 'pending' || a.state === 'eligible')) setAttendanceNote(true); // only when the server says attendance applies
                const p = typeof controller.progress === 'function' ? controller.progress() : null;
                const at = p && Number(p.resumePositionSeconds);
                if (at > 5 && !p.completed && typeof player.seekTo === 'function') {
                  try { player.seekTo(at, true); setResumedAt(Math.round(at)); } catch (e) { /* playback simply starts at 0:00 */ }
                }
              }).catch(() => {});
            },
            onStateChange: (e) => {
              const at = now();
              const pos = position();
              if (e.data === PLAYING) { timer.play(at, pos); signal('playing'); }
              else if (e.data === PAUSED || e.data === BUFFERING) { timer.pause(at, pos); signal('paused'); }
              else if (e.data === ENDED) {
                timer.end(at, pos);
                controller.save();
                signal('ended');
              }
            },
            onPlaybackRateChange: (e) => {
              timer.setRate(now(), position(), e.data);
            },
            onError: () => {
              timer.pause(now(), position());
              signal('paused');
            },
          },
        });
        tickId = setInterval(() => timer.tick(now(), position()), 1000);
        saveId = setInterval(() => controller.save(), SAVE_EVERY_MS);
        window.addEventListener('pagehide', onHide);
        document.addEventListener('visibilitychange', onVisibility);
      })
      .catch(() => {
        if (!cancelled) setFallback(true);
      });

    return () => {
      cancelled = true;
      clearInterval(tickId);
      clearInterval(saveId);
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onVisibility);
      timer.pause(now(), position());
      signal('paused');
      controller.end('left');
      try {
        if (player && typeof player.destroy === 'function') player.destroy();
      } catch (e) {
        // the player is already gone
      }
    };
    // The lecture id decides everything here; the injected helpers are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lecture.id, lecture.youtubeVideoId]);

  if (fallback) return <PlainPlayer lecture={lecture} />;
  const mmss = (n) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
  return (
    <>
      <div className="ap-video" ref={holder} aria-label={lecture.title} />
      {attendanceNote && <p className="ap-muted" role="note">Attendance counts only the time this tab is in front of you. The video keeps playing if you switch away, but that time will not count.</p>}
      {resumedAt !== null && <p className="ap-muted" role="status">Resumed from {mmss(resumedAt)}, where you left off.</p>}
    </>
  );
}
