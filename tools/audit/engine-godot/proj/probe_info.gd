extends SceneTree
# Headless capability probe: which physics server, which classes exist.
func _init() -> void:
	print("engine: ", Engine.get_version_info()["string"])
	print("physics_engine setting: ", ProjectSettings.get_setting("physics/3d/physics_engine"))
	for p in ProjectSettings.get_property_list():
		if p["name"] == "physics/3d/physics_engine":
			print("physics_engine hint_string: ", p["hint_string"])
	print("jolt setting present: physics/jolt_physics_3d/simulation/velocity_steps = ", ProjectSettings.get_setting("physics/jolt_physics_3d/simulation/velocity_steps", "<none>"))
	print("PhysicsServer3D impl class: ", PhysicsServer3D.get_class())
	var names := ["JoltPhysicsServer3D", "VehicleBody3D", "VehicleWheel3D", "PhysicalBone3D", "PhysicalBoneSimulator3D", "Generic6DOFJoint3D", "ConeTwistJoint3D",
		"SpringBoneSimulator3D", "SkeletonIK3D", "TwoBoneIK3D", "FABRIK3D", "CCDIK3D", "LookAtModifier3D", "LightmapGI", "VoxelGI", "ReflectionProbe", "FogVolume", "Decal",
		"WebSocketPeer", "WebSocketMultiplayerPeer", "ENetMultiplayerPeer", "WebRTCPeerConnection", "MultiplayerSynchronizer", "MultiplayerSpawner",
		"AudioStreamGenerator", "AudioStreamWAV", "AudioStreamPolyphonic", "NavigationAgent3D", "ShapeCast3D", "SoftBody3D", "JoltJoint3D", "CSharpScript"]
	for n in names:
		print("  class ", n, ": ", ClassDB.class_exists(n))
	for m in ["space_step", "space_flush_queries", "space_set_active", "body_set_state", "body_test_motion"]:
		print("  PhysicsServer3D.", m, ": ", ClassDB.class_has_method("PhysicsServer3D", m))
	print("rendering method setting: ", ProjectSettings.get_setting("rendering/renderer/rendering_method"))
	print("rendering driver macos: ", ProjectSettings.get_setting("rendering/rendering_device/driver.macos", "<none>"))
	print("float is 64-bit: ", (0.1 + 0.2) == 0.30000000000000004, "  Vector3 component precision double build: ", Engine.get_version_info().get("hex", 0), " ", OS.has_feature("double"))
	quit()
