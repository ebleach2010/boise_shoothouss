class_name CityBuilder
extends RefCounted
# boise.json (the existing map asset, unchanged) -> chunked render meshes + Jolt trimesh collision. Buildings as solid prisms only (probe scope).
const CELL := 200.0
static func build(map: Dictionary, parent: Node3D, with_visuals: bool) -> Dictionary:
	var stats := {"buildings": 0, "wall_tris": 0, "roof_tris": 0, "roof_fail": 0, "chunks": 0}
	var chunks := {}   # key -> {"v": PackedVector3Array, "n": PackedVector3Array, "c": PackedColorArray}
	var palette := {"restaurant": Color(0.55, 0.36, 0.3), "retail": Color(0.5, 0.45, 0.38), "office": Color(0.36, 0.4, 0.46), "garage": Color(0.4, 0.4, 0.4), "industrial": Color(0.42, 0.38, 0.33)}
	for b in map["buildings"]:
		var p: Array = b["p"]; var n := p.size() / 2; var h: float = b["h"]
		if n < 3: continue
		stats.buildings += 1
		var cx := 0.0; var cz := 0.0
		for i in n: cx += p[i * 2]; cz += p[i * 2 + 1]
		cx /= n; cz /= n
		var key := Vector2i(floori(cx / CELL), floori(cz / CELL))
		if not chunks.has(key): chunks[key] = {"v": PackedVector3Array(), "n": PackedVector3Array(), "c": PackedColorArray()}
		var ch: Dictionary = chunks[key]
		var col: Color = palette.get(b["c"], Color(0.45, 0.43, 0.42))
		var poly := PackedVector2Array()
		var area := 0.0
		for i in n:
			var x0: float = p[i * 2]; var z0: float = p[i * 2 + 1]; var x1: float = p[((i + 1) % n) * 2]; var z1: float = p[((i + 1) % n) * 2 + 1]
			poly.append(Vector2(x0, z0)); area += x0 * z1 - x1 * z0
		var s := 1.0 if area > 0.0 else -1.0
		for i in n:
			var a := poly[i]; var c := poly[(i + 1) % n]
			var t := (c - a).normalized(); var nrm := Vector3(t.y * s, 0, -t.x * s)   # same outward-normal rule as World.edge()
			var v0 := Vector3(a.x, 0, a.y); var v1 := Vector3(c.x, 0, c.y); var v2 := Vector3(c.x, h, c.y); var v3 := Vector3(a.x, h, a.y)
			var quad := [v0, v1, v2, v0, v2, v3] if s < 0.0 else [v0, v2, v1, v0, v3, v2]
			for q in quad: ch.v.append(q); ch.n.append(nrm); ch.c.append(col)
			stats.wall_tris += 2
		var tri := Geometry2D.triangulate_polygon(poly)
		if tri.is_empty(): stats.roof_fail += 1
		for k in range(0, tri.size(), 3):
			var r := [poly[tri[k]], poly[tri[k + 1]], poly[tri[k + 2]]]
			var up := (Vector3(r[1].x, 0, r[1].y) - Vector3(r[0].x, 0, r[0].y)).cross(Vector3(r[2].x, 0, r[2].y) - Vector3(r[0].x, 0, r[0].y)).y
			if up > 0.0: r = [r[0], r[2], r[1]]   # Godot front faces are clockwise
			for q in r: ch.v.append(Vector3(q.x, h, q.y)); ch.n.append(Vector3.UP); ch.c.append(col.darkened(0.35))
			stats.roof_tris += 1
	var body := StaticBody3D.new(); body.name = "CityCollision"; parent.add_child(body)
	var mat := StandardMaterial3D.new(); mat.vertex_color_use_as_albedo = true; mat.roughness = 0.85
	for key in chunks:
		var ch: Dictionary = chunks[key]
		var shape := ConcavePolygonShape3D.new(); shape.backface_collision = true; shape.set_faces(ch.v)
		var cs := CollisionShape3D.new(); cs.shape = shape; body.add_child(cs)
		if with_visuals:
			var arr := []; arr.resize(Mesh.ARRAY_MAX); arr[Mesh.ARRAY_VERTEX] = ch.v; arr[Mesh.ARRAY_NORMAL] = ch.n; arr[Mesh.ARRAY_COLOR] = ch.c
			var mesh := ArrayMesh.new(); mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arr); mesh.surface_set_material(0, mat)
			var mi := MeshInstance3D.new(); mi.mesh = mesh; parent.add_child(mi)
		stats.chunks += 1
	var ground := StaticBody3D.new(); var gs := CollisionShape3D.new(); var gb := BoxShape3D.new(); gb.size = Vector3(4000, 2, 4000); gs.shape = gb; ground.add_child(gs); ground.position.y = -1.0
	if with_visuals:
		var gm := MeshInstance3D.new(); var pm := PlaneMesh.new(); pm.size = Vector2(4000, 4000); gm.mesh = pm; gm.position.y = 1.0
		var gmat := StandardMaterial3D.new(); gmat.albedo_color = Color(0.09, 0.09, 0.1); gmat.roughness = 0.7; gm.material_override = gmat; ground.add_child(gm)
	parent.add_child(ground)
	return stats
