extends SceneTree
# Render the real Boise map (prisms only) at night with shadowed lights; save PNGs + frame times. Driver chosen on the command line.
var n := 0; var last := 0; var times: Array[float] = []
var out := "user://city"; var cam: Camera3D; var map: Dictionary; var sp := Vector3.ZERO; var dir := Vector3.FORWARD
func _initialize() -> void:
	var map_path := ""
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--map="): map_path = a.substr(6)
		if a.begins_with("--out="): out = a.substr(6)
	root.size = Vector2i(1280, 720)
	map = JSON.parse_string(FileAccess.get_file_as_string(map_path))
	var city := Node3D.new(); root.add_child(city)
	var t0 := Time.get_ticks_usec()
	var stats := CityBuilder.build(map, city, true)
	print("city meshes+collision built in %.0f ms %s" % [(Time.get_ticks_usec() - t0) / 1000.0, stats])
	var env := WorldEnvironment.new(); var e := Environment.new()
	e.background_mode = Environment.BG_COLOR; e.background_color = Color(0.012, 0.016, 0.03)
	e.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR; e.ambient_light_color = Color(0.1, 0.13, 0.22); e.ambient_light_energy = 0.5
	e.tonemap_mode = Environment.TONE_MAPPER_ACES; e.glow_enabled = true; e.ssao_enabled = true
	e.fog_enabled = true; e.fog_light_color = Color(0.05, 0.06, 0.1); e.fog_density = 0.0015
	if "--gi=1" in OS.get_cmdline_user_args():
		e.sdfgi_enabled = true; e.volumetric_fog_enabled = true; e.volumetric_fog_density = 0.01; e.ssr_enabled = true; e.ssil_enabled = true
		print("GI variant: SDFGI + volumetric fog + SSR + SSIL enabled")
	env.environment = e; root.add_child(env)
	var moon := DirectionalLight3D.new(); moon.rotation_degrees = Vector3(-38, 40, 0); moon.light_energy = 0.25; moon.light_color = Color(0.6, 0.7, 1.0); moon.shadow_enabled = true
	moon.directional_shadow_max_distance = 400; root.add_child(moon)
	var s0: Array = map["spawns"][0]; sp = Vector3(s0[0], 0, s0[1]); dir = Vector3(cos(s0[2]), 0, sin(s0[2]))
	# warm street lights at road vertices near the centre: omni, no shadows; four of them shadow-casting
	var placed := 0
	for r in map["roads"]:
		var p: Array = r["p"]
		for i in range(0, p.size() - 1, 2):
			var pos := Vector3(p[i], 6.0, p[i + 1])
			if Vector2(pos.x - sp.x, pos.z - sp.z).length() > 220 or placed >= 96: continue
			var l := OmniLight3D.new(); l.position = pos; l.omni_range = 26; l.light_energy = 5.0; l.light_color = Color(1.0, 0.74, 0.42); l.shadow_enabled = placed < 4
			root.add_child(l); placed += 1
	print("street lights placed: ", placed)
	cam = Camera3D.new(); cam.far = 3000; cam.fov = 60; root.add_child(cam)
	cam.current = true
	print("method=", RenderingServer.get_current_rendering_method(), " driver=", RenderingServer.get_current_rendering_driver_name(), " adapter='", RenderingServer.get_video_adapter_name(), "'")
	last = Time.get_ticks_usec()
func _process(_dt: float) -> bool:
	n += 1
	if n == 1: cam.look_at_from_position(sp - dir * 160.0 + Vector3(0, 110, 0), sp + dir * 60.0)
	var t := Time.get_ticks_usec(); times.append((t - last) / 1000.0); last = t
	if n == 24:
		root.get_texture().get_image().save_png(out + "_aerial.png")
		var tt := times.slice(8); tt.sort()
		print("aerial: frame ms median=%.0f max=%.0f (%.2f fps) draw calls=%d prims=%d" % [tt[tt.size() / 2], tt[-1], 1000.0 / tt[tt.size() / 2], Performance.get_monitor(Performance.RENDER_TOTAL_DRAW_CALLS_IN_FRAME), Performance.get_monitor(Performance.RENDER_TOTAL_PRIMITIVES_IN_FRAME)])
		cam.look_at_from_position(sp + Vector3(0, 1.7, 0), sp + dir * 60.0 + Vector3(0, 6, 0)); times.clear()
	if n == 48:
		root.get_texture().get_image().save_png(out + "_street.png")
		var tt := times.slice(8); tt.sort()
		print("street: frame ms median=%.0f max=%.0f (%.2f fps)" % [tt[tt.size() / 2], tt[-1], 1000.0 / tt[tt.size() / 2]])
		return true
	return false
