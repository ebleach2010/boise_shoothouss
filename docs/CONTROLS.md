# Controls

## Desktop (keyboard + mouse)

Click the game once to capture the mouse (that's "pointer lock": the browser hides the cursor and feeds raw mouse movement to the game). `Esc` lets it go.

| Do this | Key |
| --- | --- |
| Move | `W` `A` `S` `D` or arrow keys |
| Look / aim | Mouse |
| Fire / slash | Left mouse button (hold for automatic weapons) |
| Sneak (slower, much quieter footsteps) | `Shift` or `C` |
| Reload | `R` |
| Pick a weapon | `1`–`7`, or mouse wheel (one weapon per wheel event; a trackpad swipe sends many and skips weapons) |
| Weapon flashlight on/off | `F` |
| Take cover on the nearest wall / leave cover | `Q`, right click, or double click |
| Peek around the corner while in cover | Hold `A` or `D` toward the corner |
| Use: get out of a taxi; get into a free taxi in reach; otherwise pick up the weapon or grenade at your feet | `E`. A taxi in reach wins over a pickup |
| Pick up ammo and health packs | Walk over them |
| Use a health pack (+30% of max health) | `H` |
| Rampage mode on/off (once you're 3 m or taller, which in practice is 4.88 m) | `G` |
| Scoreboard | Hold `Tab` |

### Driving

| Do this | Key |
| --- | --- |
| Throttle | `W` |
| Throttle limit | Mouse wheel |
| Crawl (12% of the throttle limit) | Hold `Shift` or `C` |
| Brake, then reverse | `S`. Does nothing with the engine off |
| Steer | `A` `D` |
| Brake without reversing | `Space`. This is the same brake as `S`, not a handbrake. It also works with the engine off |
| Engine on/off | `X` |
| Headlights on/off | `L` (or `F`) |
| Get out | `E` |

A keyboard key is all-or-nothing, so there are two ways to get partial throttle: hold `Shift` while driving for a 12% crawl, or roll the mouse wheel to set how much throttle `W` gives you (4% to 100%). Each wheel event multiplies the limit by 1.25 or 0.8. A trackpad sends many events per swipe, so one swipe can take the limit straight to 4% or 100%, and it stays there until you roll it back.

The in-game "How to play" card calls `Space` a handbrake. That text is wrong; the table above is what the code does.

## Phone / tablet (hold it sideways)

| Do this | Touch |
| --- | --- |
| Move | Left thumb: drag anywhere on the left 42% of the screen (a stick appears under your thumb) |
| Look / aim | Right thumb: drag anywhere on the rest of the screen |
| Fire | **FIRE** button (hold for automatic weapons). You can keep dragging on it to aim while firing |
| Reload / next weapon / flashlight | **RELOAD**, **SWAP**, **LIGHT** |
| Cover | **COVER** button (only shows near a wall), or double-tap the look side of the screen |
| Peek | Push the move stick toward the corner while in cover |
| Get in / out of a taxi, pick up a weapon | **USE** (only shows when it does something; its label says what) |
| Health pack | **HEAL** (only shows when you have one and are below full health) |
| Rampage | **RAMPAGE** (only shows once you're big enough) |
| Sneak, scoreboard | No touch control |

### Driving on touch

The throttle is the **GAS** slider on the right edge of the screen: **slide it up, and how far up is how much throttle you get** (0 to 100%). Let go and it drops back to zero. That's the analog part, and it matters, because speed is noise. The left stick only steers: left/right turns the wheels, and pushing it up does nothing. **BRAKE/REV** brakes and then reverses. **ENGINE** and **LAMPS** toggle the engine and headlights separately. Known bug: on a phone-sized screen the exit-taxi **USE** button and **LAMPS** overlap.

None of this has been tried on a real phone or tablet. The audit drove these controls in Chromium's phone emulation only.

## Settings (gear icon)

Graphics quality (Low / Medium / High), four volume sliders (master, effects, engines, ambience), look sensitivity, invert Y, and a performance readout (frames per second, 95th-percentile frame time, draw calls, triangles, loaded chunks, memory where the browser exposes it, ping).

The frames-per-second number cannot show less than 10. On a slow machine read the frame time next to it instead.

A quality change applies resolution and view distance at once. Light count, particle count and the number of interiors change from the next match. Anti-aliasing changes only after a page reload.
