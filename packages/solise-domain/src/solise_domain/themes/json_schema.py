"""The theme tokens' JSON Schema, the contract the TypeScript token type is generated from."""

from solise_domain.site_file.json_schema import JSON_SCHEMA_DIALECT, TitleFreeSchemaGenerator
from solise_domain.themes.tokens import ThemeTokens


def theme_tokens_json_schema() -> dict[str, object]:
    """Return the JSON Schema (draft 2020-12) of one theme's tokens, as a dict.

    Returns:
        The schema, with `$schema` naming the dialect. The ascending-scale and
        radius rules are checked by the models only.
    """
    schema = ThemeTokens.model_json_schema(schema_generator=TitleFreeSchemaGenerator)
    return {"$schema": JSON_SCHEMA_DIALECT, **schema}
