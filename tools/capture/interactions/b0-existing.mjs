// What the prototype could already do before the visual-brief builds. Kept so the gallery tool has something real to
// run against from day one; later builds supersede these with the versions the brief describes.
export default [
  {
    id: 'tactical-flashlight-on-player', build: 0,
    title: 'Tactical flashlight lighting another player (prototype version, no exposure marker yet)',
    brief: 'page 3, "TACTICAL FLASHLIGHT: player-toggle; keep the prior 2x damage dealt / 2x damage received rule"',
    staged: 'Both players set to 1.2 m and placed 5 m apart on the street outside the reference restaurant with the debug teleport; A presses the flashlight key and faces B.',
    async stage(ctx) {
      const p = await ctx.place(); const d = p.door; const ax = d.x + d.nx * 6, az = d.z + d.nz * 6, bx = ax - d.nz * 5, bz = az + d.nx * 5;
      await ctx.put(ctx.a, ax, az, 3); await ctx.put(ctx.b, bx, bz, 3); await ctx.wait(2500);
      const sa0 = await ctx.state(ctx.a); const B = sa0.players.find((q) => q.id !== sa0.you);
      await ctx.look(ctx.a, Math.atan2(-(B.x - sa0.x), -(B.z - sa0.z)), -0.02);
      await ctx.send(ctx.a, { t: 'act', a: 'flash' });
      await ctx.until(ctx.a, () => window.__dr.hud.flash === true);
      await ctx.wait(1200);
      const sa = await ctx.state(ctx.a); const sb = await ctx.state(ctx.b);
      ctx.prove('server says A\'s flashlight is on (flag in A\'s own snapshot)', (sa.snap.f & 2) === 2);
      ctx.prove('B\'s client has A in its own copy of the match', sb.players.some((q) => q.id === sa.you));
      ctx.prove('the two players are within 6 m of each other on the server', Math.hypot(sa.x - B.x, sa.z - B.z) < 6);
      await ctx.shot(ctx.a, 'A\'s view down the street: B standing in A\'s flashlight beam');
    },
  },
];
