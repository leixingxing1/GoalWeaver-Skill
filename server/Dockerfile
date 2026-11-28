# Build from the repository root:  docker build -f server/Dockerfile -t goalweaver .
FROM pytorch/pytorch:2.2.2-cuda12.1-cudnn8-runtime
WORKDIR /app
RUN pip install --no-cache-dir -i https://pypi.tuna.tsinghua.edu.cn/simple numpy h5py pandas pyarrow huggingface_hub
COPY skills/goalweaver/scripts/reachscope /app/reachscope
EXPOSE 8765
CMD ["python", "-m", "reachscope", "serve", "--host", "0.0.0.0", "--port", "8765", "--gpus", "all", "--data-dir", "/data", "--auth", "required"]
