"""Read-only Mach-O code-signature inspector (pure Python, no external tools).
Reports whether a binary carries an embedded signature, whether it is ad-hoc / linker-signed / hardened-runtime,
and whether the Info.plist + CodeResources hashes sealed into the signature still match the files in the bundle."""
import struct, sys, hashlib, os

def inspect(path, info_plist=None, code_resources=None):
    d = open(path, 'rb').read()
    out = {'file': os.path.basename(path)}
    magic = struct.unpack('<I', d[:4])[0]
    if magic == 0xbebafeca or magic == 0xcafebabe:
        out['fat'] = True; return out
    if magic != 0xfeedfacf: out['error'] = 'not a 64-bit Mach-O'; return out
    cputype, _, filetype, ncmds = struct.unpack('<iiII', d[4:20])
    out['arch'] = {0x0100000c: 'arm64', 0x01000007: 'x86_64'}.get(cputype, hex(cputype))
    off = 32; sig = None; minos = None
    for _ in range(ncmds):
        cmd, size = struct.unpack('<II', d[off:off+8])
        if cmd == 0x1d: sig = struct.unpack('<II', d[off+8:off+16])
        if cmd == 0x32:  # LC_BUILD_VERSION
            platform, mn, sdk = struct.unpack('<III', d[off+8:off+20]); minos = '%d.%d' % (mn >> 16, (mn >> 8) & 255); out['sdk'] = '%d.%d' % (sdk >> 16, (sdk >> 8) & 255)
        off += size
    out['min_macos'] = minos
    if not sig: out['signed'] = False; return out
    so, ss = sig; sb = d[so:so+ss]
    smagic, slen, count = struct.unpack('>III', sb[:12])
    out['signed'] = smagic == 0xfade0cc0
    for i in range(count):
        typ, boff = struct.unpack('>II', sb[12+i*8:20+i*8])
        bmagic, blen = struct.unpack('>II', sb[boff:boff+8])
        if bmagic == 0xfade0c02 and 'flags' not in out:
            version, flags, hashOffset, identOffset, nSpecial, nCode, codeLimit = struct.unpack('>IIIIIII', sb[boff+8:boff+36])
            hashSize, hashType = sb[boff+36], sb[boff+37]
            out['flags'] = hex(flags); out['adhoc'] = bool(flags & 0x2); out['linker_signed'] = bool(flags & 0x20000); out['hardened_runtime'] = bool(flags & 0x10000)
            out['identifier'] = sb[boff+identOffset:sb.index(b'\0', boff+identOffset)].decode()
            if version >= 0x20200:
                teamOffset = struct.unpack('>I', sb[boff+48:boff+52])[0]
                out['team_id'] = sb[boff+teamOffset:sb.index(b'\0', boff+teamOffset)].decode() if teamOffset else None
            h = hashlib.sha256 if hashType == 2 else hashlib.sha1
            def special(n): return sb[boff+hashOffset-n*hashSize: boff+hashOffset-(n-1)*hashSize] if nSpecial >= n else None
            if info_plist and special(1) is not None:
                out['sealed_Info.plist_matches'] = special(1) == h(open(info_plist, 'rb').read()).digest()[:hashSize] if any(special(1)) else 'not sealed'
            if special(3) is not None and any(special(3)):
                out['sealed_CodeResources_matches'] = (special(3) == h(open(code_resources, 'rb').read()).digest()[:hashSize]) if code_resources and os.path.exists(code_resources) else 'CodeResources file missing'
        if bmagic == 0xfade0b01: out['cms_signature_bytes'] = blen - 8  # 0 => no certificate chain (ad hoc)
    return out

if __name__ == '__main__':
    app = sys.argv[1]; name = os.path.basename(app)[:-4]
    c = os.path.join(app, 'Contents')
    print(inspect(os.path.join(c, 'MacOS', name), os.path.join(c, 'Info.plist'), os.path.join(c, '_CodeSignature', 'CodeResources')))
    fw = os.path.join(c, 'Frameworks', 'Electron Framework.framework', 'Versions', 'A')
    print(inspect(os.path.join(fw, 'Electron Framework'), os.path.join(fw, 'Resources', 'Info.plist'), os.path.join(fw, '_CodeSignature', 'CodeResources')))
    for h in ['', ' (GPU)', ' (Renderer)']:
        hc = os.path.join(c, 'Frameworks', f'{name} Helper{h}.app', 'Contents')
        print(inspect(os.path.join(hc, 'MacOS', f'{name} Helper{h}'), os.path.join(hc, 'Info.plist'), os.path.join(hc, '_CodeSignature', 'CodeResources')))
    print('bundle _CodeSignature/CodeResources present:', os.path.exists(os.path.join(c, '_CodeSignature', 'CodeResources')))
