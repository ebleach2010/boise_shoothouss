// Shape of an interaction file (files starting with "_" are not loaded). One file per build: b1-lighting.mjs, ...
// Every entry must prove, from server-sent state, that the thing in the picture is really happening before it
// takes the picture. ctx is described in ../interactions.mjs.
export default [
  {
    id: 'flashlight-exposure',          // file name of the picture
    build: 1,                           // which build delivered it
    title: 'Flashlight on a player puts a "!" over them',
    brief: 'page 3, "DIRECT FLASHLIGHT -> ! ABOVE TARGET"',   // where the visual brief asks for it
    staged: 'Two players placed 6 m apart on the street outside the reference restaurant; A switches the tactical flashlight on and faces B.',
    async stage(ctx) {
      // position both players, act through normal play messages, then:
      // const s = await ctx.state(ctx.a); ctx.prove('server reports B exposed to A', /* a fact from s.players / s.snap */ true);
      // await ctx.shot(ctx.a, 'A\'s view: B in the beam with the marker above them');
    },
  },
];
