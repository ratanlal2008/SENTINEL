import { useCallback, useEffect, useRef, useState } from 'react';
import { sentinelChatApi } from '../lib/chatApi';
import type {
  DetectedLanguageResult,
  ResolvedLanguageCode,
  SupportedLanguageCode,
} from '../shared/chatTypes';

export type VoicePhase = 'idle' | 'listening' | 'transcribing' | 'synthesizing' | 'speaking';

interface UseSentinelVoiceOptions {
  role: 'admin' | 'engineer' | 'viewer';
  actor: string;
  preferredLanguage: SupportedLanguageCode;
  activeLanguage: ResolvedLanguageCode;
  onTranscriptReady: (transcript: string, detectedLanguage: DetectedLanguageResult) => void;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = String(reader.result ?? '');
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx < 0) {
        reject(new Error('Failed to encode recorded audio.'));
        return;
      }
      resolve(dataUrl.slice(commaIdx + 1));
    };
    reader.onerror = () => reject(new Error('Failed to read recorded audio blob.'));
    reader.readAsDataURL(blob);
  });
}

function pickSupportedRecorderMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/wav',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

export function useSentinelVoice(options: UseSentinelVoiceOptions) {
  const { role, actor, preferredLanguage, activeLanguage, onTranscriptReady } = options;

  const [phase, setPhase] = useState<VoicePhase>('idle');
  const [muted, setMuted] = useState(false);
  const [voiceModeAutoSpeak, setVoiceModeAutoSpeak] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [audioLevel, setAudioLevel] = useState(0);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  const cleanupRecording = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
    setAudioLevel(0);
  }, []);

  const stopSpeaking = useCallback(() => {
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.currentTime = 0;
      audioElRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    setSpeakingMessageId(null);
    setPhase((prev) => (prev === 'speaking' || prev === 'synthesizing' ? 'idle' : prev));
  }, []);

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      if (audioElRef.current) {
        audioElRef.current.muted = next;
      }
      return next;
    });
  }, []);

  const stopListening = useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    } else {
      cleanupRecording();
      setPhase('idle');
    }
  }, [cleanupRecording]);

  const startListening = useCallback(async () => {
    setVoiceError(null);

    // Interrupt any active AI speech immediately when user speaks
    stopSpeaking();

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setVoiceError(
        'Microphone capture is not supported in this browser environment. Please use a modern browser with microphone access.'
      );
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      setVoiceError('Audio recording (MediaRecorder) is unavailable in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      mediaStreamRef.current = stream;

      // Live microphone volume visualizer
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          audioCtxRef.current = ctx;
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          source.connect(analyser);
          const dataArray = new Uint8Array(analyser.frequencyBinCount);
          const tick = () => {
            analyser.getByteFrequencyData(dataArray);
            let sum = 0;
            for (let i = 0; i < dataArray.length; i++) sum += dataArray[i];
            const avg = sum / dataArray.length;
            setAudioLevel(Math.min(100, Math.round((avg / 128) * 100)));
            rafRef.current = requestAnimationFrame(tick);
          };
          rafRef.current = requestAnimationFrame(tick);
        }
      } catch {
        // Visualizer is optional; recording still proceeds cleanly
      }

      const mimeType = pickSupportedRecorderMimeType();
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      audioChunksRef.current = [];

      recorder.ondataavailable = (evt) => {
        if (evt.data && evt.data.size > 0) {
          audioChunksRef.current.push(evt.data);
        }
      };

      recorder.onstop = async () => {
        const actualMime = (recorder.mimeType || mimeType || 'audio/webm').split(';')[0];
        const blob = new Blob(audioChunksRef.current, { type: actualMime });
        cleanupRecording();

        if (blob.size < 400) {
          setPhase('idle');
          setVoiceError('Recording was too short. Hold or speak clearly before stopping.');
          return;
        }

        setPhase('transcribing');
        try {
          const audioBase64 = await blobToBase64(blob);
          const result = await sentinelChatApi.transcribeAudio(
            {
              audioBase64,
              mimeType: actualMime,
              preferredLanguage,
              sessionLanguage: activeLanguage,
            },
            role,
            actor
          );
          setPhase('idle');
          onTranscriptReady(result.transcript, result.detectedLanguage);
        } catch (err) {
          setPhase('idle');
          setVoiceError(err instanceof Error ? err.message : 'Multilingual speech recognition failed.');
        }
      };

      recorder.onerror = () => {
        cleanupRecording();
        setPhase('idle');
        setVoiceError('Microphone recording encountered an error. Please retry.');
      };

      recorder.start(250);
      setPhase('listening');
    } catch (err) {
      cleanupRecording();
      setPhase('idle');
      const raw = err instanceof Error ? err.message : String(err);
      if (raw.toLowerCase().includes('permission') || raw.toLowerCase().includes('denied') || raw.includes('NotAllowedError')) {
        setVoiceError('Microphone permission was denied. Allow microphone access in your browser to use Voice Assistant.');
      } else if (raw.includes('NotFoundError') || raw.toLowerCase().includes('device')) {
        setVoiceError('No microphone device was detected on this system.');
      } else {
        setVoiceError(`Unable to start microphone: ${raw}`);
      }
    }
  }, [activeLanguage, actor, cleanupRecording, onTranscriptReady, preferredLanguage, role, stopSpeaking]);

  const speakText = useCallback(
    async (text: string, language: ResolvedLanguageCode, messageId: string) => {
      setVoiceError(null);

      // Clicking speak on the currently speaking message stops/interrupts it
      if (speakingMessageId === messageId && (phase === 'speaking' || phase === 'synthesizing')) {
        stopSpeaking();
        return;
      }

      stopSpeaking();
      setSpeakingMessageId(messageId);
      setPhase('synthesizing');

      try {
        const res = await sentinelChatApi.synthesizeSpeech({ text, language }, role, actor);
        const binary = atob(res.audioBase64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }
        const blob = new Blob([bytes], { type: res.mimeType || 'audio/wav' });
        const url = URL.createObjectURL(blob);
        audioUrlRef.current = url;

        const audio = new Audio(url);
        audio.muted = mutedRef.current;
        audioElRef.current = audio;

        audio.onended = () => {
          stopSpeaking();
        };
        audio.onerror = () => {
          stopSpeaking();
          setVoiceError('Audio playback failed in this browser.');
        };

        setPhase('speaking');
        await audio.play();
      } catch (err) {
        stopSpeaking();
        setVoiceError(err instanceof Error ? err.message : 'Multilingual speech synthesis failed.');
      }
    },
    [actor, phase, role, speakingMessageId, stopSpeaking]
  );

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      cleanupRecording();
      stopSpeaking();
    };
  }, [cleanupRecording, stopSpeaking]);

  return {
    phase,
    muted,
    voiceModeAutoSpeak,
    setVoiceModeAutoSpeak,
    speakingMessageId,
    audioLevel,
    voiceError,
    clearVoiceError: () => setVoiceError(null),
    startListening,
    stopListening,
    speakText,
    stopSpeaking,
    toggleMute,
  };
}
