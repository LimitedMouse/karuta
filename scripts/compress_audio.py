"""Re-encode existing clips with backups and publish filenames containing their hash."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import shutil
import subprocess

import imageio_ffmpeg
from mutagen import File

ROOT = Path(__file__).resolve().parents[1]
backup = ROOT / 'output/audio-before-64k'
backup.mkdir(parents=True, exist_ok=True)
songs = json.loads((ROOT / 'src/songs.json').read_text(encoding='utf-8'))
ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()

def convert(song):
    source = ROOT / 'public' / song['audio'].split('?')[0].lstrip('/')
    saved = backup / f"{song['id']}.mp3"
    if not saved.exists():
        shutil.copy2(source, saved)
    output = backup / f"{song['id']}-64k.mp3"
    subprocess.run([ffmpeg, '-hide_banner', '-loglevel', 'error', '-y', '-i', str(saved),
                    '-map', '0:a:0', '-vn', '-ar', '44100', '-ac', '2',
                    '-c:a', 'libmp3lame', '-b:a', '64k', '-threads', '1',
                    '-map_metadata', '-1', str(output)], check=True)
    duration = File(output).info.length
    if abs(duration - File(saved).info.length) > .1:
        raise ValueError(f'Clip duration changed: {song["id"]}')
    revision = hashlib.sha256(output.read_bytes()).hexdigest()[:12]
    target = ROOT / 'public/audio' / f"{song['id']}-{revision}.mp3"
    shutil.copy2(output, target)
    song['audio'] = '/audio/' + target.name
    if source != target:
        source.unlink()
    return {'id': song['id'], 'before': saved.stat().st_size, 'after': target.stat().st_size,
            'seconds': round(duration, 3), 'audio': song['audio']}

with ThreadPoolExecutor(max_workers=4) as pool:
    report = list(pool.map(convert, songs))
(ROOT / 'src/songs.json').write_text(json.dumps(songs, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
(ROOT / 'output/audio-compression-report.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
before = sum(item['before'] for item in report)
after = sum(item['after'] for item in report)
print(f'{len(report)} clips: {before:,} -> {after:,} bytes ({100 * (1-after/before):.1f}% smaller)')
