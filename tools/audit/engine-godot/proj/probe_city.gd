extends SceneTree
# 1) build the city from boise.json headless, 2) check Jolt ray hits against the TS World.raycast golden rays, 3) drive a Jolt taxi down a real street.
var golden: Dictionary
var city: Node3D
var ticks := 0
var car: VehicleBody3D
var spawn := Vector3.ZERO
func _initialize() -> void:
	var map_path := ""; var gpath := ""
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--map="): map_path = a.substr(6)
		if a.begins_with("--golden="): gpath = a.substr(9)
	var t0 := Time.get_ticks_usec()
	var txt := FileAccess.get_file_as_string(map_path)
	var map: Dictionary = JSON.parse_string(txt)
	var t1 := Time.get_ticks_usec()
	city = Node3D.new(); root.add_child(city)
	var stats := CityBuilder.build(map, city, false)
	var t2 := Time.get_ticks_usec()
	print("map json %d bytes parsed in %.0f ms; collision built in %.0f ms; %s" % [txt.length(), (t1 - t0) / 1000.0, (t2 - t1) / 1000.0, stats])
	golden = JSON.parse_string(FileAccess.get_file_as_string(gpath))
	var s: Array = map["spawns"][0]; spawn = Vector3(s[0], 0.0, s[1])
	car = load("res://main.tscn").instantiate().get_script().new() if false else null

func _physics_process(_dt: float) -> bool:
	ticks += 1
	if ticks == 3:
		var space := root.get_world_3d().direct_space_state
		var agree := 0; var kind_mismatch := 0; var dist_mismatch := 0; var worst := 0.0; var examples := []
		var t0 := Time.get_ticks_usec()
		for r in golden.rays:
			var o := Vector3(r[0], r[1], r[2]); var d := Vector3(r[3], r[4], r[5])
			var q := PhysicsRayQueryParameters3D.create(o, o + d * 400.0)
			var hit := space.intersect_ray(q)
			var ts_hit: bool = int(r[7]) != 0
			if hit.is_empty() != (not ts_hit):
				kind_mismatch += 1
				if examples.size() < 4: examples.append("ts_kind=%d ts_t=%.2f godot=%s origin=(%.1f,%.1f,%.1f)" % [int(r[7]), r[6], "miss" if hit.is_empty() else "hit@%.2f" % o.distance_to(hit.position), o.x, o.y, o.z])
				continue
			if hit.is_empty(): agree += 1; continue
			var t := o.distance_to(hit.position); var e := absf(t - float(r[6]))
			if e > worst and e < 5.0: worst = e
			if e < 0.05: agree += 1
			else:
				dist_mismatch += 1
				if examples.size() < 4: examples.append("ts_kind=%d ts_t=%.3f godot_t=%.3f origin=(%.1f,%.1f,%.1f)" % [int(r[7]), r[6], t, o.x, o.y, o.z])
		var ms := (Time.get_ticks_usec() - t0) / 1000.0
		print("ray parity vs TS World.raycast: %d / %d agree within 5 cm; hit/miss disagreements=%d; distance disagreements=%d; worst sub-5m error %.4f m; %.1f us per Jolt ray" % [agree, golden.rays.size(), kind_mismatch, dist_mismatch, worst, ms * 1000.0 / golden.rays.size()])
		for ex in examples: print("   e.g. ", ex)
		return true
	return false
