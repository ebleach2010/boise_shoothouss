extends SceneTree
func _init() -> void:
	for p in ProjectSettings.get_property_list():
		var n: String = p["name"]
		if n.begins_with("physics/jolt_physics_3d/"): print(n, " = ", ProjectSettings.get_setting(n))
	quit()
