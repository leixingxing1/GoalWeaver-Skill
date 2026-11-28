# Report JSON (schema 1)

| Field | Content |
|---|---|
| `dataset` | name, format, n_rows, n_episodes, obs_dim, act_dim, length stats, sampled, notes |
| `space` | PCA info, goal space, map space, dead / live dims |
| `integrity` | nan_rows, nan_episodes, spikes, breaks, isolated_jumps, env_jumps, duplicates, short_episodes, idle_fraction, idle_head_episodes, idle_tail_episodes, idle_mid_runs, penalties |
| `coverage` | k, entropy, effective_regions, branching, end_diversity, start_diversity, returns_to_rest, task_end_diversity, growth, last10_gain |
| `actions` | dims, kind (absolute / relative), absolute_pairs, binary_dims, saturation, min / max / mean / std, state_conditional_diversity |
| `dynamics` | markov {gain, err_sg, err_sga, goal_offset}, predictability, smooth, alignment {effect_gain[0..4], best_effect_step, margin}, stochastic_sources |
| `graph` | k, tau, edges, reach, scc_count, giant_share, traps, horizon_hops / horizon_steps (p25, p50, p90, max), stitch {necessity, depth[1,2,3,4+], unreachable}, directedness {median, window} |
| `scores` | integrity, coverage, reachability, behavior, overall, grade, caps, domain |
| `traits` | stitch_heavy, directed, narrow, stochastic, non_markov, long_horizon, faulty, idle_heavy, traps |
| `eval_goals` | five pairs: name, start_row, goal_row, hops, est_steps, segments, start_state, goal_state |
| `episodes` | per-episode table (columns + rows): length, idle head / tail, faults, duplicate of, scores |
| `defects` | row indices of NaN rows, spikes, breaks, isolated jumps, environment jumps, mid-episode idle runs |
| `map` | 2-D map data for the web viewer |
| `deep` | GPU deep check (optional): device, val_acc, time_spearman, progress_median, per-episode flags |

`engine.clean_segments(report, rules)` turns `episodes` + `defects` into kept row segments;
`loaders.save_npz(path, data, segments)` writes them.
