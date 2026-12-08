extends SceneTree
# GDScript port of shared/src/math.ts mulberry32 + shared/src/sim.ts stepVehicle, replayed against golden vectors from the real TS code.
const M := 0xFFFFFFFF
var rng_a := 0
var use_split := false
func imul(a: int, b: int) -> int:
	a &= M; b &= M
	if not use_split: return (a * b) & M             # naive: the 64-bit product can exceed the signed range
	return (((a & 0xFFFF) * b) + ((((a >> 16) & 0xFFFF) * b) << 16)) & M   # 16-bit split: every partial product stays below 2^48
func mul_seed(seed: int) -> void: rng_a = seed & M
func mul_next() -> float:
	rng_a = (rng_a + 0x6d2b79f5) & M
	var t := rng_a
	t = imul(t ^ (t >> 15), t | 1)
	t = (t ^ ((t + imul(t ^ (t >> 7), t | 61)) & M)) & M
	return float((t ^ (t >> 14)) & M) / 4294967296.0

func fwd_x(yaw: float) -> float: return -sin(yaw)
func fwd_z(yaw: float) -> float: return -cos(yaw)
const RADIUS := 1609.3
func collide_boundary(p: Array, r: float) -> bool:   # empty world: only the map-edge clamp of World.collideCircle remains
	var dc := sqrt(p[0] * p[0] + p[1] * p[1])
	if dc > RADIUS - r:
		var k := (RADIUS - r) / dc; p[0] *= k; p[1] *= k; return true
	return false

const BUMPERS := [-1.45, 0.0, 1.45]
func step_vehicle(v: Dictionary, thr_in: float, steer_in: float, brake: bool, dt: float, C: Dictionary) -> void:
	var thr: float = clampf(thr_in, -1.0, 1.0) if v.engine else 0.0
	if brake:
		v.speed -= signf(v.speed) * minf(absf(v.speed), C.brake * dt)
	elif thr > 0.001:
		var target: float = pow(thr, 1.6) * C.maxSpeed
		if v.speed < target: v.speed = minf(target, v.speed + C.accel * (1.0 - 0.6 * maxf(0.0, v.speed) / C.maxSpeed) * dt)
		else: v.speed = maxf(target, v.speed - (C.coastDrag + C.airDrag * absf(v.speed)) * dt)
	elif thr < -0.001:
		if v.speed > 0.3: v.speed = maxf(0.0, v.speed - C.brake * -thr * dt)
		else: v.speed = maxf(thr * C.maxReverse, v.speed - C.accel * 0.6 * dt)
	else:
		var drag: float = (C.coastDrag + C.airDrag * absf(v.speed)) * dt
		v.speed -= signf(v.speed) * minf(absf(v.speed), drag)
	var steer := clampf(steer_in, -1.0, 1.0)
	var ang: float = (C.maxSteer * steer) / (1.0 + absf(v.speed) / C.steerSpeedFalloff)
	v.yaw -= ((v.speed * tan(ang)) / C.wheelBase) * dt
	var fx := fwd_x(v.yaw); var fz := fwd_z(v.yaw)
	var steps: int = maxi(1, ceili((absf(v.speed) * dt) / 0.8))
	for s in steps:
		v.x += (fx * v.speed * dt) / steps; v.z += (fz * v.speed * dt) / steps
		var px := 0.0; var pz := 0.0
		for o in BUMPERS:
			var p := [v.x + fx * o, v.z + fz * o]; var sx: float = p[0]; var sz: float = p[1]
			if collide_boundary(p, 0.95): px += p[0] - sx; pz += p[1] - sz
		var pm := sqrt(px * px + pz * pz)
		if pm > 1e-4:
			v.x += px; v.z += pz
			var head: float = ((px / pm) * fx + (pz / pm) * fz) * signf(v.speed if v.speed != 0.0 else 1.0)
			v.speed *= 0.25 if head < -0.35 else 0.94
			if head < -0.35: break

func hx(x: float) -> String:
	var b := PackedByteArray(); b.resize(8); b.encode_double(0, x); return b.hex_encode()
func unhx(h: String) -> float: return h.hex_decode().decode_double(0)

func _initialize() -> void:
	var path := ""
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--golden="): path = a.substr(9)
	var g: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(path))
	# 0. how faithful is Godot's JSON number parsing? (TS wrote each double twice: as a JSON number and as raw IEEE-754 hex)
	var jbad := 0; var jmax := 0.0
	for i in g.rng.size():
		var exact_v := unhx(g.rngHex[i])
		if g.rng[i] != exact_v: jbad += 1; jmax = maxf(jmax, absf(g.rng[i] - exact_v))
	print("JSON.parse_string float fidelity: %d / %d doubles written by JS JSON.stringify came back with different bits (max abs error %s)" % [jbad, g.rng.size(), str(jmax)])
	# 1. PRNG, compared as exact integers
	for mode in [false, true]:
		use_split = mode
		mul_seed(81863); var bad := 0
		for i in g.rng.size():
			if hx(mul_next()) != g.rngHex[i]: bad += 1
		print("mulberry32 (%s imul): %d / %d values bit-identical to TS" % ["16-bit-split" if mode else "naive 64-bit", g.rng.size() - bad, g.rng.size()])
	# 2. vehicle trace, inputs + config + dt fed in bit-exactly
	var C := {}
	for k in g.cfgHex: C[k] = unhx(g.cfgHex[k])
	var dt := unhx(g.dtHex)
	var v := {"x": 0.0, "z": 0.0, "yaw": 0.3, "speed": 0.0, "engine": true}
	var exact := 0; var first_div := -1; var maxd := [0.0, 0.0, 0.0, 0.0]
	for i in g.inputsHex.size():
		step_vehicle(v, unhx(g.inputsHex[i][0]), unhx(g.inputsHex[i][1]), g.inputs[i][2] > 0.5, dt, C)
		var got := [v.x, v.z, v.yaw, v.speed]; var eh: String = g.vehHex[i]
		if hx(v.x) + hx(v.z) + hx(v.yaw) + hx(v.speed) == eh: exact += 1
		elif first_div < 0: first_div = i
		for k in 4:
			var d := absf(got[k] - unhx(eh.substr(k * 16, 16))); if d > maxd[k]: maxd[k] = d
	print("stepVehicle: %d / %d ticks bit-identical; first divergent tick=%d; max |diff| x=%s z=%s yaw=%s speed=%s" % [exact, g.inputsHex.size(), first_div, str(maxd[0]), str(maxd[1]), str(maxd[2]), str(maxd[3])])
	# 3. helpers using pow
	var hb := 0
	for r in g.helpers.size():
		var k: int = int(g.helpers[r][0]); var h: float = 0.1524 * pow(2.0, k); var sp: float = minf(220.0, 4.6 * pow(h / 1.7, 0.62))
		if hx(h) != g.helpersHex[r][0] or hx(sp) != g.helpersHex[r][1]:
			hb += 1; print("  pow mismatch at kills=%d: playerSpeed gd=%s ts=%s (abs diff %s)" % [k, hx(sp), g.helpersHex[r][1], str(absf(sp - unhx(g.helpersHex[r][1])))])
	print("heightForKills/playerSpeed: %d / %d rows bit-identical" % [g.helpers.size() - hb, g.helpers.size()])
	quit()
