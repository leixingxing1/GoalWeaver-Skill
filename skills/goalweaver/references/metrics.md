# Metrics, thresholds and scores

All metrics are computed on standardised states. The state is reduced with PCA (95% variance,
at most 16 dims). The **goal space** is the first 10 PCA dims unless `--goal-dims` is given
(for x-y navigation pass `--goal-dims 0,1`, like OGBench's `oraclerep` variants).

## Contents
1. Quantisation and the transition graph
2. Reachability and enter-only regions
3. Stitching depth
4. Directedness
5. Coverage and behaviour diversity
6. Actions and dynamics (absolute targets, Markov test, effect lag, saturation)
7. Integrity checks
8. Scores and caps
9. Known limitations

## 1. Quantisation and the transition graph
k-means splits the goal space into K regions, K ≈ √N / 1.5 clipped to [32, 400]. A directed edge
i → j exists if the data ever steps from region i into region j; spikes and suspicious jumps do
not create edges. τ is the mean number of steps per region crossing; it converts hops to steps.

## 2. Reachability and enter-only regions
All-pairs BFS on the graph gives the hop matrix H. Reachability is weighted by data share:
R = Σ p_i p_j · 1[H_ij ≥ 0], i.e. "pick a random state and a random goal: is there a recorded
path?". Strongly connected components with in-edges but no out-edges are **enter-only regions**
(traps). In manipulation they typically appear when every episode ends at a placement location
and the data never leaves it.

## 3. Stitching depth
Single-trajectory reachability S(i, j) holds if one episode visits i and later j. BFS over S gives
the minimum number of trajectory segments from i to j. **Stitching necessity** is the weighted
share of reachable goals that need ≥ 2 segments. ≥ 0.5 marks "stitch"-shaped data, where methods
that fit the optimal value (HIQL, GCIQL, GCIVL) beat one-step / imitation methods (CRL, GCBC).

## 4. Directedness
Window W ≈ 8τ: graph distance between window start and end divided by the number of region
crossings inside the window. Purposeful motion is close to 1; a random walk is about 0.25.
< 0.35 means "explore"-like data (a warning only for navigation; normal for manipulation play).

## 5. Coverage and behaviour diversity
- **Branching**: number of distinct next regions per region, weighted by share (≈ 1 for one route).
- **End / start diversity**: normalised entropy of episode end (start) regions.
- **Returns to rest**: if end diversity < 0.25 and ≥ 60% of episodes end within 25% of their
  maximum excursion from the start, the episodes return to a rest pose. Task diversity is then
  measured at each episode's farthest point (`task_end_diversity`) and used for scoring.
- **State-conditional action diversity**: action difference to the nearest state from another
  episode, relative to random pairs (0 = one action per state, ≈ 1 = actions ignore the state).
- **Coverage growth**: share of new transitions contributed by the last 10% of episodes in a
  random order. < 1% means more data of the same kind adds little.

## 6. Actions and dynamics
**Absolute position targets.** If ≥ 80% of live action dims track a state dim one-to-one
(correlation ≥ 0.95, slope 0.7–1.4), actions are treated as absolute targets (LeRobot / ALOHA
leader-follower: action = leader joints, state = follower joints). The dynamics tests then use the
tracking command a_t − s_t. `actions.kind` and `actions.absolute_pairs` record this.

**Hindsight-goal Markov test.** Nearest neighbours on (s_t, s_{t+h}) predict a_t with error e1;
adding a_{t−1} gives e2; gain = 1 − e2 / e1, h ≈ τ (3–10 steps), neighbours from other episodes
only. ≥ 0.42 strongly non-Markovian (open-loop scripts, correlated noise, teleop intent);
0.2–0.42 time-correlated. Reference: OGBench GCIQL 68% on cube-single play vs 99% on noisy.

**Effect lag.** ΔR² of a_t for the state change at step e = 0…4, controlling for the previous
state and the previous action a_{t−1} (so smooth teleop actions cannot "explain" past motion).
Normal is e = 1; e = 0 means labels are recorded one step late (penalised); e ≥ 2 is execution
delay, common on real arms and expected for leader-follower data.

**Saturation.** Share of frames with an action at its bound. Channels that sit at a bound in
> 60% of frames (gripper open / close) are excluded and listed in `actions.binary_dims`.

## 7. Integrity checks
Non-finite values are flagged and replaced by column medians before graph building. Jumps use a
per-dim threshold max(5 × 99th-percentile step, 25 × median non-zero step):
- jump and immediate return → **spike**;
- repeated jumps from one region → environment dynamics; ≥ 2 destinations → **stochastic source**;
- jump into a start-dense region that never returns → **missing episode boundary**;
- otherwise → **isolated jump** (often a frozen sensor catching up).
Idle steps are detected relative to the median step; runs at the head / tail of episodes and
mid-episode runs ≥ max(15, 5% of the median length) are reported. Exact duplicate episodes are
detected by hashing.

## 8. Scores and caps
Trainability = 0.25 integrity + 0.30 coverage + 0.30 reachability + 0.15 behaviour, then capped:
integrity < 80 / 70 / 60 → 79 / 65 / 55; > 5% NaN episodes → 70; reachability < 30% → 60;
narrow behaviour → 50; navigation with directedness < 0.35 → 78. Grades: A ≥ 85, B ≥ 70,
C ≥ 55, D otherwise. The score compares datasets and locates problems; it does not predict an
algorithm's success rate.

## 9. Known limitations
- Thresholds are calibrated on 10 synthetic datasets with known answers (teleop arm, mazes,
  Lights-Out). Check borderline values on datasets you know.
- Only low-dimensional states are analysed; image observations need a state proxy.
- Effect-lag cannot tell a one-step labelling delay from a faster follower in leader-follower
  data; compare `best_effect_step` with your controller's known latency.
- The GPU deep check has not been run on every GPU generation; run `selftest --gpu` first.
