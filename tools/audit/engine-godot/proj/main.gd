extends Node3D
# Trivial 3D scene built in code: floor, lit box, a Jolt VehicleBody3D taxi, a spot light with shadows.
var car: VehicleBody3D
var frames := 0

func _ready() -> void:
	var env := WorldEnvironment.new()
	var e := Environment.new()
	e.background_mode = Environment.BG_COLOR
	e.background_color = Color(0.02, 0.03, 0.06)
	e.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	e.ambient_light_color = Color(0.08, 0.1, 0.16)
	e.tonemap_mode = Environment.TONE_MAPPER_FILMIC
	e.glow_enabled = true
	e.fog_enabled = true
	e.fog_density = 0.01
	env.environment = e
	add_child(env)

	var floor_body := StaticBody3D.new()
	var fs := CollisionShape3D.new()
	var box := BoxShape3D.new(); box.size = Vector3(200, 1, 200)
	fs.shape = box; floor_body.add_child(fs); floor_body.position.y = -0.5
	var fm := MeshInstance3D.new(); var bm := BoxMesh.new(); bm.size = Vector3(200, 1, 200); fm.mesh = bm
	var mat := StandardMaterial3D.new(); mat.albedo_color = Color(0.18, 0.18, 0.2); mat.roughness = 0.9; fm.material_override = mat
	floor_body.add_child(fm); add_child(floor_body)

	for i in 6:
		var b := MeshInstance3D.new(); var m := BoxMesh.new(); m.size = Vector3(6, 10 + i * 6, 6); b.mesh = m
		b.position = Vector3(-20 + i * 9, m.size.y / 2, -18)
		var bmat := StandardMaterial3D.new(); bmat.albedo_color = Color(0.5, 0.45, 0.4); b.material_override = bmat
		add_child(b)

	car = VehicleBody3D.new(); car.mass = 1500
	var cs := CollisionShape3D.new(); var cb := BoxShape3D.new(); cb.size = Vector3(1.9, 1.0, 4.6); cs.shape = cb; cs.position.y = 0.6
	car.add_child(cs)
	var cm := MeshInstance3D.new(); var cbm := BoxMesh.new(); cbm.size = Vector3(1.9, 1.0, 4.6); cm.mesh = cbm; cm.position.y = 0.6
	var ymat := StandardMaterial3D.new(); ymat.albedo_color = Color(1.0, 0.8, 0.1); cm.material_override = ymat
	car.add_child(cm)
	for wx in [-0.85, 0.85]:
		for wz in [-1.4, 1.4]:
			var w := VehicleWheel3D.new()
			w.position = Vector3(wx, 0.35, wz)
			w.wheel_radius = 0.33; w.wheel_rest_length = 0.18; w.suspension_travel = 0.2
			w.suspension_stiffness = 45.0; w.damping_compression = 2.3; w.damping_relaxation = 3.2
			w.wheel_friction_slip = 2.5
			w.use_as_traction = wz > 0; w.use_as_steering = wz < 0
			car.add_child(w)
	car.position = Vector3(0, 1.0, 0)
	add_child(car)

	var spot := SpotLight3D.new(); spot.position = Vector3(0, 9, 6); spot.rotation_degrees = Vector3(-60, 0, 0)
	spot.light_energy = 12; spot.spot_range = 30; spot.spot_angle = 40; spot.shadow_enabled = true; spot.light_color = Color(1.0, 0.82, 0.55)
	add_child(spot)
	var omni := OmniLight3D.new(); omni.position = Vector3(-8, 3, -6); omni.light_energy = 4; omni.omni_range = 14; omni.shadow_enabled = true; omni.light_color = Color(0.5, 0.7, 1.0)
	add_child(omni)

	var cam := Camera3D.new(); cam.position = Vector3(7, 5, 11); add_child(cam); cam.look_at(Vector3(0, 0.8, 0)); cam.current = true

func _physics_process(_dt: float) -> void:
	frames += 1
	car.engine_force = 3000.0 if frames > 60 else 0.0
	car.steering = 0.15 if frames > 120 else 0.0
