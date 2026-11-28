"""Rebuild with Python + Emscripten 3.1.36. No global tools are installed.
Usage: python vendor/libavoid/build.py --sdk PATH_TO_EMSDK --source PATH_TO_ADAPTAGRAMS
Native source: https://github.com/Aksem/adaptagrams at SOURCE_REVISION.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile

SOURCE_REVISION = '0ab3467b4ed3523bb3e404a0dd7da7647d9eb13d'
parser = argparse.ArgumentParser()
parser.add_argument('--sdk', required=True)
parser.add_argument('--source', required=True)
parser.add_argument('--check', action='store_true', help='Rebuild in a temporary directory and compare checked-in artifacts')
args = parser.parse_args()
root = Path(__file__).resolve().parent
sdk = Path(args.sdk).resolve()
source = Path(args.source).resolve()
revision = subprocess.check_output(['git', '-C', str(source), 'rev-parse', 'HEAD'], text=True).strip()
if revision != SOURCE_REVISION:
    raise SystemExit('Native source revision mismatch')
env = dict(os.environ, EM_CONFIG=str(sdk / '.emscripten'), EMSDK=str(sdk))
emcc = sdk / 'upstream/emscripten/em++.py'
import sys
version = subprocess.check_output([sys.executable, str(emcc), '--version'], env=env, text=True)
if '3.1.36' not in version:
    raise SystemExit('Emscripten 3.1.36 required')
temporary = tempfile.TemporaryDirectory(prefix='m2p-libavoid-')
dist = Path(temporary.name) / 'dist' if args.check else root / 'dist'
dist.mkdir(exist_ok=True)
sources = sorted((source / 'cola/libavoid').glob('*.cpp'))
patched_router = Path(temporary.name) / 'router.cpp'
router_source = (source / 'cola/libavoid/router.cpp').read_text()
needle = 'if (crossings == 0)'
if router_source.count(needle) != 1:
    raise SystemExit('Fixed-route patch no longer matches pinned native source')
# Upstream crossing selection can pick a fixed connector, clear its route,
# then "reroute" it. Only movable connections may enter this set.
patched_router.write_text(router_source.replace(needle, 'if (crossings == 0 || it->first->hasFixedRoute())'))
sources = [patched_router if p.name == 'router.cpp' else p for p in sources]
patched_orthogonal = Path(temporary.name) / 'orthogonal.cpp'
orthogonal_source = (source / 'cola/libavoid/orthogonal.cpp').read_text()
needle = 'if (hasCheckpoints && !nudgeFinalSegments)'
if orthogonal_source.count(needle) != 1:
    raise SystemExit('Fixed-segment patch no longer matches pinned native source')
# Upstream only fixes the first/last segments of a fixed connector. Its
# interior bends must also remain immovable while still constraining nudging.
patched_orthogonal.write_text(orthogonal_source.replace(needle, 'if ((*curr)->hasFixedRoute() || (hasCheckpoints && !nudgeFinalSegments))'))
sources = [patched_orthogonal if p.name == 'orthogonal.cpp' else p for p in sources]
patched_connector = Path(temporary.name) / 'connector.cpp'
connector_source = (source / 'cola/libavoid/connector.cpp').read_text()
needle = 'if ( polyIsOrthogonal && connIsOrthogonal)'
if connector_source.count(needle) != 1:
    raise SystemExit('Fixed-crossing patch no longer matches pinned native source')
# Fixed bends are not visibility-graph vertices. Two orthogonal segments can
# therefore cross in their interiors: do not skip the intersection test.
patched_connector.write_text(connector_source.replace(needle,
    'if (polyIsOrthogonal && connIsOrthogonal && !polyIsFixed && !connIsFixed)'))
sources = [patched_connector if p.name == 'connector.cpp' else p for p in sources]
for target in ['web', 'node']:
    output = dist / f'avoid-{target}.js'
    command = [sys.executable, str(emcc), '-O2', '-std=c++11', '--bind', '-fwasm-exceptions',
               '-sMODULARIZE=1', '-sEXPORT_ES6=1', '-sALLOW_MEMORY_GROWTH=1', '-sFILESYSTEM=0',
               '-sASSERTIONS=1', f'-sENVIRONMENT={target}', '-I' + str(source / 'cola'),
               '-ffile-prefix-map=' + str(source) + '=/adaptagrams',
               '-ffile-prefix-map=' + str(root) + '=/m2p-libavoid',
               '-ffile-prefix-map=' + temporary.name + '=/m2p-native-patches',
               str(root / 'bindings.cpp'), *map(str, sources), '-o', str(output)]
    subprocess.run(command, env=env, check=True)
    output.write_bytes(output.read_bytes().replace(b'\r\n', b'\n'))
hashes = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(dist.iterdir())}
inputs = {name: hashlib.sha256((root / name).read_bytes()).hexdigest() for name in ['bindings.cpp', 'build.py']}
manifest = {'nativeRevision': revision, 'emscripten': '3.1.36', 'inputs': inputs, 'sha256': hashes}
if args.check:
    if manifest != json.loads((root / 'manifest.json').read_text()):
        raise SystemExit('Rebuilt artifacts differ from manifest.json')
    print('Reproducible build verified: all four artifacts match')
else:
    (root / 'manifest.json').write_bytes((json.dumps(manifest, indent=2) + '\n').encode('utf-8'))
temporary.cleanup()
