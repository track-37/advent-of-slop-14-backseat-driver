# Backseat driver

Day 14 of [Advent of AI Slop](https://advent-of-slop.quesma.com): a racing game
you control with your voice.

You are in the middle of the back seat of a car on a three-lane freeway. Up
front, someone is driving like he is late — weaving, tailgating, ten miles an
hour over everybody. Your only control is your voice: a mic-level meter sits at
the bottom of the page, and the harder you yell, the safer he drives. Composure
decays the moment you stop, so he drifts back to reckless. When a near-collision
becomes imminent, yelling *in time* makes him brake or swerve; silence makes him
a statistic. One crash ends the run, and then he blames you.

## How it works

- **Input is loudness, not speech.** `getUserMedia` with echo cancellation,
  noise suppression and auto gain control all switched off (browser processing
  would flatten the dynamics of a yell), then an `AnalyserNode` RMS per frame.
  A one-second quiet window calibrates against the room's noise floor, so the
  game plays in a library or a concert hall alike. Nothing is recorded or sent;
  the mic stream never leaves the page.
- **The driver is a composure model with a foot that won't lift.** He starts
  at 55 mph and ramps up forever while silent — that is the whole difficulty
  curve. A yell slams him back to 55 and cancels whatever merge he was trying
  (blinker tick and HUD arrow so you hear and see it coming). Composure, the
  smoothed mic level, still buys following distance and calms the cut-ins, and
  a 1.5-second collision is still dodged only if you yelled in time.
- **Traffic is a mix of speeds, not a conveyor belt.** Each car rolls a speed
  class at spawn — right lane 50–56, middle 62–68, left 72–78, and 18-wheelers
  46–52 in the right lane only — and keeps it. Cars follow their leader, merge
  when stuck behind one (turn-signal lenses and all), and drift back to their
  class lane when it is clear, so the pack is constantly rearranging itself.
- **The world scrolls.** The car stays at the origin and slides laterally when
  the driver changes lanes; traffic drifts and scenery wraps on a 600 m strip,
  so a run never repeats.
- **Everything is drawn in code.** three.js: procedural sky with a PMREM
  environment for image-based lighting, ACES tone mapping, extruded-profile
  vehicles with clearcoat paint, a fully modelled cabin (seats, headrests, dash,
  driver with posture, flinch and IK arms), a freeway with guardrails, median,
  instanced trees, gantries and overpasses. All sound is synthesised WebAudio:
  engine, wind, screech, horns, crash.

## Sources

No external assets: no models, no textures, no audio files. The page depends on
[three.js](https://threejs.org) (MIT) and nothing else at runtime.

Design references consulted while building (no code or assets taken):
three.js look-dev write-ups on tone mapping / IBL / post chains, and public
write-ups of procedural vehicle and highway scenes.

## How it was made

- Model: Qwen 4 (strata), agent: OpenCode, with three parallel subagents
  building the vehicle roster, the cabin interior and the freeway environment
  against shared interface contracts, plus two polish follow-ups.
- Tokens, main session `ses_d8a00f26fffejCykWK9tkRyLvs`:
  6,667,836 in / 57,826 out / 66,256 reasoning / 7,665,216 cache-read.
  The three module subagents added 36,835,617 in / 140,217 out /
  425,059 reasoning / 15,860,772 cache-read.

## Commands

```sh
pnpm install
pnpm dev      # http://localhost:5173/
pnpm build    # typecheck and build to dist/
```

## Publishing

Push to `main`. The page is at
`https://track-37.github.io/advent-of-slop-14-backseat-driver/`.