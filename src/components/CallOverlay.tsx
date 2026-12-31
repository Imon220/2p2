import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Phone, PhoneOff, Video, VideoOff } from 'lucide-react';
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
}) => {
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);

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

  useEffect(() => {
    if (remoteAudioRef.current && remoteStream) {
      remoteAudioRef.current.srcObject = remoteStream;
      remoteAudioRef.current.play().catch(() => {});
    }
    if (remoteVideoRef.current && remoteStream) {
      remoteVideoRef.current.srcObject = remoteStream;
      remoteVideoRef.current.play().catch(() => {});
    }
  }, [remoteStream]);

  useEffect(() => {
    if (localVideoRef.current && localStream) {
      localVideoRef.current.srcObject = localStream;
      localVideoRef.current.play().catch(() => {});
    }
  }, [localStream]);

  const mins = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
  const secs = String(elapsedSec % 60).padStart(2, '0');
  const displayName = contact?.displayName || call.contactId;

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-between bg-[#0B1016] text-white p-6 pt-safe pb-safe">
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {call.mode === 'video' && call.status === 'active' && (
        <div className="absolute inset-0 overflow-hidden bg-slate-950">
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            className="h-full w-full object-cover"
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/65 via-transparent to-black/75" />
          {!call.isCameraOff && (
            <video
              ref={localVideoRef}
              autoPlay
              muted
              playsInline
              className="absolute right-4 top-20 h-36 w-24 rounded-2xl border border-white/20 object-cover shadow-lg"
            />
          )}
        </div>
      )}

      <div className="relative z-10 flex flex-col items-center pt-8 text-center">
        <p className="text-xs font-medium tracking-wide text-teal-400">
          Прямой P2P {call.mode === 'video' ? 'видеозвонок' : 'аудиозвонок'}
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
      </div>

      {!(call.mode === 'video' && call.status === 'active') && (
        <div className="relative z-10 flex flex-col items-center justify-center">
          <div className="flex h-28 w-28 items-center justify-center rounded-full bg-slate-800/90 text-3xl font-bold text-teal-400 ring-1 ring-white/10">
            {displayName.slice(0, 2).toUpperCase()}
          </div>
          {contact?.safetyWords && (
            <p className="mt-5 text-xs text-slate-400 font-mono">
              Ключ: {contact.safetyWords}
            </p>
          )}
        </div>
      )}

      <div className="relative z-10 flex items-center justify-center gap-5 pb-6">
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

            {call.mode === 'video' && (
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
