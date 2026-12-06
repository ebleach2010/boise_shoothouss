/**
 * The item bar: one slot per kind the bag can hold, beside the weapon block (the HUD's `bottom` region). The count,
 * the selected slot, and the empty slots dimmed like weapons I do not own. Draws nothing while the bag is empty.
 * With a mouse the keys of the controls table select and use; on a touch screen a slot is tapped to select it and the
 * USE button (Input's, shown by the bag system) uses it.
 */
import { INV_KINDS } from '@dr/shared';
import { addPanel, type HudSlices } from '../../game/system';
import { bag, bagName } from '../../game/systems/bag';
import { keyLabel } from '../../config/controls';
import { IS_TOUCH } from '../../config/settings';
import './bag.css';

function BagBar({ hud }: { hud: Readonly<HudSlices> }) {
  const b = hud.bag; if (!b) return null;
  const kinds = b.n.filter((c) => c > 0).length;
  return (
    <div className="bag" data-testid="bag">
      {!IS_TOUCH && <div className="bag-head">[{keyLabel('bagUse')}] USE {bagName(b.sel).toUpperCase()}{kinds > 1 && <em> · [{keyLabel('bagPrev')}] [{keyLabel('bagNext')}] SWITCH</em>}</div>}
      <div className="bag-slots">
        {INV_KINDS.map((k, i) => (
          <div key={k} className={'bag-slot' + (b.n[i] ? ' own' : '') + (i === b.sel ? ' cur' : '')} data-kind={k} onPointerDown={() => bag.pick(i)}>{b.n[i] || '–'}<small>{bagName(i)}</small></div>
        ))}
      </div>
    </div>
  );
}
addPanel({ id: 'bag', slot: 'bottom', reads: ['bag'], view: BagBar });
