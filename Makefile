.PHONY: dev test lint typecheck build clean run seed bench audit simplify security e2e secrets-scan watch lint-imports

lint-imports:
	uv run lint-imports --config .import-linter.cfg

dev:
	pip install -e ".[dev]"
	pre-commit install

test:
	find . -type d -name __pycache__ -exec rm -rf {} + 2>/dev/null; true
	pre-commit run --all-files
	pytest tests/ -v --cov=src/codepilot --cov-report=term-missing --cov-fail-under=80

lint:
	ruff check src/ tests/
	ruff format --check src/ tests/

typecheck:
	mypy src/ --strict

build:
	python -m build

clean:
	find . -type d -name __pycache__ -exec rm -rf {} + 2>/dev/null; true
	find . -type f -name "*.pyc" -delete 2>/dev/null; true
	rm -rf .mypy_cache .pytest_cache .ruff_cache .coverage build dist *.egg-info src/*.egg-info 2>/dev/null; true

run:
	python -m codepilot

seed:
	@echo "Seed script not yet implemented"

security: ## 运行安全扫描（bandit + pip-audit）
	bandit -c pyproject.toml -r src/codepilot/
	pip-audit

e2e: ## 运行端到端测试
	pytest tests/e2e/ -v

bench: ## 运行性能基准测试
	pytest tests/bench/ --benchmark-only

audit:
	bandit -r src/ && pip-audit && pip-licenses && radon cc src/ -a -nc

simplify:
	vulture src/ --min-confidence 80

secrets-scan: ## 扫描密钥泄漏
	detect-secrets scan --baseline .secrets.baseline

watch: ## 热重载开发模式
	watchfiles "python -m codepilot" src/
