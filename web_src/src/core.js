/* Command handlers shared by the Web Worker and the main-thread fallback. */
(function (root) {
  'use strict';
  const RS = root.RS || (root.RS = {});
  const summary = (d) => ({ name: d.name, N: d.N, D: d.D, A: d.A, E: d.starts.length, meta: d.meta, sampled: d.sampled || null });

  RS.makeHandlers = function () {
    const ST = { data: null, report: null, plan: null, cleaned: null, file: null, insp: null };
    return {
      ping: async () => 'pong',
      demo: async ({ id, scale }) => { const f = RS.DEMOS[id]; if (!f) throw new Error('未知示例 ' + id); ST.data = f(scale || 1); ST.report = null; ST.plan = null; return summary(ST.data); },
      inspect: async ({ file }) => { ST.file = file; ST.insp = await RS.io.inspect(file); const { _arrays, ...rest } = ST.insp; return rest; },
      load: async ({ spec }, prog) => { ST.data = await RS.io.load(ST.file, ST.insp, spec, (f, m) => prog(f * 0.98, 'read', m)); ST.report = null; ST.plan = null; return summary(ST.data); },
      analyze: async ({ options }, prog) => { if (!ST.data) throw new Error('还没有加载数据'); ST.report = await RS.analyze(ST.data, options || {}, prog); ST.plan = null; return ST.report; },
      episode: async ({ e, which }) => { const c = which === 'cleaned'; const d = c ? ST.cleaned : ST.data; const rep = c ? ST.cleanedReport : ST.report; if (!d || !rep) throw new Error('数据不在内存中'); return RS.episodeDetail(d, rep, e); },
      plan: async ({ rules }) => { if (!ST.report) throw new Error('请先完成体检'); ST.plan = RS.buildCleanPlan(ST.report, rules); return { stats: ST.plan.stats, n: ST.plan.segments.length, segments: ST.plan.segments.length <= 200000 ? ST.plan.segments : null }; },
      recheck: async ({ options }, prog) => { if (!ST.plan) throw new Error('请先生成清洗方案'); ST.cleaned = RS.sliceDataset(ST.data, ST.plan.segments); ST.cleanedReport = await RS.analyze(ST.cleaned, options || {}, prog); return ST.cleanedReport; },
      exportNpz: async () => { if (!ST.plan) throw new Error('请先生成清洗方案'); return RS.io.buildNpz(ST.data, ST.plan.segments); },
      hero: async () => { const d = RS.DEMOS['arm-teleop'](0.6); return RS.analyze(d, {}, () => {}); },
      quick: async ({ id, scale }) => { const f = RS.DEMOS[id]; if (!f) throw new Error('未知示例 ' + id); return RS.analyze(f(scale || 0.4), {}, () => {}); },
      lab: async (opts, prog) => RS.runLab(opts || {}, prog),
      calibrate: async ({ ids }, prog) => {
        const rows = [];
        for (let i = 0; i < ids.length; i++) {
          const id = ids[i]; const d = RS.DEMOS[id](0.6);
          const r = await RS.analyze(d, {}, (f) => prog((i + f) / ids.length, 'calib', id));
          rows.push({ id, domain: d.meta.domain, N: r.dataset.n_rows, E: r.dataset.n_episodes, grade: r.scores.grade, overall: r.scores.overall, integrity: r.scores.integrity,
            necessity: r.graph.stitch.necessity, directed: r.graph.directedness.median, branching: r.coverage.branching, end_div: r.coverage.end_diversity,
            arr: r.actions ? r.actions.state_conditional_diversity : null, markov: r.dynamics.markov ? r.dynamics.markov.gain : null,
            stoch: r.dynamics.stochastic_sources.filter(s => s.stochastic).length, traps: r.graph.traps.length, reach: r.graph.reach,
            spikes: r.integrity.spikes, breaks: r.integrity.breaks + r.integrity.isolated_jumps, dups: r.integrity.duplicates, lag: r.dynamics.alignment ? r.dynamics.alignment.best_effect_step : null, secs: r.timing.total });
        }
        return rows;
      },
    };
  };
})(typeof self !== 'undefined' ? self : globalThis);
