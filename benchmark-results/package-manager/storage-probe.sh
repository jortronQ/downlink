#!/bin/sh
set -eu

root=$1
probe=$(mktemp -d /private/tmp/downlink-storage.XXXXXX)
mount_point="$probe/volume"
image="$probe/storage.sparseimage"
mkdir "$mount_point"

cleanup() {
  if mount | grep -F " on $mount_point (" >/dev/null; then
    hdiutil detach "$mount_point" >&2 || return
  fi
  rm -f "$image"
  [ ! -d "$mount_point" ] || rmdir "$mount_point"
  rmdir "$probe"
}
trap cleanup EXIT

hdiutil create -quiet -type SPARSE -size 2g -fs APFS -volname DownlinkStorage "$image"
hdiutil attach "$image" -nobrowse -noautoopen -mountpoint "$mount_point"
touch "$mount_point/.metadata_never_index"
diskutil info "$mount_point" | grep -E 'File System Personality|Allocation Block Size'
node "$root/run.mjs" "$root" storage "$mount_point"
