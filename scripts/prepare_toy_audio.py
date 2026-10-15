"""Keep 15-second library previews in Toy; game audio stays intact in public/."""
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import subprocess

import imageio_ffmpeg
from mutagen.mp3 import MP3

ROOT = Path(__file__).resolve().parents[1]


def main():
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    songs = json.loads((ROOT / 'src/songs.json').read_text(encoding='utf-8'))

    def preview(song):
        relative = song['audio'].lstrip('/')
        source = ROOT / 'public' / relative
        target = ROOT / 'dist-toy' / relative
        if target.parent != ROOT / 'dist-toy/audio' or not source.is_file():
            raise ValueError(f'Invalid audio path: {relative}')
        # Retain the source-derived filename for lookup and caching. Stream copy
        # preserves the original encoding rather than compressing it again.
        subprocess.run([ffmpeg, '-hide_banner', '-loglevel', 'error', '-y',
                        '-i', str(source), '-t', '15', '-map', '0:a:0',
                        '-c:a', 'copy', '-map_metadata', '-1', str(target)], check=True)
        if not 14.9 <= MP3(target).info.length <= 15.1:
            raise ValueError(f'Unexpected preview duration: {target}')
        return target.stat().st_size

    with ThreadPoolExecutor(max_workers=4) as pool:
        sizes = list(pool.map(preview, songs))
    print(f'Toy: {len(sizes)} previews, 15 seconds each, {sum(sizes):,} bytes; full game audio unchanged')


if __name__ == '__main__':
    main()
