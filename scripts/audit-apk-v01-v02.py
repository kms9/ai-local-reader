#!/usr/bin/env python3
"""
V01 + V02 Automated Release APK Verifier:
1. Checks every arm64-v8a .so inside APK for:
   - ELF64 PT_LOAD p_align >= 16384 (16KB memory page alignment, Android 15-17 requirement)
   - ZIP uncompressed storage & 16KB/4KB offset alignment
2. Audits APK contents + workspace npm licenses for GPL/LGPL/espeak-ng/FFmpeg violations.
3. Prints concise SBOM summary.
"""
import json
import os
import struct
import sys
import zipfile
from collections import Counter

def check_elf64_pt_load_align(data: bytes):
    if len(data) < 64 or data[:4] != b"\x7fELF" or data[4] != 2:
        return None  # Not ELF64
    e_phoff = struct.unpack_from("<Q", data, 32)[0]
    e_phentsize = struct.unpack_from("<H", data, 54)[0]
    e_phnum = struct.unpack_from("<H", data, 56)[0]
    aligns = []
    for i in range(e_phnum):
        off = e_phoff + i * e_phentsize
        if off + 56 > len(data):
            break
        p_type = struct.unpack_from("<I", data, off)[0]
        if p_type == 1:  # PT_LOAD
            p_align = struct.unpack_from("<Q", data, off + 48)[0]
            aligns.append(p_align)
    return min(aligns) if aligns else None

def main():
    if len(sys.argv) < 2:
        print("Usage: audit-apk-v01-v02.py <path-to-apk>")
        sys.exit(2)

    apk_path = sys.argv[1]
    if not os.path.exists(apk_path):
        print(f"APK not found: {apk_path}")
        sys.exit(1)

    apk_mb = os.path.getsize(apk_path) / (1024 * 1024)
    print(f"=== V01/V02 Release APK Audit: {apk_path} ({apk_mb:.2f} MB) ===\n")

    so_results = []
    forbidden_hits = []
    font_assets = []
    dex_files = []

    with zipfile.ZipFile(apk_path) as z:
        for info in z.infolist():
            name = info.filename
            low = name.lower()

            if any(bad in low for bad in ["espeak", "piper-phonemize", "libavcodec", "libavformat", "ffmpeg"]):
                forbidden_hits.append(name)

            if name.endswith(".dex"):
                dex_files.append((name, info.file_size))

            if any(name.endswith(ext) for ext in (".ttf", ".otf", ".woff", ".woff2")):
                font_assets.append((name, info.file_size))

            if name.endswith(".so"):
                raw = z.read(name)
                min_align = check_elf64_pt_load_align(raw)
                # Compute data start offset inside ZIP
                with open(apk_path, "rb") as f:
                    f.seek(info.header_offset + 26)
                    fn_len, ex_len = struct.unpack("<HH", f.read(4))
                    data_off = info.header_offset + 30 + fn_len + ex_len
                so_results.append({
                    "name": name,
                    "size_mb": info.file_size / (1024 * 1024),
                    "compress": info.compress_type,
                    "elf_min_align": min_align,
                    "zip_16k_aligned": (data_off % 16384 == 0),
                    "zip_4k_aligned": (data_off % 4096 == 0),
                })

    print(f"1. Native .so Libraries ({len(so_results)} total) & 16KB Page Alignment:")
    non_16k_elf = []
    for r in sorted(so_results, key=lambda x: x["name"]):
        align_kb = (r["elf_min_align"] // 1024) if r["elf_min_align"] else 0
        ok = r["elf_min_align"] is not None and r["elf_min_align"] >= 16384
        if not ok:
            non_16k_elf.append(r["name"])
        mark = "PASS" if ok else "FAIL"
        zip_mark = "16KB-ZIP" if r["zip_16k_aligned"] else ("4KB-ZIP" if r["zip_4k_aligned"] else "COMPRESSED/UNALIGNED")
        print(f"   [{mark}] {r['name']} ({r['size_mb']:.2f} MB) | ELF PT_LOAD={align_kb}KB | {zip_mark}")

    print(f"\n2. DEX & R8 Minification Summary ({len(dex_files)} dex files):")
    for n, sz in dex_files:
        print(f"   {n}: {sz / 1024 / 1024:.2f} MB")

    print(f"\n3. Bundled Fonts ({len(font_assets)} files):")
    for n, sz in font_assets[:15]:
        print(f"   {n} ({sz / 1024:.1f} KB)")

    print(f"\n4. Forbidden GPL/LGPL Binary/Asset Check (espeak/piper/ffmpeg):")
    print(f"   Hits: {len(forbidden_hits)}", forbidden_hits[:10])

    # Scan top-level node_modules licenses for apps/mobile SBOM
    repo_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    nm_root = os.path.join(repo_root, "node_modules")
    lic_counter = Counter()
    copyleft_pkgs = []
    if os.path.isdir(nm_root):
        for entry in os.listdir(nm_root):
            paths = []
            full = os.path.join(nm_root, entry)
            if entry.startswith("@") and os.path.isdir(full):
                for sub in os.listdir(full):
                    paths.append(os.path.join(full, sub))
            elif os.path.isdir(full):
                paths.append(full)
            for p in paths:
                pj = os.path.join(p, "package.json")
                if not os.path.isfile(pj):
                    continue
                try:
                    d = json.load(open(pj))
                except Exception:
                    continue
                lic = str(d.get("license") or "UNKNOWN")
                lic_counter[lic] += 1
                if any(g in lic.upper() for g in ["GPL", "AGPL"]):
                    copyleft_pkgs.append((d.get("name"), lic))

    print("\n5. Workspace npm Dependency License Distribution (Top 10):")
    for lic, cnt in lic_counter.most_common(10):
        print(f"   {lic}: {cnt}")
    print(f"   GPL/AGPL npm packages: {len(copyleft_pkgs)}", copyleft_pkgs[:10])

    print("\n=== VERDICT ===")
    print(f"   16KB ELF Alignment: {'PASS' if not non_16k_elf else 'WARN/FAIL -> ' + str(non_16k_elf)}")
    print(f"   Zero GPL/espeak/FFmpeg in APK: {'PASS' if not forbidden_hits else 'FAIL'}")

if __name__ == "__main__":
    main()
