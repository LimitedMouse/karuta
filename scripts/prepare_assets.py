"""Validate the installed library without regenerating or overwriting it."""
import hashlib
import json
from pathlib import Path

from PIL import Image
from mutagen.mp3 import MP3

ROOT = Path(__file__).resolve().parents[1]


def main():
    songs = json.loads((ROOT / 'src/songs.json').read_text(encoding='utf-8'))
    ids = [song['id'] for song in songs]
    if not ids or len(ids) != len(set(ids)):
        raise ValueError('The library must contain unique song IDs')
    audio_paths = set()
    for song in songs:
        if not song['title'].strip() or not song['work'].strip():
            raise ValueError(f'{song["id"]}: missing title or work')
        for field, folder in [('cover', 'covers'), ('audio', 'audio')]:
            url = song[field]
            path = (ROOT / 'public' / url.split('?')[0].lstrip('/')).resolve()
            if path.parent != (ROOT / 'public' / folder).resolve() or not path.is_file():
                raise ValueError(f'{song["id"]}: invalid {field}: {url}')
            revision = hashlib.sha256(path.read_bytes()).hexdigest()[:12]
            if field == 'cover':
                if url != f'/covers/{path.name}?v={revision}':
                    raise ValueError(f'{song["id"]}: cover hash mismatch')
                with Image.open(path) as image:
                    if image.format != 'WEBP' or image.size != (336, 480):
                        raise ValueError(f'{song["id"]}: unexpected cover format/size')
                    image.verify()
            else:
                if path.name != f'{song["id"]}-{revision}.mp3' or path in audio_paths:
                    raise ValueError(f'{song["id"]}: audio hash mismatch or duplicate')
                audio_paths.add(path)
                info = MP3(path).info
                if not 39.9 <= info.length <= 40.1 or info.sample_rate != 44100 or info.channels != 2:
                    raise ValueError(f'{song["id"]}: unexpected audio duration/format')
    if not (ROOT / 'public/audio/tpz-intro.mp3').is_file():
        raise ValueError('Missing TPZ intro')
    print(f'{len(songs)} songs validated: hashes, covers and 40-second stereo audio; TPZ intro preserved')


if __name__ == '__main__':
    main()
