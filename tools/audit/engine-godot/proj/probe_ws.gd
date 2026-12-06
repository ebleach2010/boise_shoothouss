extends SceneTree
# Headless Godot client vs the EXISTING Node 'ws' server: lobby create -> bot -> start -> drive the taxi -> read snapshots.
var ws := WebSocketPeer.new()
var url := "ws://127.0.0.1:2651/ws"
var phase := "connecting"
var me := -1
var code := ""
var counts := {}
var parse_usec := 0
var parse_bytes := 0
var first_pos = null
var last_pos = null
var last_snap_ms := 0.0
var snap_gaps: Array[float] = []
var seq := 0
var t_start := 0.0
var t_phase := 0.0
var in_acc := 0.0
var start_msg = null
var acked := 0
var sent_inputs := 0
var ev_kinds := {}

func now() -> float: return Time.get_ticks_msec() / 1000.0
func send(d: Dictionary) -> void: ws.send_text(JSON.stringify(d))

func _initialize() -> void:
	Engine.max_fps = 120
	var err := ws.connect_to_url(url)
	print("connect_to_url -> ", err, " (0 = OK)")
	t_start = now(); t_phase = now()

func _process(dt: float) -> bool:
	ws.poll()
	var st := ws.get_ready_state()
	if st == WebSocketPeer.STATE_CLOSED:
		print("CLOSED code=", ws.get_close_code(), " reason=", ws.get_close_reason(), " phase=", phase)
		return true
	if st == WebSocketPeer.STATE_OPEN and phase == "connecting":
		print("OPEN after %.0f ms" % ((now() - t_start) * 1000.0))
		send({"t": "create", "name": "GodotProbe"}); phase = "creating"
	while ws.get_available_packet_count() > 0:
		var pkt := ws.get_packet()
		var is_text := ws.was_string_packet()
		var txt := pkt.get_string_from_utf8()
		var t0 := Time.get_ticks_usec()
		var m = JSON.parse_string(txt)
		parse_usec += Time.get_ticks_usec() - t0; parse_bytes += pkt.size()
		if typeof(m) != TYPE_DICTIONARY:
			print("non-dict message: ", txt.substr(0, 80)); continue
		var t: String = m.get("t", "?")
		counts[t] = counts.get(t, 0) + 1
		match t:
			"joined":
				me = int(m["you"]); code = m["code"]
				print("joined: code=", code, " you=", me, " token_len=", str(m["token"]).length(), " text_frame=", is_text)
				send({"t": "bot", "add": true}); phase = "lobby"
			"lobby":
				var ps: Array = m["state"]["players"]
				if phase == "lobby" and ps.size() >= 2:
					print("lobby has ", ps.size(), " players: ", ps.map(func(p): return p["name"]), " phase=", m["state"]["phase"])
					send({"t": "start"}); phase = "starting"
			"start":
				start_msg = m
				print("start: you=", m["you"], " winHeight=", m["winHeight"], " tallest=", m["tallest"], " (", m["tallestName"], ") pickups=", (m["pickups"] as Array).size(), " bytes=", pkt.size())
				phase = "match"; t_phase = now()
			"snap":
				var nowms := Time.get_ticks_usec() / 1000.0
				if last_snap_ms > 0.0: snap_gaps.append(nowms - last_snap_ms)
				last_snap_ms = nowms
				for p in m["p"]:
					if int(p["i"]) == me:
						last_pos = Vector3(p["x"], p["h"], p["z"]); acked = int(p["sq"])
						if first_pos == null:
							first_pos = last_pos
							print("first snap: me x=%.3f z=%.3f h=%.4f hp=%s vh=%s players=%d vehicles=%d bytes=%d" % [p["x"], p["z"], p["h"], p["hp"], p["vh"], (m["p"] as Array).size(), (m["v"] as Array).size(), pkt.size()])
			"ev":
				var k: String = m["e"]["k"]; ev_kinds[k] = ev_kinds.get(k, 0) + 1
			"err":
				print("server err: ", m)
	if phase == "match":
		in_acc += dt
		while in_acc >= 1.0 / 30.0:
			in_acc -= 1.0 / 30.0; seq += 1; sent_inputs += 1
			# full throttle, slight steer: the same 'in' message the browser client sends
			send({"t": "in", "s": seq, "mx": 0, "my": 0, "yw": 0, "pt": 0, "b": 0, "th": 1, "st": 0.2})
		if now() - t_phase > 4.0:
			var moved: float = Vector2(last_pos.x - first_pos.x, last_pos.z - first_pos.z).length()
			snap_gaps.sort()
			print("message counts: ", counts, "  event kinds: ", ev_kinds)
			print("inputs sent=", sent_inputs, " last acked seq=", acked)
			print("taxi moved %.2f m in 4 s under server authority (first=%s last=%s)" % [moved, first_pos, last_pos])
			print("snapshot gap ms: median=%.1f p95=%.1f n=%d" % [snap_gaps[snap_gaps.size() / 2], snap_gaps[int(snap_gaps.size() * 0.95)], snap_gaps.size()])
			print("JSON.parse_string total: %.2f ms for %d bytes over %d messages (%.1f us/msg)" % [parse_usec / 1000.0, parse_bytes, counts.values().reduce(func(a, b): return a + b, 0), float(parse_usec) / max(1, counts.values().reduce(func(a, b): return a + b, 0))])
			send({"t": "leave"}); ws.close(1000, "probe done"); phase = "closing"
			print("RESULT: PASS" if moved > 5.0 and counts.get("snap", 0) > 40 else "RESULT: FAIL")
	if now() - t_start > 20.0:
		print("TIMEOUT in phase ", phase, " counts=", counts); return true
	return false
