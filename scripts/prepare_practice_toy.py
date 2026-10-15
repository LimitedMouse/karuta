"""Fit the full 40-second practice library into a standalone Toy package."""
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import subprocess
import imageio_ffmpeg
from mutagen.mp3 import MP3

ROOT = Path(__file__).resolve().parents[1]

def main(output='dist-practice-toy'):
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    songs = json.loads((ROOT / 'src/songs.json').read_text(encoding='utf-8'))
    def convert(song):
        relative = song['audio'].lstrip('/')
        source = ROOT / 'public' / relative
        target = ROOT / output / relative
        if target.parent != ROOT / output / 'audio':
            raise ValueError(f'Invalid song path: {relative}')
        subprocess.run([ffmpeg, '-hide_banner', '-loglevel', 'error', '-y', '-i', str(source),
                        '-t', '40', '-map', '0:a:0', '-c:a', 'libmp3lame', '-b:a', '48k',
                        '-ar', '44100', '-ac', '2', '-threads', '1', '-map_metadata', '-1', str(target)], check=True)
        info = MP3(target).info
        if not 39.9 <= info.length <= 40.1 or info.channels != 2:
            raise ValueError(f'Invalid practice audio: {relative}')
        return target.stat().st_size
    with ThreadPoolExecutor(max_workers=4) as pool:
        sizes = list(pool.map(convert, songs))
    print(f'Toy practice: {len(sizes)} full 40-second clips at 48 kbps; {sum(sizes):,} bytes; local sources unchanged')

if __name__ == '__main__':
    main()
