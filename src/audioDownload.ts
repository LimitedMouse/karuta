// A cancelled round never retries. Download retries are separate from playback
// permission errors, which still need a user gesture in some browsers.
export async function downloadAudio(url: string, signal: AbortSignal): Promise<ArrayBuffer> {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(4500)]) });
      if (!response.ok) {
        if (![408, 429, 500, 502, 503, 504].includes(response.status))
          throw new PermanentAudioError(`Audio HTTP ${response.status}`);
        throw new Error(`Audio HTTP ${response.status}`);
      }
      return await response.arrayBuffer();
    } catch (error) {
      if (signal.aborted || error instanceof PermanentAudioError || attempt >= 2) throw error;
      await new Promise<void>((resolve, reject) => {
        const abort = () => { clearTimeout(timer); reject(signal.reason); };
        const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); },
          700 * (attempt + 1) + Math.random() * 600);
        signal.addEventListener('abort', abort, { once: true });
      });
    }
  }
}
class PermanentAudioError extends Error {}
