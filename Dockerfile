# ============================================================
# 阶段 1: 构建器 - 安装依赖并编译 wheel
# 企业理由：多阶段构建减小最终镜像攻击面，builder 阶段的
# 构建工具不会进入运行时镜像
# ============================================================
FROM python:3.11-slim@sha256:ae52c5bef62a6bdd42cd1e8dffef86b9cd284bde9427da79839de7a4b983e7ca AS builder

WORKDIR /build

# 先复制依赖声明文件，利用 Docker 缓存层加速构建
# 企业理由：依赖变更频率低于源码，分层缓存减少构建时间
COPY pyproject.toml ./

# 安装构建依赖
# 企业理由：升级 pip/setuptools 修复已知 CVE（pip>=26.1.2, setuptools>=78.1.1）
RUN pip install --no-cache-dir --upgrade "pip>=26.1.2" "setuptools>=78.1.1" hatchling && \
    pip install --no-cache-dir .

# 复制源码并构建 wheel
COPY src/ src/
RUN python -m build

# ============================================================
# 阶段 2: 运行时 - 最小化镜像
# 企业理由：distroless/slim 基础镜像减少已知漏洞；
# 非 root 运行防止容器逃逸后获得主机 root 权限
# ============================================================
FROM python:3.11-slim@sha256:ae52c5bef62a6bdd42cd1e8dffef86b9cd284bde9427da79839de7a4b983e7ca

# 安全：创建非 root 用户
# 企业理由：CIS Docker Benchmark 4.6 要求容器不以 root 运行
RUN groupadd --gid 1000 codepilot && \
    useradd --uid 1000 --gid codepilot --shell /bin/bash --create-home codepilot

WORKDIR /app

# 从 builder 阶段复制构建产物
COPY --from=builder /build/dist/*.whl /tmp/
RUN pip install --no-cache-dir /tmp/*.whl && rm -rf /tmp/*.whl

# 安装 curl 用于 HEALTHCHECK
# 企业理由：Docker HEALTHCHECK 需要 curl 访问 /healthz 端点
RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*

# 切换到非 root 用户
USER codepilot

# 健康检查
# 企业理由：K8s liveness probe 依赖此端点判断容器是否存活
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD curl -f http://localhost:9100/healthz || exit 1

ENTRYPOINT ["codepilot"]
