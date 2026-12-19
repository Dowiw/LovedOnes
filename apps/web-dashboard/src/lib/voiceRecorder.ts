export const VOICE_EQUALIZER_BAR_COUNT = 12;
export const VOICE_BASELINE_LEVEL = 0.08;
export const MAX_VOICE_DURATION_MS = 120_000;

export function createBaselineVoiceLevels(): number[] {
  return Array(VOICE_EQUALIZER_BAR_COUNT).fill(VOICE_BASELINE_LEVEL);
}

export interface VoiceRecorderCallbacks {
  onLevels: (levels: number[]) => void;
  onElapsedMs: (ms: number) => void;
  onRecorded: (file: File, durationMs: number) => void;
  onStopped: () => void;
  onError: (message: string) => void;
}

export interface ActiveVoiceRecorderHandle {
  stop: (cancel?: boolean) => void;
}

/**
 * Starts browser microphone recording paired with an AudioContext FFT sampler
 * that drives responsive equalizer bars.
 */
export async function startVoiceMemoRecorder(
  callbacks: VoiceRecorderCallbacks,
): Promise<ActiveVoiceRecorderHandle | null> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices?.getUserMedia ||
    typeof MediaRecorder === 'undefined'
  ) {
    callbacks.onError('Microphone voice recording is unavailable in this browser.');
    return null;
  }

  let stream: MediaStream | null = null;
  let audioCtx: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  let rafId: number | null = null;
  let timerId: number | null = null;
  let recorder: MediaRecorder | null = null;
  let cancelled = false;
  let cleanedUp = false;
  const chunks: Blob[] = [];

  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    if (rafId !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    analyser = null;
    if (audioCtx) {
      void audioCtx.close().catch(() => {});
      audioCtx = null;
    }
    if (timerId !== null && typeof window !== 'undefined') {
      window.clearInterval(timerId);
      timerId = null;
    }
    if (stream) {
      for (const track of stream.getTracks()) {
        track.stop();
      }
      stream = null;
    }
    recorder = null;
    callbacks.onElapsedMs(0);
    callbacks.onLevels(createBaselineVoiceLevels());
    callbacks.onStopped();
  };

  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        audioCtx = new AudioCtx();
        if (audioCtx.state === 'suspended') {
          void audioCtx.resume().catch(() => {});
        }
        const source = audioCtx.createMediaStreamSource(stream);
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 64;
        analyser.smoothingTimeConstant = 0.65;
        source.connect(analyser);

        const freqData = new Uint8Array(analyser.frequencyBinCount);
        const timeData = new Uint8Array(analyser.fftSize);
        let lastTick = 0;

        const sampleLevels = (now: number) => {
          if (!analyser) return;
          if (now - lastTick >= 45) {
            lastTick = now;
            analyser.getByteFrequencyData(freqData);
            analyser.getByteTimeDomainData(timeData);
            let sumSq = 0;
            for (let i = 0; i < timeData.length; i += 1) {
              const norm = (timeData[i]! - 128) / 128;
              sumSq += norm * norm;
            }
            const rms = Math.sqrt(sumSq / timeData.length);
            const boost = Math.min(1, rms * 5.2);
            const nextBars = Array.from({ length: VOICE_EQUALIZER_BAR_COUNT }, (_, idx) => {
              const bin = freqData[Math.min(freqData.length - 1, idx + 1)] ?? 0;
              const freqNorm = bin / 255;
              const centerBias = 1 - Math.abs(idx - 5.5) / 8.5;
              const combined = Math.max(boost * (0.55 + centerBias * 0.45), freqNorm * 0.9);
              return Math.max(VOICE_BASELINE_LEVEL, Math.min(1, combined));
            });
            callbacks.onLevels(nextBars);
          }
          rafId = window.requestAnimationFrame(sampleLevels);
        };
        rafId = window.requestAnimationFrame(sampleLevels);
      }
    } catch {
      // AudioContext equalizer is optional; keep MediaRecorder active
    }

    const preferred = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/ogg;codecs=opus',
      'audio/mp4',
    ];
    const mimeType = preferred.find((t) => MediaRecorder.isTypeSupported(t)) || '';
    recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    const startedAt = Date.now();

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    recorder.onstop = () => {
      const durationMs = Math.max(500, Date.now() - startedAt);
      const recMime =
        (recorder?.mimeType || mimeType || 'audio/webm').split(';')[0]?.trim() || 'audio/webm';
      const ext = recMime.includes('ogg') ? 'ogg' : recMime.includes('mp4') ? 'm4a' : 'webm';
      const filename = `voice-memo-${Date.now()}.${ext}`;
      const voiceFile = new File(chunks, filename, { type: recMime });
      const wasCancelled = cancelled;
      cleanup();
      if (wasCancelled) return;
      if (voiceFile.size === 0) {
        callbacks.onError('No audio recorded — try recording a little longer.');
        return;
      }
      callbacks.onRecorded(voiceFile, durationMs);
    };

    recorder.start(250);
    callbacks.onElapsedMs(0);
    timerId = window.setInterval(() => {
      const elapsed = Date.now() - startedAt;
      callbacks.onElapsedMs(elapsed);
      if (elapsed >= MAX_VOICE_DURATION_MS && recorder && recorder.state !== 'inactive') {
        recorder.stop();
      }
    }, 200);

    return {
      stop(cancel = false) {
        cancelled = cancel;
        if (recorder && recorder.state !== 'inactive') {
          recorder.stop();
        } else {
          cleanup();
        }
      },
    };
  } catch (err) {
    cleanup();
    callbacks.onError(err instanceof Error ? err.message : 'Microphone permission denied');
    return null;
  }
}
