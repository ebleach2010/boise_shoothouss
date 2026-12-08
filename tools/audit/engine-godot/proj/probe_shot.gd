extends SceneTree
# Render the trivial scene with whatever driver was requested, save a PNG, report adapter + frame times.
var scene: Node
var n := 0
var times: Array[float] = []
var last := 0
var out := "user://shot.png"
func _initialize() -> void:
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--out="): out = a.substr(6)
	root.size = Vector2i(1280, 720)
	scene = load("res://main.tscn").instantiate()
	root.add_child(scene)
	print("method=", RenderingServer.get_current_rendering_method(), " driver=", RenderingServer.get_current_rendering_driver_name(), " adapter='", RenderingServer.get_video_adapter_name(), "' vendor='", RenderingServer.get_video_adapter_vendor(), "' api=", RenderingServer.get_video_adapter_api_version())
	last = Time.get_ticks_usec()
func _process(_dt: float) -> bool:
	n += 1
	var t := Time.get_ticks_usec(); times.append((t - last) / 1000.0); last = t
	if n == 150:
		var img := root.get_texture().get_image()
		var err := img.save_png(out)
		var c := img.get_pixel(640, 500)
		times = times.slice(30); times.sort()
		print("saved ", out, " err=", err, " size=", img.get_size(), " center-ish pixel=", c)
		print("frame ms (after warmup): median=%.1f p95=%.1f  => %.1f fps at 1280x720" % [times[times.size() / 2], times[int(times.size() * 0.95)], 1000.0 / times[times.size() / 2]])
		print("draw calls=", Performance.get_monitor(Performance.RENDER_TOTAL_DRAW_CALLS_IN_FRAME), " prims=", Performance.get_monitor(Performance.RENDER_TOTAL_PRIMITIVES_IN_FRAME))
		return true
	return false
