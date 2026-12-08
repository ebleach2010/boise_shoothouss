extends SceneTree
# Headless Jolt run: drive the VehicleBody3D for 600 physics ticks, print state, exit.
var scene: Node
var n := 0
var t0 := 0
func _initialize() -> void:
	scene = load("res://main.tscn").instantiate()
	root.add_child(scene)
	t0 = Time.get_ticks_usec()
func _physics_process(_dt: float) -> bool:
	n += 1
	var car: VehicleBody3D = scene.car
	if n % 100 == 0 or n == 1:
		var wheels := []
		for c in car.get_children():
			if c is VehicleWheel3D: wheels.append("%s" % c.is_in_contact())
		print("tick %d pos=(%.6f, %.6f, %.6f) vel=%.5f m/s contact=%s" % [n, car.global_position.x, car.global_position.y, car.global_position.z, car.linear_velocity.length(), ",".join(wheels)])
	if n >= 600:
		var p := car.global_transform
		print("FINAL hash-input: ", var_to_str(p))
		print("FINAL sha: ", var_to_str(p).sha256_text().substr(0, 16), "  wall ms for 600 ticks: ", (Time.get_ticks_usec() - t0) / 1000.0)
		return true
	return false
