# Changelog

## v2.2.1 (2026-11-28)
- Static copies (GitHub Pages) hand visitors over to the lab server listed in `web_src/config.json`: reachable https servers open automatically; an http lab server gets a "switch to server mode" link. `?local` stays in browser mode.
- README rewritten: English README is English only, Simplified Chinese is the other version; website screenshots replaced by animations rendered from data.
- `tools/make_demo_gifs.py`: example animations from the calibration data, and real-scene animations that replay a real LeRobot recording's camera stream next to GoalWeaver's findings. Optional GitHub Action to build them.
- Platform: merged the site edits (module and scene imagery, contact footer); module cards for data check, 3-D space and the training ground are now animated; a real-scene animation replaces the arm scene card once generated.
- Deployment: `server/deploy/install.sh` (user-level venv, no sudo), `server/deploy/goalweaver.sh` (start / stop / status / logs), systemd template, and `DEPLOY_zh-CN.md` with step-by-step server and Pages deployment.
- Contact email added.

## v2.2.0 (2026-11-28): GoalWeaver as an agent skill

**Skill packaging**
- `skills/goalweaver/` with `SKILL.md`, references (metrics, datasets, prescription, report schema, server), Codex metadata and eval prompts; `install.sh` for Claude Code, Codex and a Claude.ai zip.
- `scripts/goalweaver.py`: agent CLI (`inspect`, `analyze`, `summarize`, `clean`, `demo`, `viewer`, `serve`, `selftest`) that writes the report as JSON plus English or Chinese Markdown, including findings, the OGBench-grounded method ranking, hyperparameters, commands, collection advice, evaluation goals and the cleaning plan. Accepts `hf:org/name` sources.
- Bilingual project page (`docs/index.html`) and the platform in browser mode (`docs/app/`) for GitHub Pages; English and Simplified Chinese READMEs with real screenshots.

**Engine (Python and browser, kept in sync)**
- Absolute position-target actions (LeRobot / ALOHA leader-follower) are detected; Markov and effect-lag tests use the tracking command a_t − s_t (`actions.kind`, `actions.absolute_pairs`).
- The effect-lag regression also controls for the previous action, so smooth teleoperation actions no longer trigger false "labels one step late" findings.
- Episodes that return to a rest pose are recognised (`coverage.returns_to_rest`); task diversity is measured at each episode's farthest point instead of the shared end pose, so they are not flagged as narrow.
- Gripper-like open / close action channels are excluded from saturation (`actions.binary_dims`).
- New calibration datasets `arm-teleop` and `arm-teleop-home` (LeRobot SO-100 style pick-and-place with idle time, encoder freezes and a merge duplicate); they are now the default demo, hero and 3-D view. The maze is labelled as a teaching example.

**Tests**
- New tests for teleoperation data, late labels on absolute actions, return-to-rest episodes, the skill CLI, and Python ↔ browser engine parity (run under Node). GitHub Actions CI.

## v2.1
- Accounts: email-code sign-up, GitHub OAuth, admin roles, per-user uploads and jobs (`--auth`, `--signup`, `--admin`).

## v2.0
- GoalWeaver platform: data check, health report, 3-D state space, offline training ground, OGBench benchmark explorer, GPU server with HTTP API.
