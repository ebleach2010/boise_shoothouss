import { describe, it, expect } from 'vitest';
import { STAGES } from '../../tools/physics/course';

/**
 * The vehicle test course (tools/physics/course.ts) as assertions: every stage runs headless on the proving ground, a
 * flat disc and Boise, and every check it prints must pass. Run the script itself to see the measured numbers:
 *   npx tsx tools/physics/course.ts            (node --expose-gc --import tsx ... for the heap-growth checks of stage 17)
 * Without --expose-gc (as here) stage 17 reports its heap checks as not measured and still times every step.
 */
describe('vehicle test course', () => {
  for (const st of STAGES) {
    it(`stage ${st.id}: ${st.title}`, () => {
      const failed = st.run().filter((c) => !c.pass).map((c) => `${c.name}: ${c.value} [${c.limit}]`);
      expect(failed).toEqual([]);
    }, 240000);
  }
});
