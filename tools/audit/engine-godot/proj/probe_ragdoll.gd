extends SceneTree
# Headless Jolt checks for the Build-2 building blocks:
#  T1: a spring-driven Generic6DOFJoint3D holding a limb against gravity (the "active" part of an active ragdoll)
#  T2: a PhysicalBoneSimulator3D ragdoll built in code, dropped on a floor (the passive part)
var arm: RigidBody3D; var sk: Skeleton3D; var sim: PhysicalBoneSimulator3D; var bones: Array[PhysicalBone3D] = []
var n := 0; const K := 60.0; const MASS := 2.0; const LEN := 0.6
var peak_speed := 0.0; var min_y := 99.0; var nan := false; var SC := 1.0
var ready_done := false
func setup() -> void:
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--scale="): SC = float(a.substr(8))
	var fl := StaticBody3D.new(); var fs := CollisionShape3D.new(); var fb := BoxShape3D.new(); fb.size = Vector3(50, 1, 50); fs.shape = fb; fl.add_child(fs); fl.position.y = -0.5; root.add_child(fl)
	# ---- T1
	var anchor := StaticBody3D.new(); anchor.position = Vector3(10, 3, 0); root.add_child(anchor)
	arm = RigidBody3D.new(); arm.mass = MASS; var cs := CollisionShape3D.new(); var bs := BoxShape3D.new(); bs.size = Vector3(0.1, 0.1, LEN); cs.shape = bs; arm.add_child(cs)
	arm.position = Vector3(10, 3, -LEN / 2.0); root.add_child(arm)   # limb sticks out along -Z from the anchor
	var j := Generic6DOFJoint3D.new(); j.position = Vector3(10, 3, 0); root.add_child(j)
	j.node_a = j.get_path_to(anchor); j.node_b = j.get_path_to(arm)
	for axis in ["x", "y", "z"]:
		j.set("linear_limit_%s/enabled" % axis, true); j.set("linear_limit_%s/upper_distance" % axis, 0.0); j.set("linear_limit_%s/lower_distance" % axis, 0.0)
	j.set("angular_limit_y/enabled", true); j.set("angular_limit_y/upper_angle", 0.0); j.set("angular_limit_y/lower_angle", 0.0)
	j.set("angular_limit_z/enabled", true); j.set("angular_limit_z/upper_angle", 0.0); j.set("angular_limit_z/lower_angle", 0.0)
	j.set("angular_limit_x/enabled", false)
	j.set("angular_spring_x/enabled", true); j.set("angular_spring_x/stiffness", K); j.set("angular_spring_x/damping", 6.0); j.set("angular_spring_x/equilibrium_point", 0.0)
	# ---- T2: pelvis -> chest -> head, two legs (thigh + shin)
	sk = Skeleton3D.new(); root.add_child(sk); sk.position = Vector3(0, 0.6 * SC, 0)
	var defs := [["pelvis", -1, Vector3(0, 1.0, 0)], ["chest", 0, Vector3(0, 0.3, 0)], ["head", 1, Vector3(0, 0.35, 0)],
		["thigh_l", 0, Vector3(-0.12, -0.05, 0)], ["shin_l", 3, Vector3(0, -0.45, 0)], ["thigh_r", 0, Vector3(0.12, -0.05, 0)], ["shin_r", 5, Vector3(0, -0.45, 0)]]
	for d in defs:
		var i := sk.add_bone(d[0]); if d[1] >= 0: sk.set_bone_parent(i, d[1])
		sk.set_bone_rest(i, Transform3D(Basis(), d[2] * SC)); sk.set_bone_pose_position(i, d[2] * SC)
	sim = PhysicalBoneSimulator3D.new(); sk.add_child(sim)
	for i in defs.size():
		var pb := PhysicalBone3D.new(); pb.name = "PB_" + defs[i][0]; pb.mass = (4.0 if i < 2 else 2.0) * SC * SC * SC
		var c := CollisionShape3D.new(); var cap := CapsuleShape3D.new(); cap.radius = 0.09 * SC; cap.height = 0.3 * SC; c.shape = cap; pb.add_child(c)
		sim.add_child(pb); pb.bone_name = defs[i][0]
		pb.global_transform = sk.global_transform * sk.get_bone_global_pose(i)
		bones.append(pb)
	for i in range(1, bones.size()):   # create the joints only once every body sits at its final pose
		bones[i].joint_type = PhysicalBone3D.JOINT_TYPE_CONE
		bones[i].set("joint_constraints/swing_span", 40.0); bones[i].set("joint_constraints/twist_span", 20.0)
	sim.physical_bones_start_simulation()
	print("ragdoll: %d physical bones, simulating=%s, physics server=%s" % [bones.size(), sim.is_simulating_physics(), ProjectSettings.get_setting("physics/3d/physics_engine")])

func _physics_process(_dt: float) -> bool:
	if not ready_done:
		ready_done = true; setup(); return false
	n += 1
	for b in bones:
		var p := b.global_position
		if is_nan(p.x) or is_nan(p.y): nan = true
		min_y = minf(min_y, p.y); peak_speed = maxf(peak_speed, b.linear_velocity.length())
	if false:
		print("  tick %d: pelvis y=%.3f head y=%.3f shin_l y=%.3f | pelvis-chest dist=%.3f chest-head dist=%.3f" % [n, bones[0].global_position.y, bones[2].global_position.y, bones[4].global_position.y, bones[0].global_position.distance_to(bones[1].global_position), bones[1].global_position.distance_to(bones[2].global_position)])
	if n == 480:
		var rest_speed := 0.0
		for b in bones: rest_speed = maxf(rest_speed, b.linear_velocity.length())
		var spine := bones[0].global_position.distance_to(bones[1].global_position); var neck := bones[1].global_position.distance_to(bones[2].global_position)
		print("T2 ragdoll scale=%s (standing height ~%.2f m, capsule radius %.4f m) after 8 s: NaN=%s | lowest bone centre y = %.2f x capsule radius (1.00 = resting exactly on the floor, <1 = sunk in) | residual speed = %.4f body-heights/s | spine joint length error %.1f%% neck %.1f%%" % [str(SC), 2.25 * SC, 0.09 * SC, nan, min_y / (0.09 * SC), rest_speed / (2.25 * SC), absf(spine - 0.3 * SC) / (0.3 * SC) * 100.0, absf(neck - 0.35 * SC) / (0.35 * SC) * 100.0])
		# T1 result: droop angle of the limb below horizontal
		var d := (arm.global_position - Vector3(10, 3, 0)).normalized()
		var droop := asin(clampf(-d.y, -1.0, 1.0))
		# analytic static equilibrium: K*theta = m*g*(L/2)*cos(theta)
		var th := 0.5
		for i in 60: th = MASS * 9.8 * (LEN / 2.0) * cos(th) / K
		print("T1 spring joint: limb droop=%.4f rad (%.1f deg); analytic equilibrium for K=%.0f is %.4f rad; free-hanging would be 1.5708 rad; angular speed now=%.4f rad/s" % [droop, rad_to_deg(droop), K, th, arm.angular_velocity.length()])
		return true
	return false
