#!/usr/bin/env python3
"""Fetch the pinned upstream compatibility-test host, verifying its release digest."""
import hashlib,json,pathlib,tarfile,urllib.request,sys
meta=json.loads((pathlib.Path(__file__).resolve().parent.parent/'tests/fixtures/upstream.json').read_text())
out=pathlib.Path(sys.argv[1]);out.mkdir(parents=True,exist_ok=True)
url=f"https://github.com/{meta['repository']}/releases/download/{meta['tag']}/{meta['asset']}"
archive=out/meta['asset'];archive.write_bytes(urllib.request.urlopen(url,timeout=120).read())
if hashlib.sha256(archive.read_bytes()).hexdigest()!=meta['sha256']:raise RuntimeError('Upstream release checksum mismatch')
with tarfile.open(archive) as z:z.extractall(out,filter='data')
binary=out/meta['asset'].removesuffix('.tar.gz')/'trunk-pro'
if not binary.is_file():raise RuntimeError('Pinned release executable missing from archive')
print(binary.resolve())
