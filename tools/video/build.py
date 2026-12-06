# Cuts the scenes marked by record.mjs out of the raw screen recording, upscales to 720p, adds short captions and the
# narration (wav files made by say.py from narration.json, expected in ./tts/vo), and writes an iPhone-friendly MP4.
# Usage: python3 build.py <recording dir> <out.mp4>   (needs ffmpeg)
import json, subprocess, sys
rec = sys.argv[1]; out = sys.argv[2]
marks = json.load(open(f'{rec}/marks.json'))
labels = {'lobby': 'CREATE A LOBBY · SHARE THE CODE', 'start': 'YOU START SIX INCHES TALL', 'drive': 'SLOW = QUIET · FAST = LOUD', 'lights': 'HEADLIGHTS: SEE AND BE SEEN', 'foot': 'WEAPON LIGHT: 2x DAMAGE BOTH WAYS',
          'kill': 'EVERY KILL DOUBLES YOU', 'pickup': 'GRAB WEAPONS', 'interior': 'GO INSIDE', 'cover': 'TAKE COVER', 'rampage': 'RAMPAGE: SMASH SHORTER BUILDINGS', 'victory': ''}
groups = [['lobby', 'start'], ['drive'], ['lights'], ['foot'], ['kill'], ['pickup', 'interior', 'cover'], ['rampage'], ['victory']]
font = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
m = {x['name']: x for x in marks}
vf, labs, t, starts = [], [], 0.0, []
for gi, g in enumerate(groups):
    starts.append(t)
    for n in g:
        s = m[n]; i = len(labs)
        txt = labels[n].replace(':', r'\:')
        vf.append(f"[0:v]trim=start={s['t']:.3f}:duration={s['dur']:.3f},setpts=PTS-STARTPTS,fps=30,scale=1280:720:flags=lanczos" + (f"[v{i}]" if not txt else "") if not txt else f"[0:v]trim=start={s['t']:.3f}:duration={s['dur']:.3f},setpts=PTS-STARTPTS,fps=30,scale=1280:720:flags=lanczos,"
                  f"drawtext=fontfile={font}:text='{txt}':fontsize=22:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=10:x=62:y=626[v{i}]")
        labs.append(f'[v{i}]'); t += s['dur']
total = t
fc = ';'.join(vf) + ';' + ''.join(labs) + f'concat=n={len(labs)}:v=1:a=0,fade=t=in:st=0:d=0.4,fade=t=out:st={total-0.6:.2f}:d=0.6,format=yuv420p[v]'
inputs = ['-i', f'{rec}/raw.webm']; af = []
for i, st in enumerate(starts):
    inputs += ['-i', f'tts/vo/{i:02d}.wav']
    # a touch deeper and warmer than the stock voice
    af.append(f"[{i+1}:a]asetrate=24000*0.94,aresample=48000,atempo=1.0638,bass=g=4:f=110,adelay={int((st+0.3)*1000)}:all=1[a{i}]")
fc += ';' + ';'.join(af) + ';' + ''.join(f'[a{i}]' for i in range(len(starts))) + f'amix=inputs={len(starts)}:normalize=0,loudnorm=I=-16:TP=-1.5,apad=whole_dur={total:.2f}[a]'
cmd = ['ffmpeg', '-v', 'error', '-y', *inputs, '-filter_complex', fc, '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-profile:v', 'high', '-level', '4.0', '-preset', 'slow', '-crf', '22',
       '-r', '30', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart', '-t', f'{total:.2f}', out]
subprocess.run(cmd, check=True); print('total', round(total, 2), 'starts', [round(s, 2) for s in starts])
