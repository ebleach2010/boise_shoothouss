import { describe, it, expect } from 'vitest';
import { STAGES } from '../../tools/physics/heli-course';

/**
 * The helicopter flight course (tools/physics/heli-course.ts) as assertions: every stage flies headless on the proving
 * ground, a flat disc and Boise, and every check it prints must pass. Run the script itself to see the measured numbers:
 *   npx tsx tools/physics/heli-course.ts            (node --expose-gc --import tsx ... for the heap-growth checks of stage 16)
 * Without --expose-gc (as here) stage 16 reports its heap checks as not measured and still times every step.
 */
describe('helicopter flight course', () => {
  for (const st of STAGES) {
    it(`stage ${st.id}: ${st.title}`, () => {
      const failed = st.run().filter((c) => !c.pass).map((c) => `${c.name}: ${c.value} [${c.limit}]`);
      expect(failed).toEqual([]);
    }, 240000);
  }
});
