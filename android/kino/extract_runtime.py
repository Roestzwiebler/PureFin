#!/usr/bin/env python3
"""Entpackt die mpv-android-Laufzeit (JNI-Libs ausserhalb des Repos, cacert/Fonts in assets) und prueft die Hashes gegen native-runtime.lock.json."""
import hashlib, json, pathlib, sys, zipfile
repo = pathlib.Path(sys.argv[1]); apk = pathlib.Path(sys.argv[2]); out = pathlib.Path(sys.argv[3])
lock = json.loads((repo / 'android/native-runtime.lock.json').read_text())
want = {l['path']: l['sha256'] for l in lock['libraries']}
assets = repo / 'android/app/src/main/assets'
n = 0
with zipfile.ZipFile(apk) as z:
    for name in z.namelist():
        if name.startswith('lib/') and name.endswith('.so'):
            if name not in want: continue
            data = z.read(name)
            assert hashlib.sha256(data).hexdigest() == want[name], name
            t = out / pathlib.PurePosixPath(name).relative_to('lib'); t.parent.mkdir(parents=True, exist_ok=True); t.write_bytes(data); n += 1
        elif name.startswith('assets/') and any(w in name for w in ('cacert', '.ttf', '.otf')):
            t = assets / pathlib.PurePosixPath(name).relative_to('assets'); t.parent.mkdir(parents=True, exist_ok=True); t.write_bytes(z.read(name))
            print('asset', t.relative_to(repo))
assert n == len(want), (n, len(want))
print('libs ok', n)
