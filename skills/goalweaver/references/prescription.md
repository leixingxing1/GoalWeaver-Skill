# Algorithm prescription

## Reference set
The prescription starts from OGBench (Park, Frans, Eysenbach, Levine, ICLR 2025, Tables 2 and 5):
success rates of six offline GCRL methods on 85 datasets. The closest group of datasets is chosen
from the domain and the data's archetype:

| Domain | Archetype | Reference datasets |
|---|---|---|
| navigation | stochastic jumps | antmaze / humanoidmaze teleport (navigate, stitch) |
| navigation | directedness < 0.35 | antmaze medium / large / teleport explore |
| navigation | stitching necessity ≥ 0.5 | antmaze / humanoidmaze stitch |
| navigation | otherwise | antmaze / humanoidmaze navigate |
| manipulation | Markov gain ≥ 0.42 | cube / scene / puzzle play |
| manipulation | otherwise | cube / scene / puzzle noisy |
| other | — | OGBench's recommended starter datasets |

`--obs-type pixel` switches to the `visual-*` datasets.

## Adjustments (points added to the reference mean)
- Stochastic jumps (if not already in the reference): CRL +8, GCIQL +4, HIQL −6, QRL −8, GCIVL −4
  (V-only methods are optimistic under stochasticity).
- Stitching: HIQL +5, GCIVL +2, GCIQL +2, CRL −6, GCBC −8.
- Long horizon (p90 ≥ 500 steps): HIQL +6.
- Non-Markovian actions: GCIQL −6.

The result is an order in which to try methods, not a success-rate forecast. For strongly
non-Markovian teleoperation data, also consider action-chunking or generative policies
(ACT, Diffusion Policy), which OGBench does not cover.

## Hyperparameter starting points (OGBench Tables 10–11)
- Discount 0.995 when the p90 horizon ≥ 300 steps, else 0.99.
- Actor goal sampling: explore-like → random goals; stitch-like → 50/50 trajectory / random;
  otherwise trajectory goals.
- α: GCIVL 10 (3 for drawing); GCIQL nav 0.3 (0.1 humanoid scale, 0.01 explore), manip 0.03
  (1.0 play); QRL nav 0.003 (0.001 explore / humanoid), manip 0.03 (0.3 play); CRL nav 0.1
  (0.003 explore), manip 0.1 (3.0 play); HIQL 3 (10 explore).
- HIQL subgoal steps: nav 25 (100 at humanoid scale), manip 10, else p50 / 10 within [5, 100].
- Batch 1024 (256 for pixels).
Flag names follow the OGBench `impls` README; verify them against the version you use.
