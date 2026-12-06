extends SceneTree
# --role=server : headless authoritative Godot server (real Boise collision + Jolt taxi per peer), ENet on UDP 2652
# --role=client : headless Godot client, sends inputs at 30 Hz, reads 20 Hz states
var role := "server"; var net: Node; var tick := 0; var spawn := Vector3.ZERO; var dir := Vector3.FORWARD
var t0 := 0.0; var seq := 0; var acc := 0.0; var connected := false; var setup_done := false
func now() -> float: return Time.get_ticks_msec() / 1000.0
func rss_mb() -> float:
	for line in FileAccess.get_file_as_string("/proc/self/status").split("\n"):
		if line.begins_with("VmRSS:"): return float(line.split(":")[1].strip_edges().split(" ")[0]) / 1024.0
	return -1.0
func setup() -> void:
	var map_path := ""
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--role="): role = a.substr(7)
		if a.begins_with("--map="): map_path = a.substr(6)
	net = load("res://net_node.gd").new(); net.name = "Net"; root.add_child(net)
	var peer := ENetMultiplayerPeer.new()
	if role == "server":
		var map: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(map_path))
		var city := Node3D.new(); root.add_child(city); var st := CityBuilder.build(map, city, false)
		var s0: Array = map["spawns"][0]; spawn = Vector3(s0[0], 0.6, s0[1]); dir = Vector3(cos(s0[2]), 0, sin(s0[2]))
		var err := peer.create_server(2652, 4)
		root.multiplayer.multiplayer_peer = peer
		root.multiplayer.peer_connected.connect(func(id: int):
			var car: VehicleBody3D = net.make_car(); root.add_child(car)
			car.global_transform = Transform3D(Basis.looking_at(-dir), spawn); net.cars[id] = car
			print("[server] peer ", id, " connected -> taxi spawned at ", spawn))
		root.multiplayer.peer_disconnected.connect(func(id: int): print("[server] peer ", id, " disconnected"))
		print("[server] ENet create_server -> %d; city %s; RSS %.0f MB" % [err, st, rss_mb()])
	else:
		Engine.max_fps = 120
		var err := peer.create_client("127.0.0.1", 2652)
		root.multiplayer.multiplayer_peer = peer
		root.multiplayer.connected_to_server.connect(func(): connected = true; t0 = now(); print("[client] connected, my id=", root.multiplayer.get_unique_id()))
		root.multiplayer.connection_failed.connect(func(): print("[client] connection FAILED"))
		print("[client] ENet create_client -> ", err)
	t0 = now()
func _physics_process(_dt: float) -> bool:
	if not setup_done: setup_done = true; setup(); return false
	if role != "server": return false
	tick += 1
	if tick % 3 == 0:   # 20 Hz at a 60 Hz physics tick
		for id in net.cars:
			var car: VehicleBody3D = net.cars[id]
			net.s_state.rpc_id(id, tick, car.get_meta("seq", 0), car.global_position, car.linear_velocity)
	if tick % 300 == 0: print("[server] tick %d RSS %.0f MB peers=%d" % [tick, rss_mb(), net.cars.size()])
	return now() - t0 > 14.0
func _process(dt: float) -> bool:
	if role != "client" or not setup_done: return false
	if connected:
		acc += dt
		while acc >= 1.0 / 30.0:
			acc -= 1.0 / 30.0; seq += 1; net.c_input.rpc_id(1, seq, 1.0, 0.0)
		if now() - t0 > 5.0:
			var moved: float = (net.last_state - net.first_state).length() if net.first_state != null else -1.0
			print("[client] states received=%d (%.1f Hz) last server tick=%d acked seq=%d of %d sent; taxi moved %.2f m, speed %.2f m/s, y=%.3f" % [net.states, net.states / 5.0, net.last_tick, net.last_seq, seq, moved, net.last_speed, net.last_state.y])
			print("[client] RESULT: ", "PASS" if moved > 5.0 and net.states > 60 else "FAIL")
			return true
	return now() - t0 > 12.0
