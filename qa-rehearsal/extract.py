"""Extract original release with long-path I/O; verify every extracted byte."""
import sys, os, zipfile, json, hashlib, stat
from pathlib import Path

archive, target, report = map(Path, sys.argv[1:4])
target = target.resolve()
assert target.name in ('windows-upgrade-full','windows-upgrade-delta')
assert target.parent == Path(__file__).resolve().parent
assert not target.exists(), 'Fresh isolated extraction only'
target.mkdir(exist_ok=False)
assert target.is_dir() and not target.is_symlink()
state = {'stage':'extracting', 'files':0, 'bytes':0, 'reusedFiles':0,
         'archive':str(archive), 'target':str(target), 'longPathIO':os.name=='nt'}
def save(): report.write_text(json.dumps(state,indent=2),encoding='utf-8')
def native(path):
    value=str(path.absolute())
    return Path('\\\\?\\'+value) if os.name=='nt' and not value.startswith('\\\\?\\') else path
try:
    with zipfile.ZipFile(archive) as z:
        manifest_bytes=z.read('EduWork-ECNU/RELEASE-MANIFEST.json')
        manifest=json.loads(manifest_bytes)
        expected={r['path']:r for r in manifest['files']}
        assert len(expected)==len(manifest['files'])
        seen=set(); members=set()
        for member in z.infolist():
            logical=target/member.filename
            assert member.filename.startswith('EduWork-ECNU/') and logical.resolve().is_relative_to(target)
            assert not stat.S_ISLNK(member.external_attr>>16)
            assert member.filename not in members;members.add(member.filename)
            path=native(logical)
            assert not path.is_symlink()
            if member.is_dir():path.mkdir(parents=True,exist_ok=True);continue
            rel=member.filename.removeprefix('EduWork-ECNU/')
            if rel in expected:
                row=expected[rel]
            else:
                assert rel=='RELEASE-MANIFEST.json'
                row={'bytes':len(manifest_bytes),'sha256':hashlib.sha256(manifest_bytes).hexdigest()}
            assert member.file_size==row['bytes']
            path.parent.mkdir(parents=True,exist_ok=True)
            if path.exists():
                assert path.is_file()
                with path.open('rb') as file:digest=hashlib.file_digest(file,'sha256').hexdigest()
                size=path.stat().st_size
                state['reusedFiles']+=1
            else:
                h=hashlib.sha256();size=0
                with z.open(member) as src,path.open('xb') as dst:
                    while chunk:=src.read(1024*1024):dst.write(chunk);h.update(chunk);size+=len(chunk)
                digest=h.hexdigest()
            assert size==row['bytes'] and digest==row['sha256'],'Existing or extracted file differs: '+rel
            if rel in expected:seen.add(rel);state['files']+=1;state['bytes']+=size
            if state['files']%1000==0:save()
        assert seen==set(expected)
    state.update(stage='verified',passed=True,version=manifest['version']);save()
except BaseException as error:
    state.update(stage='failed',error=str(error));save();raise
