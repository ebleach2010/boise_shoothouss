#!/usr/bin/env python3
"""Read-only Mach-O code-signature inspector (no signing). For each Mach-O under a bundle:
reports LC_CODE_SIGNATURE presence, CodeDirectory flags (adhoc / linker-signed), identifier,
special slots (is Info.plist / CodeResources sealed?), and re-hashes every code page against the
CodeDirectory to tell whether the embedded signature still matches the bytes on disk."""
import sys, os, struct, hashlib

LC_CODE_SIGNATURE = 0x1d
CSMAGIC_EMBEDDED = 0xfade0cc0
CSMAGIC_CODEDIR = 0xfade0c02
HASHES = {1: ('sha1', 20), 2: ('sha256', 32), 3: ('sha256', 20), 4: ('sha384', 48)}

def inspect(path):
    with open(path, 'rb') as f:
        data = f.read()
    if len(data) < 32: return None
    magic = struct.unpack('<I', data[:4])[0]
    if magic == 0xbebafeca or magic == 0xcafebabe:
        return {'fat': True}
    if magic != 0xfeedfacf: return None
    cputype, cpusub, filetype, ncmds, sizeofcmds, flags, _ = struct.unpack('<iiIIIII', data[4:32])
    arch = {0x0100000c: 'arm64', 0x01000007: 'x86_64'}.get(cputype & 0xffffffff, hex(cputype))
    off = 32; sig = None
    for _ in range(ncmds):
        cmd, cmdsize = struct.unpack('<II', data[off:off + 8])
        if cmd == LC_CODE_SIGNATURE:
            sig = struct.unpack('<II', data[off + 8:off + 16])
        off += cmdsize
    out = {'arch': arch, 'filetype': filetype, 'signed': bool(sig)}
    if not sig: return out
    so, ss = sig
    blob = data[so:so + ss]
    bmagic, blen, count = struct.unpack('>III', blob[:12])
    if bmagic != CSMAGIC_EMBEDDED:
        out['sig_error'] = 'bad superblob magic %x' % bmagic; return out
    slots = [struct.unpack('>II', blob[12 + i * 8:20 + i * 8]) for i in range(count)]
    out['blob_types'] = [hex(t) for t, _ in slots]
    out['has_cms'] = any(t == 0x10000 and struct.unpack('>II', blob[o:o + 8])[1] > 8 for t, o in slots)
    cds = [(t, o) for t, o in slots if struct.unpack('>I', blob[o:o + 4])[0] == CSMAGIC_CODEDIR]
    best = None
    for t, o in cds:
        (m, length, version, cdflags, hashOffset, identOffset, nSpecial, nCode, codeLimit,
         hashSize, hashType, platform, pageSize, spare2) = struct.unpack('>IIIIIIIIIBBBBI', blob[o:o + 44])
        ident = blob[o + identOffset:blob.index(b'\0', o + identOffset)].decode('utf8', 'replace')
        name, hl = HASHES.get(hashType, (None, hashSize))
        special = {}
        for s in range(1, nSpecial + 1):
            h = blob[o + hashOffset - s * hashSize:o + hashOffset - (s - 1) * hashSize]
            special[s] = any(h)
        bad = 0; ps = 1 << pageSize if pageSize else codeLimit
        if name:
            for i in range(nCode):
                start = i * ps; end = min(start + ps, codeLimit)
                d = hashlib.new(name, data[start:end]).digest()[:hashSize]
                if d != blob[o + hashOffset + i * hashSize:o + hashOffset + (i + 1) * hashSize]: bad += 1
        info = {'flags': hex(cdflags), 'adhoc': bool(cdflags & 0x2), 'linker_signed': bool(cdflags & 0x20000), 'runtime': bool(cdflags & 0x10000),
                'ident': ident, 'hash': name, 'nCode': nCode, 'bad_pages': bad,
                'sealed_special_slots': {k: v for k, v in special.items() if v}}
        if best is None or hashType == 2: best = info
    out['cd'] = best
    return out

SLOT = {1: 'Info.plist', 2: 'Requirements', 3: 'CodeResources', 4: 'App-specific', 5: 'Entitlements', 7: 'DER-Entitlements'}
root = sys.argv[1]
rows = []
for dp, dn, fn in os.walk(root):
    for n in fn:
        p = os.path.join(dp, n)
        if os.path.islink(p): continue
        try:
            with open(p, 'rb') as f: head = f.read(4)
        except OSError: continue
        if head not in (b'\xcf\xfa\xed\xfe', b'\xca\xfe\xba\xbe', b'\xbe\xba\xfe\xca'): continue
        r = inspect(p)
        if r: rows.append((os.path.relpath(p, root), r))
tot = len(rows); signed = sum(1 for _, r in rows if r.get('signed')); 
print(f'{root}\n  Mach-O files: {tot}, with LC_CODE_SIGNATURE: {signed}')
for rel, r in sorted(rows):
    cd = r.get('cd')
    if not r.get('signed'): print(f'  UNSIGNED  [{r.get("arch")}] {rel}'); continue
    seals = ','.join(SLOT.get(k, str(k)) for k in sorted(cd['sealed_special_slots'])) or 'none'
    kind = ('adhoc' if cd['adhoc'] else 'identity') + ('+linker-signed' if cd['linker_signed'] else '') + ('+cms' if r.get('has_cms') else '')
    state = 'pages-OK' if cd['bad_pages'] == 0 else f'PAGES-MISMATCH({cd["bad_pages"]}/{cd["nCode"]})'
    print(f'  {state:<14} [{r["arch"]}] {kind:<22} ident={cd["ident"]!r:<44} sealed={seals:<28} {rel}')
