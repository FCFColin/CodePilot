from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, SecretStr


class ThinkingConfig(BaseModel):
    enabled: bool = False
    reasoning_effort: str = "high"


class ProviderConfig(BaseModel):
    type: Literal["openai", "anthropic"] = "openai"
    api_key: SecretStr = SecretStr("")
    base_url: str = ""
    model: str = ""
    max_tokens: int = 8192
    temperature: float = 0.7
    top_p: float = 1.0
    stream: bool = True
    thinking: ThinkingConfig = Field(default_factory=ThinkingConfig)
    connect_timeout: float = 10.0
    request_timeout: float = 60.0
