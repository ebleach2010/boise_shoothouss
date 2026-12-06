extends SceneTree
# How expensive is procedural audio in GDScript? (the browser client synthesises everything with native WebAudio nodes)
func _init() -> void:
	var rate := 44100; var n := rate
	var t0 := Time.get_ticks_usec()
	var buf := PackedVector2Array(); buf.resize(n)
	var ph := 0.0; var ph2 := 0.0; var lp := 0.0
	for i in n:
		var t := float(i) / rate
		ph += TAU * 110.0 / rate; ph2 += TAU * 223.0 / rate
		var noise := randf() * 2.0 - 1.0; lp += (noise - lp) * 0.08          # one-pole low-pass
		var s := (sin(ph) * 0.5 + (fmod(ph2, TAU) / PI - 1.0) * 0.25 + lp * 0.3) * exp(-3.0 * t)
		buf[i] = Vector2(s, s)
	var ms := (Time.get_ticks_usec() - t0) / 1000.0
	print("GDScript synth: 1.0 s of 44.1 kHz stereo (2 osc + filtered noise + envelope) took %.1f ms => %.1fx realtime for ONE voice" % [ms, 1000.0 / ms])
	# bake into a playable AudioStreamWAV (the practical route: pre-render at load, then pitch/volume it natively)
	t0 = Time.get_ticks_usec()
	var pcm := PackedByteArray(); pcm.resize(n * 2)
	for i in n: pcm.encode_s16(i * 2, int(clampf(buf[i].x, -1.0, 1.0) * 32767.0))
	var wav := AudioStreamWAV.new(); wav.format = AudioStreamWAV.FORMAT_16_BITS; wav.mix_rate = rate; wav.stereo = false; wav.data = pcm
	print("baked AudioStreamWAV: %.2f s long, %.1f ms to pack; AudioStreamGenerator available=%s; audio driver here='%s'" % [wav.get_length(), (Time.get_ticks_usec() - t0) / 1000.0, ClassDB.class_exists("AudioStreamGenerator"), AudioServer.get_driver_name()])
	var fx := []
	for c in ["AudioEffectLowPassFilter", "AudioEffectReverb", "AudioEffectDistortion", "AudioEffectPitchShift", "AudioEffectCompressor", "AudioStreamPlayer3D", "AudioListener3D"]: fx.append("%s=%s" % [c, ClassDB.class_exists(c)])
	print("native audio building blocks: ", ", ".join(fx))
	quit()
