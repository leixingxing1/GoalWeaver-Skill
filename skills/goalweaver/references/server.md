# Web platform, HTTP API and deployment

```bash
cd skills/goalweaver/scripts
python -m reachscope serve --host 0.0.0.0 --port 8765 --gpus 0,1,2,3 --token <secret>
python -m reachscope selftest --gpu      # PyTorch / CUDA and the GPU deep check
```

| Mode | Browser (GitHub Pages / local file) | Server |
|---|---|---|
| Data | stays in browser memory | uploaded to `--data-dir` |
| Formats | npz, zip of npy, csv, json | plus HDF5 (D4RL, Minari), LeRobot, Hugging Face ids |
| Scale | sampled to 400k rows | full, tens of millions of rows |
| GPU deep check | no | yes, one worker per GPU |

Accounts (optional): `--auth off|optional|required`, `--signup auto|open|code|closed`,
`--admin you@lab.edu`, SMTP settings for email codes, GitHub OAuth (`--github-client-id/secret`).

HTTP API: `GET /api/health`, `PUT /api/upload?name=`, `POST /api/inspect`, `POST /api/jobs`
(`{"source": {...}, "options": {...}, "deep": true}`), `GET /api/jobs/<id>`,
`GET /api/jobs/<id>/report`, `GET /api/jobs/<id>/episode/<e>`, `POST /api/jobs/<id>/clean`,
`GET /api/jobs/<id>/files/<name>`, `DELETE /api/jobs/<id>`. Send `X-RS-Token` when `--token` is set.
`source` is `{"type": "upload" | "path" | "hf" | "job_file", ...}`; `path` requires `--allow-path`.

Deployment files (Docker, docker-compose, systemd, env template) are in the repository's
`server/` directory; the full Chinese manual is `server/README_zh-CN.md`.
