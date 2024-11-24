"""Settings loader — pydantic-settings reads `.env` + environment."""

from __future__ import annotations

from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """All runtime configuration. No os.getenv elsewhere in the codebase."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_name: str = "mobile-bridge-poc"
    app_env: str = "dev"
    app_port: int = 13760

    jwt_secret: str = "dev-insecure-secret-change-me"
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 15
    refresh_token_expire_days: int = 7

    database_url: str = "sqlite+aiosqlite:///./dev.sqlite3"

    fcm_api_key: str = "simulate"
    apns_team_id: str = "simulate"
    apns_key_id: str = "simulate"

    cors_origins: str = "https://mobile-bridge.example.com,http://localhost:5173"

    @property
    def cors_origins_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
