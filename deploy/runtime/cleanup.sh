#!/usr/bin/env bash
# Conservative cleanup: only abandoned build scratch directories.
# Release records, backups, images and volumes are never deletion candidates.
source "$(dirname "$0")/common.sh"
[[ $# == 1 && ( "$1" == --dry-run || "$1" == --apply ) ]] || die "Usage: cleanup.sh --dry-run|--apply"
require_layout
[[ -d "$ROOT/backups" && ! -L "$ROOT/backups" && "$(stat -c '%u:%a' "$ROOT/backups")" == 0:700 ]] || die "Unsafe backup directory"
lock_runtime
python3 - "$ROOT/backups" "$1" <<'PY'
import os,re,stat,sys,time,shutil
root,mode=sys.argv[1:]
if not shutil.rmtree.avoids_symlink_attacks:
 sys.exit("Safe recursive removal unavailable")
now=time.time()
for entry in sorted(os.scandir(root),key=lambda e:e.name):
 if not re.fullmatch(r"build-v2[45]\.[A-Za-z0-9]{8}",entry.name): continue
 s=entry.stat(follow_symlinks=False)
 if not stat.S_ISDIR(s.st_mode) or s.st_uid!=0 or s.st_dev!=os.stat(root).st_dev: continue
 if now-s.st_mtime<7*86400: continue
 # Refuse mounted descendants, including bind mounts on the same device.
 prefix=entry.path.rstrip("/")+"/"
 with open("/proc/self/mountinfo") as f:
  mounts=[re.sub(r"\\([0-7]{3})",lambda m:chr(int(m.group(1),8)),line.split()[4]) for line in f]
 if any(m==entry.path or m.startswith(prefix) for m in mounts): continue
 # Never touch a path referenced by any release pointer.
 protected=False
 for record in os.scandir(root):
  if not record.is_file(follow_symlinks=False): continue
  if record.name.endswith("last-release"):
   with open(record.path,"rb") as f:
    if entry.path.encode() in f.read(65536): protected=True
 if protected: continue
 print(("REMOVE " if mode=="--apply" else "WOULD REMOVE ")+entry.name,flush=True)
 if mode=="--apply": shutil.rmtree(entry.path)
PY
echo "Release records, encrypted backups, images and volumes retained."
