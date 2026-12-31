import React, { useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  SwitchCamera,
  Video,
  VideoOff,
  Volume2,
} from 'lucide-react';
import type { ActiveCall, Contact } from '../types';

interface CallOverlayProps {
  call: ActiveCall;
  contact?: Contact;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  onAccept: () => void;
  onEndOrDecline: () => void;
  onToggleMute: () => void;
  onToggleCamera: () => void;
  onSwitchCamera: () => void;
}

function getInitials(name: string): string {
  return Array.from(name.trim()).slice(0, 2).join('').toUpperCase() || '??';
}

export const CallOverlay: React.FC<CallOverlayProps> = ({
  call,
  contact,
  localStream,
  remoteStream,
  onAccept,
  onEndOrDecline,
  onToggleMute,
  onToggleCamera,
  onSwitchCamera,
}) => {
  const mainVideoRef = useRef<HTMLVideoElement | null>(null);
  const pipVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);

  const [elapsedSec, setElapsedSec] = useState(0);
  const [swapped, setSwapped] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);

  const isVideoCall = call.mode === 'video';
  const showVideoLayout =
    isVideoCall && (call.status === 'active' || call.direction === 'outgoing');
  const isFrontCamera = (call.cameraFacing || 'user') === 'user';
  const hasRemoteVideo =
    !!remoteStream &&
    remoteStream.getVideoTracks().some((t) => t.readyState === 'live');
  const hasLocalVideo =
    !!localStream &&
    localStream.getVideoTracks().some((t) => t.readyState === 'live');

  // Call duration timer
  useEffect(() => {
    if (call.status !== 'active' || !call.startedAt) {
      setElapsedSec(0);
      return;
    }
    const update = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - call.startedAt!) / 1000)));
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [call.status, call.startedAt]);

  // Keep phone screen awake during calls
  useEffect(() => {
    let sentinel: { release: () => Promise<void> } | null = null;
    let cancelled = false;

    const acquire = async () => {
      try {
        const wl = (navigator as unknown as {
          wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
        }).wakeLock;
        if (wl) {
          const s = await wl.request('screen');
          if (cancelled) {
            await s.release().catch(() => {});
          } else {
            sentinel = s;
          }
        }
      } catch {
        // Wake Lock not supported or denied
      }
    };

    acquire();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') acquire();
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      if (sentinel) sentinel.release().catch(() => {});
    };
  }, []);

  // Reset PiP swap when call changes
  useEffect(() => {
    setSwapped(false);
    setAudioBlocked(false);
  }, [call.callId]);

  // Bind audio-only remote stream cleanly (video calls play audio directly via the remote <video> element to avoid mobile echo/doubling)
  useEffect(() => {
    if (isVideoCall) return;
    const el = remoteAudioRef.current;
    if (!el || !remoteStream) return;
    if (el.srcObject !== remoteStream) {
      el.srcObject = remoteStream;
    }
    el.play()
      .then(() => setAudioBlocked(false))
      .catch(() => setAudioBlocked(true));
  }, [isVideoCall, remoteStream, call.status]);

  // Determine which stream goes to main vs small PiP window
  const showLocalAsMain =
    call.status === 'ringing' && call.direction === 'outgoing' ? true : swapped;

  const mainStream = showLocalAsMain ? localStream : remoteStream;
  const pipStream = showLocalAsMain ? remoteStream : localStream;

  // Bind main video element reliably whenever stream, layout, swap, or camera state changes
  useEffect(() => {
    const el = mainVideoRef.current;
    if (!el || !showVideoLayout) return;
    if (el.srcObject !== (mainStream || null)) {
      el.srcObject = mainStream || null;
    }
    if (mainStream) {
      el.play()
        .then(() => {
          if (!showLocalAsMain) setAudioBlocked(false);
        })
        .catch(() => {
          if (!showLocalAsMain) setAudioBlocked(true);
        });
    }
  }, [mainStream, showVideoLayout, showLocalAsMain, call.status, call.isCameraOff, hasLocalVideo, hasRemoteVideo]);

  // Bind small PiP video element reliably whenever stream, layout, swap, or camera state changes
  useEffect(() => {
    const el = pipVideoRef.current;
    if (!el || !showVideoLayout || call.status !== 'active') return;
    if (el.srcObject !== (pipStream || null)) {
      el.srcObject = pipStream || null;
    }
    if (pipStream) {
      el.play().catch(() => {});
    }
  }, [pipStream, showVideoLayout, showLocalAsMain, call.status, call.isCameraOff, hasLocalVideo, hasRemoteVideo]);

  const handleManualUnlockAudio = () => {
    const target = isVideoCall
      ? showLocalAsMain
        ? pipVideoRef.current
        : mainVideoRef.current
      : remoteAudioRef.current;
    if (target) {
      target.play().then(() => setAudioBlocked(false)).catch(() => {});
    }
  };

  const mins = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
  const secs = String(elapsedSec % 60).padStart(2, '0');
  const displayName = contact?.displayName || call.contactId;

  const mainShowsVideo = showLocalAsMain
    ? hasLocalVideo && !call.isCameraOff
    : hasRemoteVideo;
  const pipShowsVideo = showLocalAsMain
    ? hasRemoteVideo
    : hasLocalVideo && !call.isCameraOff;

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-between bg-[#0B1016] text-white p-6 pt-safe pb-safe">
      {/* Hidden audio element strictly for audio-only calls (prevents echo in video calls) */}
      {!isVideoCall && (
        <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />
      )}

      {/* Video Stage */}
      {showVideoLayout && (
        <div className="absolute inset-0 overflow-hidden bg-slate-950">
          <video
            ref={mainVideoRef}
            autoPlay
            playsInline
            muted={showLocalAsMain}
            className={`h-full w-full object-cover transition-opacity duration-200 ${
              showLocalAsMain && isFrontCamera ? '-scale-x-100' : ''
            } ${mainShowsVideo ? 'opacity-100' : 'opacity-0'}`}
          />

          {/* Subtle scrim so controls and name stay readable over video */}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/65 via-transparent to-black/75" />

          {/* Small PiP Window (tap to swap main/small video) */}
          {call.status === 'active' && (
            <button
              type="button"
              onClick={() => setSwapped((prev) => !prev)}
              aria-label="Поменять местами окна видео"
              title="Нажмите, чтобы поменять местами"
              className="absolute right-4 top-20 z-20 h-36 w-24 sm:h-44 sm:w-32 overflow-hidden rounded-2xl border border-white/25 bg-slate-900 shadow-xl transition active:scale-95"
            >
              <video
                ref={pipVideoRef}
                autoPlay
                playsInline
                muted={!showLocalAsMain}
                className={`h-full w-full object-cover transition-opacity duration-200 ${
                  !showLocalAsMain && isFrontCamera ? '-scale-x-100' : ''
                } ${pipShowsVideo ? 'opacity-100' : 'opacity-0'}`}
              />
              {!pipShowsVideo && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-slate-900 text-slate-300">
                  {!showLocalAsMain && call.isCameraOff ? (
                    <>
                      <VideoOff className="h-5 w-5 text-slate-400" />
                      <span className="text-[10px]">Камера выкл</span>
                    </>
                  ) : (
                    <span className="text-sm font-bold text-teal-400">
                      {getInitials(displayName)}
                    </span>
                  )}
                </div>
              )}
              <span className="pointer-events-none absolute bottom-1.5 left-1.5 rounded-md bg-black/55 px-1.5 py-0.5 text-[10px] font-medium text-white/90">
                {showLocalAsMain ? displayName.slice(0, 10) : 'Вы'}
              </span>
            </button>
          )}
        </div>
      )}

      {/* Top Call Info */}
      <div className="relative z-10 flex flex-col items-center pt-8 text-center">
        <p className="text-xs font-medium tracking-wide text-teal-400">
          Прямой P2P {isVideoCall ? 'видеозвонок' : 'аудиозвонок'}
        </p>
        <h2 className="mt-2 text-2xl font-bold tracking-tight text-white">
          {displayName}
        </h2>
        <p className="mt-1.5 font-mono text-sm text-slate-300 tabular-nums">
          {call.status === 'ringing'
            ? call.direction === 'incoming'
              ? 'Входящий вызов...'
              : 'Вызов...'
            : `${mins}:${secs}`}
        </p>

        {audioBlocked && call.status === 'active' && (
          <button
            type="button"
            onClick={handleManualUnlockAudio}
            className="mt-3 inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-teal-600 px-4 py-2 text-xs font-semibold text-white shadow-lg"
          >
            <Volume2 className="h-4 w-4" />
            <span>Включить звук</span>
          </button>
        )}
      </div>

      {/* Center Avatar Fallback (shown for audio calls, incoming ringing, or while main video track isn't live) */}
      {(!showVideoLayout || !mainShowsVideo) && (
        <div className="relative z-10 flex flex-col items-center justify-center">
          <div className="flex h-28 w-28 items-center justify-center rounded-full bg-slate-800/90 text-3xl font-bold text-teal-400 ring-1 ring-white/10">
            {getInitials(displayName)}
          </div>
          {showVideoLayout && call.status === 'active' && (
            <p className="mt-3 text-xs text-slate-300">
              {showLocalAsMain && call.isCameraOff
                ? 'Ваша камера выключена'
                : 'Ожидание видео собеседника...'}
            </p>
          )}
          {contact?.safetyWords && call.status === 'ringing' && (
            <p className="mt-5 text-xs text-slate-400 font-mono">
              Ключ: {contact.safetyWords}
            </p>
          )}
        </div>
      )}

      {/* Bottom Controls */}
      <div className="relative z-10 flex items-center justify-center gap-4 pb-6">
        {call.direction === 'incoming' && call.status === 'ringing' ? (
          <>
            <button
              type="button"
              onClick={onEndOrDecline}
              aria-label="Отклонить звонок"
              className="flex h-16 w-16 items-center justify-center rounded-full bg-rose-600 text-white shadow-lg transition hover:bg-rose-500 active:scale-95"
            >
              <PhoneOff className="h-6 w-6" />
            </button>
            <button
              type="button"
              onClick={onAccept}
              aria-label="Принять звонок"
              className="flex h-16 w-16 items-center justify-center rounded-full bg-teal-600 text-white shadow-lg transition hover:bg-teal-500 active:scale-95"
            >
              <Phone className="h-6 w-6" />
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={onToggleMute}
              aria-label={call.isMuted ? 'Включить микрофон' : 'Выключить микрофон'}
              className={`flex h-14 w-14 items-center justify-center rounded-full transition active:scale-95 ${
                call.isMuted
                  ? 'bg-white text-slate-900'
                  : 'bg-slate-800/90 text-white hover:bg-slate-700'
              }`}
            >
              {call.isMuted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
            </button>

            {isVideoCall && (
              <>
                <button
                  type="button"
                  onClick={onToggleCamera}
                  aria-label={call.isCameraOff ? 'Включить камеру' : 'Выключить камеру'}
                  className={`flex h-14 w-14 items-center justify-center rounded-full transition active:scale-95 ${
                    call.isCameraOff
                      ? 'bg-white text-slate-900'
                      : 'bg-slate-800/90 text-white hover:bg-slate-700'
                  }`}
                >
                  {call.isCameraOff ? <VideoOff className="h-5 w-5" /> : <Video className="h-5 w-5" />}
                </button>

                <button
                  type="button"
                  onClick={onSwitchCamera}
                  disabled={call.isCameraOff}
                  aria-label="Переключить камеру"
                  title="Фронтальная / основная камера"
                  className="flex h-14 w-14 items-center justify-center rounded-full bg-slate-800/90 text-white transition hover:bg-slate-700 active:scale-95 disabled:opacity-40"
                >
                  <SwitchCamera className="h-5 w-5" />
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onEndOrDecline}
              aria-label="Завершить звонок"
              className="flex h-16 w-16 items-center justify-center rounded-full bg-rose-600 text-white shadow-lg transition hover:bg-rose-500 active:scale-95"
            >
              <PhoneOff className="h-6 w-6" />
            </button>
          </>
        )}
      </div>
    </div>
  );
};
