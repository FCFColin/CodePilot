from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field, SecretStr


class ThinkingConfig(BaseModel):
    enabled: bool = False
    reasoning_effort: str = "high"


class ProviderConfig(BaseModel):
    type: Literal["openai", "anthropic"] = "openai"
    api_key: Optional[SecretStr] = None
    base_url: str = Field(default="", min_length=1)
    model: str = Field(default="", min_length=1)
    max_tokens: int = Field(default=8192, ge=1)
    temperature: float = Field(default=0.7, ge=0, le=2)
    top_p: float = Field(default=1.0, ge=0, le=1)
    stream: bool = True
    thinking: ThinkingConfig = Field(default_factory=ThinkingConfig)
    connect_timeout: float = Field(default=10.0, ge=1)
    request_timeout: float = Field(default=60.0, ge=1)
