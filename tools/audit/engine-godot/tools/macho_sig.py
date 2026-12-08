# Read-only: report the code-signature flags of each slice of a (fat) Mach-O. No signing, no modification.
import struct, sys
data = open(sys.argv[1], 'rb').read()
def slices(d):
    magic = struct.unpack('>I', d[:4])[0]
    if magic == 0xCAFEBABE:
        n = struct.unpack('>I', d[4:8])[0]
        for i in range(n):
            cpu, sub, off, size, align = struct.unpack('>IIIII', d[8 + i * 20: 28 + i * 20])
            yield {0x01000007: 'x86_64', 0x0100000C: 'arm64'}.get(cpu, hex(cpu)), off, size
    else:
        yield 'thin', 0, len(d)
for name, off, size in slices(data):
    m = data[off:off + size]
    magic, cpu, sub, ftype, ncmds, sizeofcmds, flags, _ = struct.unpack('<IIIIIIII', m[:32])
    p = 32; sig = None; minos = None
    for _ in range(ncmds):
        cmd, csz = struct.unpack('<II', m[p:p + 8])
        if cmd == 0x1D: sig = struct.unpack('<II', m[p + 8:p + 16])
        if cmd == 0x32:
            plat, mo, sdk = struct.unpack('<III', m[p + 8:p + 20]); minos = '%d.%d' % (mo >> 16, (mo >> 8) & 255)
        p += csz
    if not sig: print(name, 'NO LC_CODE_SIGNATURE'); continue
    so, ss = sig; sb = m[so:so + ss]
    smagic, slen, cnt = struct.unpack('>III', sb[:12])
    kinds = []
    for i in range(cnt):
        typ, boff = struct.unpack('>II', sb[12 + i * 8: 20 + i * 8])
        bmagic, blen = struct.unpack('>II', sb[boff:boff + 8])
        kinds.append((typ, hex(bmagic), blen))
        if bmagic == 0xFADE0C02:  # CodeDirectory
            ver, cdflags, hoff, ioff, nspecial, ncode, climit, hsize, htype = struct.unpack('>IIIIIIIBB', sb[boff + 8: boff + 38])
            ident = sb[boff + ioff: sb.index(b'\0', boff + ioff)].decode()
            print(f"{name}: min macOS {minos}; CodeDirectory v{hex(ver)} flags={hex(cdflags)} adhoc={bool(cdflags & 0x2)} linker_signed={bool(cdflags & 0x20000)} hardened_runtime={bool(cdflags & 0x10000)} ident='{ident}' hash_type={htype} code_slots={ncode}")
    cms = [k for k in kinds if k[1] == '0xfade0b01']
    print(f"   superblob {hex(smagic)} blobs={kinds}; CMS signature blob (a real Developer ID signature would be several KB): {cms[0][2] if cms else 'absent'} bytes")
