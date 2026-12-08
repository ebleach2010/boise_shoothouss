extends SceneTree
func _init():
	print("version=", Engine.get_version_info().string)
	print("phys_engine_setting=", ProjectSettings.get_setting("physics/3d/physics_engine"))
	for m in ["space_step","space_flush_queries","space_create","space_set_active","body_get_direct_state","body_set_state","set_active"]:
		print("PhysicsServer3D.", m, "=", ClassDB.class_has_method("PhysicsServer3D", m))
	for m in ["space_step","space_flush_queries"]:
		print("PhysicsServer2D.", m, "=", ClassDB.class_has_method("PhysicsServer2D", m))
	var names := []
	for c in ClassDB.get_class_list():
		var lc := String(c).to_lower()
		if lc.find("vehicle") >= 0 or lc.find("jolt") >= 0 or lc.find("ragdoll") >= 0 or lc.find("physicalbone") >= 0:
			names.append(String(c))
	names.sort()
	print("classes=", names)
	var props := []
	for p in ClassDB.class_get_property_list("VehicleWheel3D", true):
		props.append(p.name)
	print("VehicleWheel3D props=", props)
	var vprops := []
	for p in ClassDB.class_get_property_list("VehicleBody3D", true):
		vprops.append(p.name)
	print("VehicleBody3D props=", vprops)
	var jm := []
	for m in ClassDB.class_get_method_list("JoltPhysicsServer3D", true):
		jm.append(m.name)
	print("JoltPhysicsServer3D own methods=", jm)
	print("server class=", PhysicsServer3D.get_class())
	quit()
