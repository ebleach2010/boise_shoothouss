extends Node
# Shared by the headless Godot server and the Godot client (variant B2: Godot on both ends, Jolt authoritative).
var cars := {}
var states := 0; var first_state = null; var last_state := Vector3.ZERO; var last_tick := 0; var last_seq := 0; var last_speed := 0.0
static func make_car() -> VehicleBody3D:
	var car := VehicleBody3D.new(); car.mass = 1500
	var cs := CollisionShape3D.new(); var cb := BoxShape3D.new(); cb.size = Vector3(1.9, 1.0, 4.6); cs.shape = cb; cs.position.y = 0.6; car.add_child(cs)
	for wx in [-0.85, 0.85]:
		for wz in [-1.4, 1.4]:
			var w := VehicleWheel3D.new(); w.position = Vector3(wx, 0.35, wz); w.wheel_radius = 0.33; w.wheel_rest_length = 0.18; w.suspension_travel = 0.2
			w.suspension_stiffness = 45.0; w.damping_compression = 2.3; w.damping_relaxation = 3.2; w.wheel_friction_slip = 2.5
			w.use_as_traction = wz > 0; w.use_as_steering = wz < 0; car.add_child(w)
	return car
@rpc("any_peer", "call_remote", "unreliable_ordered")
func c_input(seq: int, throttle: float, steer: float) -> void:
	if not multiplayer.is_server(): return
	var car = cars.get(multiplayer.get_remote_sender_id())
	if car == null: return
	car.engine_force = clampf(throttle, -1.0, 1.0) * 4000.0; car.steering = clampf(steer, -1.0, 1.0) * 0.4; car.set_meta("seq", seq)
@rpc("authority", "call_remote", "unreliable_ordered")
func s_state(tick: int, seq: int, pos: Vector3, vel: Vector3) -> void:
	states += 1; last_state = pos; last_tick = tick; last_seq = seq; last_speed = vel.length()
	if first_state == null: first_state = pos
