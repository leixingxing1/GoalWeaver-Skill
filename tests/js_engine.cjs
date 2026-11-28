// Run the browser engine (web_src/src/engine.js) under Node and print key results as JSON.
// usage: node tests/js_engine.cjs <demo-id> [scale] [domain]
const fs = require('fs'), path = require('path'), vm = require('vm');
vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'web_src', 'src', 'engine.js'), 'utf8'));
const [id, scale, domain] = process.argv.slice(2);
(async () => {
  const d = globalThis.RS.DEMOS[id](Number(scale) || 1);
  const r = await globalThis.RS.analyze(d, { domain: domain || (d.meta && d.meta.domain) || 'other' });
  const a = r.dynamics.alignment;
  console.log(JSON.stringify({
    rows: r.dataset.n_rows, episodes: r.dataset.n_episodes, grade: r.scores.grade, overall: r.scores.overall,
    kind: r.actions ? r.actions.kind : null, best_effect_step: a ? a.best_effect_step : null, effect_gain: a ? a.effect_gain : null,
    narrow: r.traits.narrow, stochastic: r.traits.stochastic, duplicates: r.integrity.duplicates, nan_episodes: r.integrity.nan_episodes,
    idle_mid_runs: r.integrity.idle_mid_runs, returns_to_rest: r.coverage.returns_to_rest, stitch: r.graph.stitch.necessity,
    markov: r.dynamics.markov ? r.dynamics.markov.gain : null,
  }));
})().catch((e) => { console.error(e); process.exit(1); });
